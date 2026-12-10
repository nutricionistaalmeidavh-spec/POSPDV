import test from 'node:test';
import assert from 'node:assert/strict';
import { initial, execute } from '../server/domain.js';
import { waiterCommand } from '../server/waiter.js';
import { report, shiftSummary } from '../server/finance.js';

const now = Date.parse('2026-12-10T15:00:00Z');
const cmd = (s, a, p) => execute(s, a, p, now);
function base() {
  const s = initial();
  cmd(s, 'cash.open', { opening: 0 });
  cmd(s, 'product.save', { code: 'A', name: 'Lanche', price: 1000 });
  cmd(s, 'settings.service', { serviceBps: 1000 });
  return s;
}
test('taxa sobre consumo líquido, pagamento dividido e receita separada', () => {
  const s = base();
  const o = waiterCommand(s, 'order.open', { card: '23' }, 'Ana', now);
  waiterCommand(s, 'order.add', { id: o.id, code: 'A', qty: 10 }, 'Carlos', now);
  assert.equal(o.waiter, 'Ana');
  assert.equal(o.serviceFee, 1000);
  cmd(s, 'order.discount', { id: o.id, amount: 1000, reason: 'Desconto' });
  assert.equal(o.serviceFee, 900);
  assert.equal(o.total, 9900);
  cmd(s, 'order.pay', {
    id: o.id,
    payments: [
      { method: 'cash', amount: 4000 },
      { method: 'pix', amount: 5900 },
    ],
  });
  const r = report(s, now - 1, now + 1, '2026-12-10', '2026-12-10');
  assert.equal(r.revenue, 9000);
  assert.equal(r.serviceFees, 900);
  assert.equal(r.cashIn, 9900);
  assert.equal(r.waiters.find((w) => w.name === 'Ana').serviceFees, 900);
  assert.equal(shiftSummary(s, s.shifts[0]).payments.cash, 4000);
  assert.throws(() => cmd(s, 'order.service', { id: o.id, enabled: false }));
});
test('taxa facultativa, transferência e vendas de balcão sem taxa', () => {
  const s = base();
  const d = cmd(s, 'device.save', { name: 'Carlos', role: 'waiter' });
  const o = waiterCommand(s, 'order.open', { card: '23' }, 'Ana', now);
  cmd(s, 'order.add', { id: o.id, code: 'A', qty: 1 });
  cmd(s, 'order.waiter', { id: o.id, waiterId: d.id });
  assert.equal(o.waiter, 'Carlos');
  cmd(s, 'order.service', { id: o.id, enabled: false });
  assert.equal(o.total, 1000);
  assert.equal(o.serviceFee, 0);
  cmd(s, 'order.service', { id: o.id, enabled: true });
  assert.equal(o.total, 1100);
  const counter = cmd(s, 'order.open', {});
  cmd(s, 'order.add', { id: counter.id, code: 'A', qty: 1 });
  assert.equal(counter.total, 1000);
});
