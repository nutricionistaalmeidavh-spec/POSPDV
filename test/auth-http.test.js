import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { WebSocket } from 'ws';
test('first access, local login, cashier permissions and session revocation', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'pospdv-auth-')),
    child = spawn(process.execPath, ['server/index.js'], {
      env: { ...process.env, POSPDV_LOCAL_AUTH: '1', PORT: '0', POSPDV_DATA_DIR: dir },
      stdio: ['ignore', 'pipe', 'inherit'],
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
  const post = (path, data, cookie = '') =>
    fetch(base + path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify(data),
    });
  const get = (path, cookie = '') => fetch(base + path, { headers: { Cookie: cookie } });
  assert.equal((await get('/api/state')).status, 401);
  assert.equal((await get('/api/auth/status')).status, 200);
  const setup = await post('/api/auth/setup', {
    name: 'Admin',
    username: 'admin',
    password: 'password-admin',
  });
  assert.equal(setup.status, 200);
  const admin = setup.headers.get('set-cookie').split(';')[0];
  const image = 'data:image/png;base64,' + 'A'.repeat(80000);
  const product = await post(
    '/api/command',
    { action: 'product.save', data: { code: 'PHOTO', name: 'Foto', price: 1000, station: 'Nenhum', image } },
    admin,
  );
  assert.equal(product.status, 200);
  const photoState = await (await get('/api/state', admin)).json();
  const photoPath = photoState.products.find((p) => p.code === 'PHOTO').image;
  assert.match(photoPath, /^\/foto\/[a-f0-9]{64}$/);
  assert.equal((await get(photoPath)).status, 401);
  const photoFile = await get(photoPath, admin);
  assert.equal(photoFile.headers.get('content-type'), 'image/png');
  assert.equal(Buffer.from(await photoFile.arrayBuffer()).toString('base64'), 'A'.repeat(80000));
  assert.equal(
    (await post('/api/auth/setup', { name: 'Admin 2', username: 'admin2', password: 'password-admin' }))
      .status,
    409,
  );
  const cr = await post(
    '/api/command',
    {
      action: 'user.create',
      data: { name: 'Caixa', username: 'caixa', password: 'password-caixa', role: 'cashier' },
    },
    admin,
  );
  assert.equal(cr.status, 200);
  const user = (await cr.json()).result;
  assert.equal(user.passwordHash, undefined);
  const login = await post('/api/auth/login', { username: 'caixa', password: 'password-caixa' });
  assert.equal(login.status, 200);
  const cashier = login.headers.get('set-cookie').split(';')[0];
  assert.equal((await get('/api/report?from=2026-01-01&to=2026-12-31', cashier)).status, 403);
  assert.equal((await post('/api/command', { action: 'user.create', data: {} }, cashier)).status, 403);
  const save = (cookie, data) => post('/api/command', { action: 'product.save', data }, cookie);
  const photo = 'data:image/jpeg;base64,' + 'A'.repeat(120000);
  const created = await save(admin, { name: 'Café', price: 500, image: photo, stockQty: 5 });
  assert.equal(created.status, 200);
  const newProduct = (await created.json()).result;
  assert.ok(newProduct.code);
  assert.equal(newProduct.active, true);
  assert.equal(newProduct.stockQty, 5);
  assert.match(newProduct.image, /^\/foto\/[a-f0-9]{64}$/);
  assert.equal((await save(cashier, { name: 'Negado', price: 100 })).status, 403);
  const permission = await post(
    '/api/command',
    { action: 'user.catalogPermission', data: { id: user.id, allowed: true } },
    admin,
  );
  assert.equal(permission.status, 200);
  assert.equal((await save(cashier, { name: 'Suco', price: 700 })).status, 200);
  assert.equal(
    (
      await post(
        '/api/command',
        { action: 'user.permissions', data: { id: user.id, permissions: ['orders'] } },
        admin,
      )
    ).status,
    200,
  );
  assert.equal((await get('/api/state', cashier)).status, 200);
  assert.equal((await save(cashier, { name: 'Negado novamente', price: 100 })).status, 403);
  assert.equal((await post('/api/command', { action: 'order.pay', data: {} }, cashier)).status, 403);
  assert.equal(
    (
      await post(
        '/api/command',
        { action: 'user.permissions', data: { id: user.id, permissions: null } },
        admin,
      )
    ).status,
    200,
  );
  assert.equal(
    (
      await post(
        '/api/command',
        { action: 'user.catalogPermission', data: { id: user.id, allowed: true } },
        admin,
      )
    ).status,
    200,
  );
  assert.equal(
    (
      await post(
        '/api/command',
        { action: 'user.catalogPermission', data: { id: user.id, allowed: true } },
        cashier,
      )
    ).status,
    403,
  );
  const state = await (await get('/api/state', cashier)).json();
  assert.equal(state.actor.role, 'cashier');
  assert.equal(state.events, undefined);
  assert.deepEqual(state.users, []);
  const adminState = await (await get('/api/state', admin)).json();
  assert.ok(adminState.users.every((u) => !u.passwordHash));
  assert.equal(
    (await post('/api/command', { action: 'cash.open', data: { opening: 10000 } }, cashier)).status,
    200,
  );
  const socket = new WebSocket(base.replace('http', 'ws') + '/ws/admin', {
    origin: base,
    headers: { Cookie: cashier },
  });
  t.after(() => socket.terminate());
  const msg = once(socket, 'message');
  assert.equal(JSON.parse((await msg)[0]).type, 'ready');
  const closed = once(socket, 'close');
  assert.equal(
    (await post('/api/command', { action: 'user.disable', data: { id: user.id } }, admin)).status,
    200,
  );
  assert.equal((await closed)[0], 1008);
  assert.equal((await get('/api/state', cashier)).status, 401);
});
