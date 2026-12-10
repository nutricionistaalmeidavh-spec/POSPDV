import test from 'node:test';
import assert from 'node:assert/strict';
import { initial, execute } from '../server/domain.js';

function setup() {
  const s = initial();
  execute(s, 'product.save', { code: 'A', name: 'Café', price: 500, stockQty: 10 });
  const a = execute(s, 'order.open', { card: 'A' });
  const b = execute(s, 'order.open', { card: 'B' });
  execute(s, 'order.add', { id: a.id, code: 'A', qty: 2 });
  return { s, a, b, item: a.items[0] };
}

test('transferência de linha pendente preserva identidade e não duplica baixa de estoque', () => {
  const { s, a, b, item } = setup();
  execute(s, 'order.transferItem', { id: a.id, to: b.id, itemId: item.id });
  assert.equal(a.total, 0);
  assert.equal(b.total, 1000);
  assert.equal(b.items[0].id, item.id);
  assert.equal(s.products[0].stockQty, 10);
  assert.throws(() => execute(s, 'order.transferItem', { id: a.id, to: b.id, itemId: item.id }));
  execute(s, 'order.send', { id: b.id });
  assert.equal(s.products[0].stockQty, 8);
});

test('transferência rejeita item enviado sem modificar origem nem destino', () => {
  const { s, a, b, item } = setup();
  execute(s, 'order.send', { id: a.id });
  assert.throws(() => execute(s, 'order.transferItem', { id: a.id, to: b.id, itemId: item.id }));
  assert.equal(a.items.length, 1);
  assert.equal(b.items.length, 0);
  assert.equal(s.products[0].stockQty, 8);
});

test('transferência rejeita desconto incompatível, destino fechado e mesma comanda', () => {
  const { s, a, b, item } = setup();
  execute(s, 'order.discount', { id: a.id, amount: 100, reason: 'Teste' });
  assert.throws(() => execute(s, 'order.transferItem', { id: a.id, to: b.id, itemId: item.id }));
  execute(s, 'order.discount', { id: a.id, amount: 0 });
  assert.throws(() => execute(s, 'order.transferItem', { id: a.id, to: a.id, itemId: item.id }));
  execute(s, 'order.cancel', { id: b.id, reason: 'Teste' });
  assert.throws(() => execute(s, 'order.transferItem', { id: a.id, to: b.id, itemId: item.id }));
  assert.equal(a.items.length, 1);
});
