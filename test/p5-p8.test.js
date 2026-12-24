import test from 'node:test';
import assert from 'node:assert/strict';
import { initial, execute } from '../server/domain.js';
import { waiterState, waiterCommand } from '../server/waiter.js';
import { receipt, escpos, parseWeight } from '../server/hardware.js';
const cmd = (s, a, d) => execute(s, a, d, 1000);
function base() {
  const s = initial();
  cmd(s, 'cash.open', { opening: 0 });
  cmd(s, 'product.save', { code: 'A', name: 'Lanche', price: 1000, station: 'Chapa' });
  return s;
}
test('stock consumption on dispatch once, waste and historical cost', () => {
  const s = base();
  cmd(s, 'ingredient.save', { code: 'P', name: 'Pão', unit: 'un', min: 2000, cost: 200 });
  cmd(s, 'stock.move', { code: 'P', kind: 'purchase', qty: 10000, cost: 200, reason: 'Compra' });
  cmd(s, 'recipe.save', { code: 'A', yield: 2, items: [{ code: 'P', qty: 2000 }] });
  const o = cmd(s, 'order.open', {});
  cmd(s, 'order.add', { id: o.id, code: 'A', qty: 3 });
  cmd(s, 'order.send', { id: o.id });
  cmd(s, 'order.send', { id: o.id });
  assert.equal(s.ingredients[0].qty, 7000);
  assert.equal(o.items[0].cost, 600);
  cmd(s, 'order.pay', { id: o.id, payments: [{ method: 'cash', amount: 3000 }] });
  assert.equal(s.ingredients[0].qty, 7000);
  cmd(s, 'stock.move', { code: 'P', kind: 'waste', qty: 1000, reason: 'Perda' });
  assert.equal(s.ingredients[0].qty, 6000);
});
test('insufficient stock does not dispatch and combos use child recipes', () => {
  const s = base();
  cmd(s, 'ingredient.save', { code: 'P', name: 'Pão', unit: 'un', min: 0, cost: 200 });
  cmd(s, 'recipe.save', { code: 'A', yield: 1, items: [{ code: 'P', qty: 1000 }] });
  cmd(s, 'product.save', { code: 'C', name: 'Combo', price: 1500, components: [{ code: 'A', qty: 2 }] });
  const o = cmd(s, 'order.open', {});
  cmd(s, 'order.add', { id: o.id, code: 'C', qty: 1 });
  assert.throws(() => cmd(s, 'order.send', { id: o.id }), /estoque/i);
  assert.equal(s.tickets.length, 0);
  assert.equal(o.items[0].sent, false);
  cmd(s, 'stock.move', { code: 'P', kind: 'purchase', qty: 2000, cost: 200, reason: 'Compra' });
  cmd(s, 'order.send', { id: o.id });
  assert.equal(s.ingredients[0].qty, 0);
});
test('waiter scope denies payment and exposes no financial history', () => {
  const s = base();
  cmd(s, 'table.save', { id: '1', name: 'Mesa 1', x: 0, y: 0 });
  const o = waiterCommand(s, 'order.open', { table: '1' }, 'Ana', 1000);
  waiterCommand(s, 'order.add', { id: o.id, code: 'A', qty: 1 }, 'Ana', 1000);
  waiterCommand(s, 'order.requestClose', { id: o.id }, 'Ana', 1000);
  assert.equal(o.closeRequested, true);
  assert.throws(() =>
    waiterCommand(s, 'order.pay', { id: o.id, payments: [{ method: 'cash', amount: 1000 }] }, 'Ana', 1000),
  );
  assert.equal(waiterState(s).orders.length, 1);
  assert.equal(waiterState(s).ingredients, undefined);
  assert.equal(s.events.at(-1).actor, 'Ana');
});
test('delivery fee included in checkout and workflow cannot jump', () => {
  const s = base();
  const o = cmd(s, 'order.open', { channel: 'Delivery' });
  cmd(s, 'order.add', { id: o.id, code: 'A', qty: 1 });
  cmd(s, 'delivery.driver', { id: 'D', name: 'João', phone: '123' });
  cmd(s, 'delivery.zone', { id: 'Z', name: 'Centro', fee: 500 });
  cmd(s, 'delivery.details', {
    id: o.id,
    customer: 'Ana',
    phone: '16999990000',
    address: 'Rua A, 1',
    zone: 'Z',
    driver: 'D',
  });
  assert.equal(o.total, 1500);
  assert.throws(() => cmd(s, 'delivery.advance', { id: o.id, expected: 'received', next: 'delivered' }));
  cmd(s, 'order.pay', { id: o.id, payments: [{ method: 'pix', amount: 1500 }] });
  cmd(s, 'delivery.advance', { id: o.id, expected: 'received', next: 'preparing' });
  cmd(s, 'delivery.advance', { id: o.id, expected: 'preparing', next: 'ready' });
  cmd(s, 'delivery.advance', { id: o.id, expected: 'ready', next: 'out' });
  cmd(s, 'delivery.advance', { id: o.id, expected: 'out', next: 'delivered' });
  assert.equal(o.delivery.status, 'delivered');
});
test('weight-priced line and nonfiscal receipt', () => {
  const s = initial();
  cmd(s, 'product.save', { code: 'K', name: 'Buffet', price: 6990, saleUnit: 'kg' });
  const o = cmd(s, 'order.open', {});
  cmd(s, 'order.add', { id: o.id, code: 'K', qty: 0.425 });
  assert.equal(o.total, 2971);
  assert.equal(parseWeight('0,425 kg'), 0.425);
  assert.throws(() => parseWeight('ST,GS,+ 0.425 kg'));
  const t = receipt(o);
  assert.match(t, /NÃO FISCAL/);
  assert.match(t, /29,71/);
  assert.equal(escpos(t)[0], 27);
});
