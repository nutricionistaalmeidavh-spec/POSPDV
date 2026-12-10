import test from 'node:test';
import assert from 'node:assert/strict';
import { checkout } from '../src/checkout-model.js';
import { execute, initial } from '../server/domain.js';
import { report } from '../server/finance.js';

test('Rateio por item e taxa de cartão conciliam centavos', () => {
  const o = {
    total: 1100,
    discount: 100,
    items: [
      { id: 'a', name: 'A', total: 600 },
      { id: 'b', name: 'B', total: 500 },
    ],
  };
  const result = checkout(
    o,
    { credit: { bps: 500, fixed: 10, passed: true } },
    {
      itemMethods: [
        { id: 'a', method: 'credit' },
        { id: 'b', method: 'pix' },
      ],
      applyFees: true,
    },
  );
  assert.equal(
    result.payments.reduce((n, p) => n + p.amount, 0),
    result.total,
  );
  assert.equal(
    result.itemPayments.reduce((n, p) => n + p.amount, 0),
    result.total,
  );
  assert.equal(result.total, 1140);
  assert.equal(result.feeTotal, 40);
});

test('Fiado gera recebível, não duplica receita e só entra no fluxo na liquidação', () => {
  const s = initial();
  const now = Date.parse('2026-12-10T15:00:00Z');
  execute(s, 'product.save', { code: 'A', name: 'A', price: 1000 });
  execute(s, 'cash.open', { opening: 0 });
  const o = execute(s, 'order.open');
  execute(s, 'order.customer', { id: o.id, customer: 'Ana', phone: '16999999999' });
  execute(s, 'order.add', { id: o.id, code: 'A', qty: 1 });
  execute(
    s,
    'order.pay',
    {
      id: o.id,
      checkout: {
        rows: [
          { method: 'pix', amount: 400 },
          { method: 'fiado', amount: 600 },
        ],
        customerId: o.customerId,
        creditDue: '2026-12-20',
        expectedTotal: 1000,
        expectedFeeTotal: 0,
        expectedBase: 1000,
      },
    },
    now,
  );
  const account = s.accounts[0];
  assert.equal(account.amount, 600);
  assert.equal(account.category, 'sale_credit');
  let r = report(s, now - 1, now + 1000, '2026-12-10', '2026-12-10');
  assert.equal(r.revenue, 1000);
  assert.equal(r.otherIncome, 0);
  assert.equal(r.cashIn, 400);
  execute(s, 'finance.settle', { id: account.id, amount: 600, method: 'pix' }, now + 1);
  r = report(s, now - 1, now + 1000, '2026-12-10', '2026-12-10');
  assert.equal(r.cashIn, 1000);
  assert.equal(r.otherIncome, 0);
});
