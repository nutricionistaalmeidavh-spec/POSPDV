import test from 'node:test';
import assert from 'node:assert/strict';
import { initial, execute } from '../server/domain.js';
import { verifyPassword, publicUsers, cashierAllowed, cashierState } from '../server/auth.js';
test('local role isolation, secure password hash, last admin protection', () => {
  const s = initial();
  const a = execute(s, 'user.create', {
    name: 'Admin',
    username: 'admin',
    password: 'longpass1234',
    role: 'admin',
  });
  const c = execute(s, 'user.create', {
    name: 'Caixa',
    username: 'caixa',
    password: 'longpass1234',
    role: 'cashier',
  });
  assert.equal(verifyPassword(s, 'caixa', 'longpass1234').id, c.id);
  assert.equal(verifyPassword(s, 'caixa', 'wrong'), null);
  assert.equal(publicUsers(s)[0].passwordHash, undefined);
  assert.notEqual(s.users[0].passwordHash, s.users[1].passwordHash);
  assert.throws(() => execute(s, 'user.disable', { id: a.id }));
  assert.equal(cashierAllowed('order.pay'), true);
  assert.equal(cashierAllowed('finance.create'), false);
  assert.equal(cashierAllowed('settings.save'), false);
  assert.equal(cashierState(s).events, undefined);
  execute(s, 'user.password', { id: c.id, password: 'newpassword1234' });
  assert.equal(verifyPassword(s, 'caixa', 'longpass1234'), null);
});
