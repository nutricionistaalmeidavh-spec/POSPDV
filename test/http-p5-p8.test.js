import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:net';
import { once } from 'node:events';
import { printRaw } from '../server/hardware.js';
import { request as httpRequest } from 'node:http';
test('HTTP: local administration, waiter authentication, scoped read and commands', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'pospdv-http-'));
  const token = 'a'.repeat(40);
  const child = spawn(process.execPath, ['server/index.js'], {
    env: {
      ...process.env,
      POSPDV_LOCAL_AUTH: '0',
      NODE_ENV: 'test',
      PORT: '0',
      POSPDV_DATA_DIR: dir,
      POSPDV_LAN: '0',
      POSPDV_WAITERS: JSON.stringify({ Ana: token }),
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  t.after(async () => {
    if (child.exitCode === null) {
      child.kill();
      await once(child, 'exit');
    }
    rmSync(dir, { recursive: true, force: true });
  });
  const base = await new Promise((resolve, reject) => {
    let output = '';
    const timeout = setTimeout(() => reject(Error('Servidor não iniciou')), 5000);
    child.stdout.on('data', (b) => {
      output += b;
      const m = output.match(/http:\/\/127\.0\.0\.1:\d+/);
      if (m) {
        clearTimeout(timeout);
        resolve(m[0]);
      }
    });
    child.once('exit', () => {
      clearTimeout(timeout);
      reject(Error('Servidor encerrou antes do teste'));
    });
  });
  const post = (path, action, data, headers = {}) =>
    fetch(base + path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify({ action, data }),
    });
  assert.equal((await fetch(base + '/api/waiter/state')).status, 401);
  assert.equal(
    (await post('/api/command', 'table.save', { id: 'M', name: 'Mesa 1', x: 0, y: 0 })).status,
    200,
  );
  assert.equal(
    (await post('/api/command', 'product.save', { code: 'A', name: 'Lanche', price: 1000 })).status,
    200,
  );
  const auth = { Authorization: 'Bearer ' + token };
  const r = await post('/api/waiter/command', 'order.open', { table: 'M' }, auth);
  assert.equal(r.status, 200);
  const { id } = await r.json();
  assert.equal((await post('/api/waiter/command', 'order.add', { id, code: 'A', qty: 1 }, auth)).status, 200);
  assert.equal(
    (
      await post(
        '/api/waiter/command',
        'order.pay',
        { id, payments: [{ method: 'cash', amount: 1000 }] },
        auth,
      )
    ).status,
    422,
  );
  assert.equal((await post('/api/waiter/command', 'order.requestClose', { id }, auth)).status, 200);
  const state = await (await fetch(base + '/api/waiter/state', { headers: auth })).json();
  assert.equal(state.actor, 'Ana');
  assert.equal(state.orders[0].closeRequested, true);
  assert.equal(state.movements, undefined);
  assert.equal(
    (await post('/api/command', 'order.cancel', { id, reason: 'x' }, { Origin: 'https://evil.example' }))
      .status,
    403,
  );
  const spoofed = await new Promise((resolve, reject) => {
    const req = httpRequest(base + '/api/state', { headers: { Host: 'evil.example' } }, (res) => {
      res.resume();
      resolve(res.statusCode);
    });
    req.on('error', reject);
    req.end();
  });
  assert.equal(spoofed, 403);
  for (const path of ['garcom.html', 'estoque.html', 'fichas.html', 'delivery.html', 'equipamentos.html'])
    assert.equal((await fetch(base + '/' + path)).status, 200, path);
});
test('ESC/POS raw sends payload to TCP mock printer', async (t) => {
  const chunks = [];
  const server = createServer((s) => {
    s.on('data', (c) => chunks.push(c));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  await printRaw('127.0.0.1', 'Cupom teste', server.address().port);
  assert.match(Buffer.concat(chunks).toString('ascii'), /Cupom teste/);
  assert.equal(Buffer.concat(chunks)[0], 27);
});
