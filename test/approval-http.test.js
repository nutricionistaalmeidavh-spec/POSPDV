import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';

test('caixa: desconto acima do limite e cancelamento após envio exigem aprovação do admin', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'pospdv-approval-')),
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
    let out = '';
    const timer = setTimeout(() => reject(Error('timeout')), 10000);
    child.stdout.on('data', (b) => {
      out += b;
      const m = out.match(/http:\/\/127\.0\.0\.1:\d+/);
      if (m) {
        clearTimeout(timer);
        resolve(m[0]);
      }
    });
  });
  const post = (path, data, cookie = '') =>
    fetch(base + path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify(data),
    });
  const cmd = async (cookie, action, data) => {
    const r = await post('/api/command', { action, data }, cookie);
    return { status: r.status, body: await r.json() };
  };
  const setup = await post('/api/auth/setup', {
    name: 'Dona',
    username: 'admin',
    password: 'password-admin',
  });
  const admin = setup.headers.get('set-cookie').split(';')[0];
  await cmd(admin, 'user.create', {
    name: 'Caixa',
    username: 'caixa',
    password: 'password-caixa',
    role: 'cashier',
  });
  await cmd(admin, 'product.save', { code: 'X', name: 'Lanche', price: 10000, station: 'Chapa' });
  const login = await post('/api/auth/login', { username: 'caixa', password: 'password-caixa' });
  const cashier = login.headers.get('set-cookie').split(';')[0];
  await cmd(cashier, 'cash.open', { opening: 0 });
  const o = (await cmd(cashier, 'order.open', {})).body.result;
  await cmd(cashier, 'order.add', { id: o.id, code: 'X', qty: 1 });

  // Desconto: até 10% (padrão) passa; acima pede aprovação; sem motivo é recusado.
  assert.equal((await cmd(cashier, 'order.discount', { id: o.id, amount: 500 })).status, 422);
  assert.equal(
    (await cmd(cashier, 'order.discount', { id: o.id, amount: 1000, reason: 'Fidelidade' })).status,
    200,
  );
  let r = await cmd(cashier, 'order.discount', { id: o.id, amount: 3000, reason: 'Reclamação' });
  assert.equal(r.status, 403);
  assert.equal(r.body.approval, true);
  r = await cmd(cashier, 'order.discount', {
    id: o.id,
    amount: 3000,
    reason: 'Reclamação',
    approval: { username: 'caixa', password: 'password-caixa' },
  });
  assert.equal(r.status, 403, 'caixa não aprova a si mesmo');
  r = await cmd(cashier, 'order.discount', {
    id: o.id,
    amount: 3000,
    reason: 'Reclamação',
    approval: { username: 'admin', password: 'password-admin' },
  });
  assert.equal(r.status, 200);
  assert.equal(r.body.result.approvedBy, 'Dona');
  assert.equal(r.body.result.approval, undefined);

  // O admin muda o limite; o admin em si nunca precisa de aprovação.
  assert.equal((await cmd(cashier, 'settings.cashier', { cashierDiscountPct: 100 })).status, 403);
  assert.equal((await cmd(admin, 'settings.cashier', { cashierDiscountPct: 50 })).status, 200);
  assert.equal(
    (await cmd(cashier, 'order.discount', { id: o.id, amount: 4000, reason: 'Promo' })).status,
    200,
  );

  // Cancelamento: antes do envio, livre; depois do envio, pede aprovação.
  await cmd(cashier, 'order.send', { id: o.id });
  r = await cmd(cashier, 'order.cancel', { id: o.id, reason: 'Erro' });
  assert.equal(r.status, 403);
  assert.equal(r.body.approval, true);
  r = await cmd(cashier, 'order.cancel', {
    id: o.id,
    reason: 'Erro',
    approval: { username: 'admin', password: 'password-admin' },
  });
  assert.equal(r.status, 200);
  const o2 = (await cmd(cashier, 'order.open', {})).body.result;
  await cmd(cashier, 'order.add', { id: o2.id, code: 'X', qty: 1 });
  assert.equal((await cmd(cashier, 'order.cancel', { id: o2.id, reason: 'Desistiu' })).status, 200);
  // P7/P8: a mesma venda reenviada por outro operador não muda o autor original.
  const o3 = (await cmd(cashier, 'order.open', {})).body.result;
  await cmd(cashier, 'order.add', { id: o3.id, code: 'X', qty: 1 });
  const payment = { id: o3.id, requestId: randomUUID(), payments: [{ method: 'cash', amount: 10000 }] };
  const first = await cmd(cashier, 'order.pay', payment);
  assert.equal(first.status, 200);
  assert.equal(first.body.result.paidBy, 'Caixa');
  const retries = await Promise.all(Array.from({ length: 8 }, () => cmd(admin, 'order.pay', payment)));
  assert.ok(retries.every((r) => r.status === 200 && r.body.result.paidBy === 'Caixa'));
  const audit = await fetch(base + '/api/admin/audit?q=' + o3.id, { headers: { Cookie: admin } });
  assert.equal(audit.status, 200);
  const rows = (await audit.json()).rows;
  assert.equal(rows.filter((row) => row.action === 'order.pay').length, 1);
  assert.equal(rows.find((row) => row.action === 'order.pay').actor, 'Caixa');
});
