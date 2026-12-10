import test from 'node:test';
import assert from 'node:assert/strict';
import { initial, execute } from '../server/domain.js';
import { shiftSummary } from '../server/finance.js';

test('pagamento parcial registra caixa, protege comanda e fecha sem duplicar produção', () => {
  const s = initial();
  execute(s, 'product.save', { code: 'A', name: 'Café', price: 500, stockQty: 10 });
  const o = execute(s, 'order.open', { card: '1' });
  execute(s, 'order.add', { id: o.id, code: 'A', qty: 2 });
  const sh = execute(s, 'cash.open', { opening: 0 });
  const p = {
    id: o.id,
    partial: true,
    requestId: '11111111-1111-4111-8111-111111111111',
    payments: [{ method: 'cash', amount: 400 }],
  };
  execute(s, 'order.pay', p);
  execute(s, 'order.pay', p);
  assert.equal(o.status, 'open');
  assert.equal(shiftSummary(s, sh).expected, 400);
  assert.equal(s.products[0].stockQty, 8);
  assert.throws(() => execute(s, 'cash.close', { counted: 400 }));
  assert.throws(() => execute(s, 'order.cancel', { id: o.id, reason: 'Teste' }));
  assert.throws(() => execute(s, 'order.add', { id: o.id, code: 'A', qty: 1 }));
  execute(s, 'order.pay', { id: o.id, payments: [{ method: 'pix', amount: 600 }] });
  assert.equal(o.status, 'paid');
  assert.equal(o.payments.length, 2);
  assert.equal(s.products[0].stockQty, 8);
  assert.equal(shiftSummary(s, sh).expected, 400);
});
