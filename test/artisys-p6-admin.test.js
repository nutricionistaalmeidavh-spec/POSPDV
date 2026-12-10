import test from 'node:test';
import assert from 'node:assert/strict';
import { initial, execute } from '../server/domain.js';
import { publicUsers, cashierAllowed, recoverLocal, verifyPassword } from '../server/auth.js';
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
