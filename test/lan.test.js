import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { request } from 'node:https';
import { WebSocket } from 'ws';
import { saveLan, lanConfig } from '../server/lan.js';
test('LAN HTTPS + WSS isolates kitchen and revokes live credentials', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'pospdv-tls-'));
  const sock = createServer();
  sock.listen(0, '127.0.0.1');
  await once(sock, 'listening');
  const port = sock.address().port;
  await new Promise((resolve) => sock.close(resolve));
  saveLan(dir, { enabled: true, port, generate: true });
  const cfg = lanConfig(dir);
  const child = spawn(process.execPath, ['server/index.js'], {
    env: {
      ...process.env,
      POSPDV_LOCAL_AUTH: '0',
      NODE_ENV: 'test',
      PORT: '0',
      POSPDV_DATA_DIR: dir,
      POSPDV_WAITERS: '',
    },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  let ws;
  t.after(async () => {
    ws?.terminate();
    if (child.exitCode === null) {
      child.kill();
      await once(child, 'exit');
    }
    rmSync(dir, { recursive: true, force: true });
  });
  const base = await new Promise((resolve, reject) => {
    let output = '';
    const timer = setTimeout(() => reject(Error('timeout')), 10000);
    child.stdout.on('data', (b) => {
      output += b;
      const m = output.match(/http:\/\/127\.0\.0\.1:\d+/);
      if (m) {
        clearTimeout(timer);
        resolve(m[0]);
      }
    });
    child.once('exit', () => {
      clearTimeout(timer);
      reject(Error('server exited'));
    });
  });
  const command = async (action, data) => {
    const r = await fetch(base + '/api/command', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action, data }),
    });
    assert.equal(r.status, 200);
    return (await r.json()).result;
  };
  const d = await command('device.save', { name: 'Cozinha', role: 'kitchen' });
  const remote = 'https://127.0.0.1:' + port;
  const get = (path, token) =>
    new Promise((resolve, reject) => {
      const req = request(
        remote + path,
        { ca: cfg.ca, headers: { Authorization: 'Bearer ' + token } },
        (r) => {
          let s = '';
          r.on('data', (c) => (s += c));
          r.on('end', () => resolve({ status: r.statusCode, data: JSON.parse(s) }));
        },
      );
      req.on('error', reject);
      req.end();
    });
  assert.equal((await get('/api/state', d.token)).status, 403);
  assert.equal((await get('/api/waiter/state', d.token)).status, 401);
  assert.equal((await get('/api/kitchen/state', d.token)).status, 200);
  ws = new WebSocket(remote.replace('https', 'wss') + '/ws/kitchen', { origin: remote, ca: cfg.ca });
  await once(ws, 'open');
  const ready = once(ws, 'message');
  ws.send(JSON.stringify({ type: 'auth', token: d.token }));
  assert.equal(JSON.parse((await ready)[0]).type, 'ready');
  const closed = once(ws, 'close');
  await command('device.disable', { id: d.id });
  assert.equal((await closed)[0], 1008);
  assert.equal((await get('/api/kitchen/state', d.token)).status, 401);
});
