import test from 'node:test';
import assert from 'node:assert/strict';
import { initial, execute } from '../server/domain.js';
import { publicUsers, cashierAllowed, recoverLocal, verifyPassword } from '../server/auth.js';
import { allocateCommission, reverseCommission } from '../server/commissions.js';
import { backup, validateBackup } from '../server/backup.js';
test('operator permissions and one-time offline key', () => {
  const s = initial();
  const u = execute(s, 'user.create', {
    name: 'Caixa',
    username: 'caixa',
    password: 'senha-inicial-123',
    role: 'cashier',
  });
  execute(s, 'user.permissions', { id: u.id, permissions: ['orders'] });
  assert.equal(cashierAllowed('order.add', s.users[0]), true);
  assert.equal(cashierAllowed('order.pay', s.users[0]), false);
  const key = execute(s, 'user.recoveryGenerate', { id: u.id }).code;
  assert.equal(publicUsers(s)[0].recoveryHash, undefined);
  recoverLocal(s, { username: 'caixa', code: key, password: 'nova-senha-123' }, Date.now());
  assert.ok(verifyPassword(s, 'caixa', 'nova-senha-123'));
  assert.throws(() =>
    recoverLocal(s, { username: 'caixa', code: key, password: 'outra-senha-123' }, Date.now()),
  );
});
test('denomination count must match declared cash', () => {
  const s = initial();
  execute(s, 'cash.open', { opening: 1000 });
  assert.throws(() => execute(s, 'cash.close', { counted: 1000, denominations: [{ value: 500, qty: 1 }] }));
  const sh = execute(s, 'cash.close', { counted: 1000, denominations: [{ value: 500, qty: 2 }] });
  assert.equal(sh.difference, 0);
});

test('commission is separated from service fee, reverses only unpaid amounts and cannot duplicate', () => {
  const s = initial();
  s.settings.commissionBps = 500;
  const o = {
    id: 'order',
    total: 11000,
    serviceFee: 1000,
    waiter: 'Garçom',
    waiterId: 'waiter',
    returns: [],
  };
  allocateCommission(s, o, Date.now());
  allocateCommission(s, o, Date.now());
  assert.equal(s.accounts.length, 1);
  assert.equal(s.accounts[0].category, 'commission');
  assert.equal(s.accounts[0].amount, 500);
  s.accounts[0].settlements.push({ amount: 350 });
  assert.equal(reverseCommission(s, o, 5000), 150);
  assert.equal(s.accounts[0].amount, 350);
});
test('restored backup cannot reactivate an offline recovery key', () => {
  const s = initial();
  const u = execute(s, 'user.create', {
    name: 'Admin',
    username: 'admin',
    password: 'senha-admin-123',
    role: 'admin',
  });
  execute(s, 'user.recoveryGenerate', { id: u.id });
  assert.ok(s.users[0].recoveryHash);
  assert.equal(validateBackup(backup(s)).users[0].recoveryHash, undefined);
});
