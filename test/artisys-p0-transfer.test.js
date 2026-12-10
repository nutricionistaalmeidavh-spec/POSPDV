import test from 'node:test';
import assert from 'node:assert/strict';
import { initial, execute } from '../server/domain.js';
test('transferir item enviado preserva estoque e transfere identificação da produção', () => {
  const s = initial();
  execute(s, 'product.save', { code: 'A', name: 'Café', price: 500, stockQty: 10, station: 'Cozinha' });
  const a = execute(s, 'order.open', { card: 'A' });
  const b = execute(s, 'order.open', { card: 'B' });
  execute(s, 'order.add', { id: a.id, code: 'A', qty: 2 });
  const item = a.items[0];
  execute(s, 'order.send', { id: a.id });
  execute(s, 'order.transferItem', { id: a.id, to: b.id, itemId: item.id });
  assert.equal(a.total, 0);
  assert.equal(b.total, 1000);
  assert.equal(b.items[0].sent, true);
  assert.equal(s.tickets.filter((t) => t.orderId === b.id && t.status !== 'cancelled').length, 1);
  execute(s, 'order.send', { id: b.id });
  assert.equal(s.products[0].stockQty, 8);
});
