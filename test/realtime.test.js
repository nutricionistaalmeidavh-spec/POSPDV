import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { WebSocket } from 'ws';
function connect(url, origin, auth) {
  const ws = new WebSocket(url, { origin });
  const opened = once(ws, 'open');
  const queue = [],
    waiting = [];
  ws.on('message', (raw) => {
    const m = JSON.parse(raw);
    if (waiting.length) waiting.shift()(m);
    else queue.push(m);
  });
  const next = () =>
    new Promise((resolve, reject) => {
      if (queue.length) return resolve(queue.shift());
      const timer = setTimeout(() => reject(Error('Evento WebSocket não recebido')), 3000);
      waiting.push((m) => {
        clearTimeout(timer);
        resolve(m);
      });
    });
  return {
    ws,
    next,
    async ready() {
      await opened;
      if (auth) ws.send(JSON.stringify({ type: 'auth', token: auth }));
      return next();
    },
  };
}
test('WebSocket: commit triggers event, waiter authentication and no privileged payload, reconnect sync', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'pospdv-ws-')),
    token = 'a'.repeat(40);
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
  const sockets = [];
  t.after(async () => {
    for (const s of sockets) s.terminate();
    if (child.exitCode === null) {
      child.kill();
      await once(child, 'exit');
    }
    rmSync(dir, { recursive: true, force: true });
  });
  const base = await new Promise((resolve, reject) => {
    let output = '';
    const timer = setTimeout(() => reject(Error('Servidor não iniciou')), 6000);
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
      reject(Error('Servidor encerrou'));
    });
  });
  const wsbase = base.replace('http', 'ws');
  const admin = connect(wsbase + '/ws/admin', base),
    waiter = connect(wsbase + '/ws/waiter', base, token);
  sockets.push(admin.ws, waiter.ws);
  assert.equal((await admin.ready()).type, 'ready');
  assert.equal((await waiter.ready()).type, 'ready');
  const post = (action, data) =>
    fetch(base + '/api/command', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action, data }),
    });
  assert.equal((await post('table.save', { id: 'M', name: 'Mesa 1', x: 0, y: 0 })).status, 200);
  const a = await admin.next(),
    w = await waiter.next();
  assert.equal(a.type, 'changed');
  assert.deepEqual(w, a);
  assert.equal(w.state, undefined);
  assert.equal(w.actor, undefined);
  assert.ok(a.scopes.includes('tables'));
  assert.ok(a.scopes.includes('events'));
  assert.ok(!a.scopes.includes('products'));
  const scoped = await fetch(base + '/api/state?scope=tables');
  assert.equal(Number(scoped.headers.get('X-POSPDV-Revision')), a.revision);
  const tableState = await scoped.json();
  assert.equal(tableState.tables.length, 1);
  assert.equal(tableState.products, undefined);
  assert.equal(tableState.costs, undefined);
  assert.equal(tableState.allShiftSummaries, undefined);
  assert.equal((await post('order.add', { id: 'invalid', code: 'X', qty: 1 })).status, 422);
  assert.equal((await post('product.save', { code: 'A', name: 'Lanche', price: 1000 })).status, 200);
  const next = await admin.next();
  assert.equal(next.revision, a.revision + 1);
  assert.ok(next.scopes.includes('products'));
  const full = await (await fetch(base + '/api/state')).json();
  const kitchen = await (await fetch(base + '/api/state?scope=kitchen')).json();
  assert.equal(full.products[0].code, 'A');
  assert.equal(kitchen.products[0].code, undefined);
  assert.deepEqual(kitchen.board, []);
  assert.equal(kitchen.orders, undefined);
  assert.equal(kitchen.costs, undefined);
  const initial = await (await fetch(base + '/api/state?scope=tables&compact=1&sync=1')).json();
  assert.equal(initial.full, true);
  assert.equal((await post('table.save', { id: 'M', name: 'Mesa atualizada', x: 0, y: 0 })).status, 200);
  const delta = await (
    await fetch(base + '/api/state?scope=tables&compact=1&sync=1&cursor=' + initial.cursor)
  ).json();
  assert.equal(delta.full, false);
  assert.deepEqual(
    delta.arrays.tables.upsert.map((row) => row.id),
    ['M'],
  );
  assert.equal(delta.arrays.orders, undefined);
  const catalog = await (await fetch(base + '/api/products?limit=100')).json();
  assert.equal(catalog.total, 1);
  assert.equal(catalog.products[0].code, 'A');
  assert.equal(catalog.products[0].groups, undefined);
  const detail = await (await fetch(base + '/api/products?code=A')).json();
  assert.deepEqual(detail.products[0].groups, []);
  const bad = connect(wsbase + '/ws/waiter', base, 'invalid');
  sockets.push(bad.ws);
  await once(bad.ws, 'open');
  bad.ws.send(JSON.stringify({ type: 'auth', token: 'invalid' }));
  assert.equal((await once(bad.ws, 'close'))[0], 1008);
  const denied = new WebSocket(wsbase + '/ws/admin', { origin: 'https://evil.example' });
  sockets.push(denied);
  const denial = await once(denied, 'unexpected-response');
  assert.equal(denial[1].statusCode, 403);
  denial[1].resume();
  denied.on('error', () => {});
  denied.terminate();
  waiter.ws.close();
  const re = connect(wsbase + '/ws/waiter', base, token);
  sockets.push(re.ws);
  assert.equal((await re.ready()).revision, a.revision + 2);
  const s = await (
    await fetch(base + '/api/waiter/state', { headers: { Authorization: 'Bearer ' + token } })
  ).json();
  assert.equal(s.products.length, 1);
  assert.equal(s.tables.length, 1);
  assert.equal(s.events, undefined);
  // Cost cache invalidates after recipe and ingredient changes; financial cache after paid orders.
  assert.equal(full.costs.A, 0);
  assert.equal(
    (await post('ingredient.save', { code: 'I', name: 'Ingrediente', unit: 'kg', min: 0, cost: 1000 }))
      .status,
    200,
  );
  assert.equal(
    (await post('recipe.save', { code: 'A', yield: 1, items: [{ code: 'I', qty: 100 }] })).status,
    200,
  );
  const updatedCosts = await (await fetch(base + '/api/state')).json();
  assert.equal(updatedCosts.costs.A, 100);
  assert.equal(
    (await post('recipe.save', { code: 'A', yield: 1, items: [{ code: 'I', qty: 200 }] })).status,
    200,
  );
  assert.equal((await (await fetch(base + '/api/state')).json()).costs.A, 200);
  assert.equal(
    (await post('product.save', { code: 'B', name: 'Outro', price: 500, station: 'Nenhum' })).status,
    200,
  );
  assert.equal((await post('cash.open', { opening: 0 })).status, 200);
  const reportPath = base + '/api/report?from=2000-01-01&to=2099-12-31';
  assert.equal((await (await fetch(reportPath)).json()).revenue, 0);
  assert.equal((await (await fetch(base + '/api/state?scope=finance')).json()).shiftSummaries[0].expected, 0);
  const order = (await (await post('order.open', {})).json()).result;
  assert.equal((await post('order.add', { id: order.id, code: 'B', qty: 1 })).status, 200);
  assert.equal(
    (await post('order.pay', { id: order.id, payments: [{ method: 'cash', amount: 500 }] })).status,
    200,
  );
  assert.equal((await (await fetch(reportPath)).json()).revenue, 500);
  assert.equal(
    (await (await fetch(base + '/api/state?scope=finance')).json()).shiftSummaries[0].expected,
    500,
  );
});
