import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:net';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { request } from 'node:https';
import { saveLan } from '../server/lan.js';
import { createStore } from '../server/store.js';

test('LAN exige opt-in HTTPS e credencial de caixa; administração segue local', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'pospdv-cashlan-'));
  const socket = createServer();
  socket.listen(0, '127.0.0.1');
  await once(socket, 'listening');
  const port = socket.address().port;
  await new Promise((resolve) => socket.close(resolve));
  saveLan(dir, { enabled: true, port, generate: true });
  const ca = JSON.parse(readFileSync(join(dir, 'lan.json'), 'utf8')).ca;
  const store = createStore(join(dir, 'pos.sqlite'));
  store.command('user.create', {
    name: 'Admin',
    username: 'admin',
    password: 'admin-password',
    role: 'admin',
  });
  for (const username of ['caixa-a', 'caixa-b'])
    store.command('user.create', { name: username, username, password: 'caixa-password', role: 'cashier' });
  store.command('settings.multiCash', { enabled: true, lan: true });
  store.close();
  const child = spawn(process.execPath, ['server/index.js'], {
    env: { ...process.env, NODE_ENV: 'test', POSPDV_LOCAL_AUTH: '1', PORT: '0', POSPDV_DATA_DIR: dir },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  t.after(async () => {
    if (child.exitCode === null) {
      child.kill();
      await once(child, 'exit');
    }
    rmSync(dir, { recursive: true, force: true });
  });
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(Error('timeout')), 10000);
    child.stdout.on('data', (b) => {
      if (/http:\/\/127\.0\.0\.1:\d+/.test(String(b))) {
        clearTimeout(timer);
        resolve();
      }
    });
    child.once('exit', () => {
      clearTimeout(timer);
      reject(Error('servidor encerrado'));
    });
  });
  const call = (path, data, cookie = '') =>
    new Promise((resolve, reject) => {
      const req = request(
        {
          hostname: '127.0.0.1',
          port,
          path,
          ca,
          method: data === undefined ? 'GET' : 'POST',
          headers: { Cookie: cookie, ...(data === undefined ? {} : { 'Content-Type': 'application/json' }) },
        },
        (res) => {
          const chunks = [];
          res.on('data', (b) => chunks.push(b));
          res.on('end', () =>
            resolve({
              status: res.statusCode,
              cookie: res.headers['set-cookie']?.[0],
              body: Buffer.concat(chunks).toString(),
            }),
          );
        },
      );
      req.on('error', reject);
      req.end(data === undefined ? undefined : JSON.stringify(data));
    });
  assert.equal((await call('/api/state')).status, 401);
  assert.equal(
    (await call('/api/auth/login', { username: 'admin', password: 'admin-password' })).status,
    401,
  );
  const a = await call('/api/auth/login', { username: 'caixa-a', password: 'caixa-password' });
  const b = await call('/api/auth/login', { username: 'caixa-b', password: 'caixa-password' });
  assert.equal(a.status, 200);
  assert.equal(b.status, 200);
  assert.match(a.cookie, /; Secure/);
  const ac = a.cookie.split(';')[0],
    bc = b.cookie.split(';')[0];
  const cmd = (cookie, action, data) => call('/api/command', { action, data }, cookie);
  assert.equal((await cmd(ac, 'cash.open', { opening: 100 })).status, 200);
  assert.equal((await cmd(bc, 'cash.open', { opening: 200 })).status, 200);
  const sa = JSON.parse((await call('/api/state', undefined, ac)).body);
  const sb = JSON.parse((await call('/api/state', undefined, bc)).body);
  assert.notEqual(sa.currentShiftId, sb.currentShiftId);
  for (const path of ['/index.html', '/financeiro.html', '/finance-advanced-ui.js', '/ofx.js']) {
    assert.equal((await call(path, undefined, ac)).status, 200, path);
  }
  assert.equal(sa.shifts.length, 1);
  assert.equal(sb.shifts.length, 1);
  assert.equal((await call('/api/backup', undefined, ac)).status, 403);
  assert.equal((await call('/configuracoes.html', undefined, ac)).status, 403);
  assert.equal((await cmd(ac, 'settings.multiCash', { enabled: false })).status, 403);
});
