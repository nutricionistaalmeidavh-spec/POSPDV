import test from 'node:test';
import assert from 'node:assert/strict';
import { initial, execute } from '../server/domain.js';
import { report, shiftSummary } from '../server/finance.js';
const cmd = (s, a, d, at = 10000) => execute(s, a, d, at);
test('cash session reconciles mixed payments, supply, withdrawal and count', () => {
  const s = initial();
  cmd(s, 'product.save', { code: 'A', name: 'Lanche', price: 2000 });
  const o = cmd(s, 'order.open', {});
  cmd(s, 'order.add', { id: o.id, code: 'A', qty: 1 });
  assert.throws(
    () => cmd(s, 'order.pay', { id: o.id, payments: [{ method: 'cash', amount: 2000 }] }),
    /caixa/i,
  );
  const shift = cmd(s, 'cash.open', { opening: 10000 });
  cmd(s, 'cash.move', { kind: 'supply', amount: 500, reason: 'Troco' });
  cmd(s, 'order.pay', {
    id: o.id,
    payments: [
      { method: 'cash', amount: 1200 },
      { method: 'pix', amount: 800 },
    ],
  });
  cmd(s, 'cash.move', { kind: 'withdrawal', amount: 300, reason: 'Depósito' });
  assert.equal(shiftSummary(s, shift).expected, 11400);
  const closed = cmd(s, 'cash.close', { counted: 11300 });
  assert.equal(closed.difference, -100);
  assert.throws(() => cmd(s, 'cash.close', { counted: 0 }));
});
test('financial report separates accrual, settlement, CMV, expenses and cash transfers', () => {
  const s = initial();
  cmd(s, 'cash.open', { opening: 10000 });
  cmd(s, 'product.save', { code: 'A', name: 'Lanche', price: 2000 });
  const o = cmd(s, 'order.open', {});
  cmd(s, 'order.add', { id: o.id, code: 'A', qty: 2 });
  cmd(s, 'order.discount', { id: o.id, amount: 500, reason: 'Cortesia' });
  cmd(s, 'order.pay', { id: o.id, payments: [{ method: 'pix', amount: 3500 }] });
  const e = cmd(s, 'finance.create', {
    kind: 'payable',
    category: 'operating',
    name: 'Energia',
    amount: 1000,
    due: '2026-12-10',
    competence: '2026-12-10',
  });
  cmd(s, 'finance.settle', { id: e.id, amount: 1000, method: 'pix' });
  const r = report(s, 0, 20000, '1970-01-01', '2026-12-31');
  assert.equal(r.revenue, 3500);
  assert.equal(r.expenses, 1000);
  assert.equal(r.cashIn, 3500);
  assert.equal(r.cashOut, 1000);
  assert.equal(r.orders, 1);
  assert.equal(r.missingCost, 1);
  assert.equal(r.products[0].qty, 2);
});

test('Fechamento cego exige contagem independente e grava diferenças por método', () => {
  const s = initial();
  s.settings.blindCashClose = true;
  const shift = cmd(s, 'cash.open', { opening: 100 });
  assert.equal(shift.blind, true);
  assert.throws(() => cmd(s, 'cash.close', { counted: 100 }), /contagem/);
  const closed = cmd(s, 'cash.close', {
    counted: 90,
    counts: { cash: 90, pix: 0, credit: 0, debit: 0, other: 0 },
  });
  assert.equal(closed.reconciliation.find((r) => r.method === 'cash').difference, -10);
  assert.equal(closed.reconciliation.length, 5);
});
