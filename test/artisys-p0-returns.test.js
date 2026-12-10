import test from 'node:test';
import assert from 'node:assert/strict';
import { initial, execute } from '../server/domain.js';
import { shiftSummary, report } from '../server/finance.js';
test('devolução parcial idempotente mantém venda original, registra estorno e saldo', () => {
  const s = initial();
  const at = Date.parse('2026-12-10T15:00:00Z');
  execute(s, 'product.save', { code: 'A', name: 'Água', price: 500, stockQty: 10 }, at);
  const o = execute(s, 'order.open', {}, at);
  execute(s, 'order.add', { id: o.id, code: 'A', qty: 2 }, at);
  const sh = execute(s, 'cash.open', { opening: 0 }, at);
  execute(s, 'order.pay', { id: o.id, payments: [{ method: 'cash', amount: 1000 }] }, at);
  const p = {
    id: o.id,
    returnId: '11111111-1111-4111-8111-111111111111',
    lines: [{ itemId: o.items[0].id, qty: 1, restock: true }],
    expectedAmount: 500,
    reason: 'Devolução',
    method: 'cash',
    settleNow: true,
  };
  execute(s, 'order.return', p, at + 1);
  execute(s, 'order.return', p, at + 2);
  assert.equal(o.status, 'paid');
  assert.equal(o.total, 1000);
  assert.equal(s.saleReturns.length, 1);
  assert.equal(s.products[0].stockQty, 9);
  assert.equal(shiftSummary(s, sh).expected, 500);
  const r = report(s, at - 1000, at + 1000, '2026-12-10', '2026-12-10');
  assert.equal(r.revenue, 500);
  assert.equal(r.cashIn, 1000);
  assert.equal(r.cashOut, 500);
  assert.throws(() =>
    execute(
      s,
      'order.return',
      { ...p, returnId: '22222222-2222-4222-8222-222222222222', lines: [{ itemId: o.items[0].id, qty: 2 }] },
      at + 3,
    ),
  );
});
