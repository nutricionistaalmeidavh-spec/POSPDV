import test from 'node:test';
import assert from 'node:assert/strict';
import { initial, execute } from '../server/domain.js';
import { withCashTerminal } from '../server/cash-context.js';
import { shiftSummary } from '../server/finance.js';
import { cashierState } from '../server/auth.js';

test('Caixas lógicos independentes conciliam pagamentos e sangrias sem cruzamento', () => {
  const s = initial();
  execute(s, 'settings.multiCash', { enabled: true });
  const a = { id: 'a' },
    b = { id: 'b' };
  const cmd = (user, action, data) => withCashTerminal(s, user, () => execute(s, action, data));
  const sa = cmd(a, 'cash.open', { opening: 1000 });
  const sb = cmd(b, 'cash.open', { opening: 2000 });
  assert.throws(() => cmd(a, 'cash.open', { opening: 0 }));
  cmd(b, 'cash.move', { kind: 'withdrawal', amount: 500, reason: 'Teste' });
  assert.equal(shiftSummary(s, sa).expected, 1000);
  assert.equal(shiftSummary(s, sb).expected, 1500);
  assert.deepEqual(
    cashierState(s, b).shifts.map((x) => x.id),
    [sb.id],
  );
  cmd(a, 'cash.close', { counted: 1000 });
  assert.equal(sb.closedAt, null);
  assert.throws(() => execute(s, 'settings.multiCash', { enabled: false }));
});

test('Pagamentos atribuídos ao turno autenticado e fechamentos não misturam operadores', () => {
  const s = initial();
  execute(s, 'settings.multiCash', { enabled: true });
  execute(s, 'product.save', { code: 'A', name: 'A', price: 100 });
  const a = { id: 'a' },
    b = { id: 'b' };
  const cmd = (user, action, data) => withCashTerminal(s, user, () => execute(s, action, data));
  const sa = cmd(a, 'cash.open', { opening: 0 });
  const sb = cmd(b, 'cash.open', { opening: 0 });
  const o = cmd(a, 'order.open', {});
  cmd(a, 'order.add', { id: o.id, code: 'A', qty: 2 });
  cmd(b, 'order.pay', { id: o.id, payments: [{ method: 'cash', amount: 200 }] });
  assert.equal(o.shiftId, sb.id);
  assert.equal(shiftSummary(s, sa).expected, 0);
  assert.equal(shiftSummary(s, sb).expected, 200);
});
