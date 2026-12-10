import test from 'node:test';
import assert from 'node:assert/strict';
import { execute, initial } from '../server/domain.js';
import { promotionDiscounts } from '../src/promotions.js';

test('Promoção por quantidade soma linhas e escolhe kit mais barato sem duplicar desconto', () => {
  const items = [
    { id: 'a1', code: 'A', price: 100, total: 200, qty: 2 },
    { id: 'a2', code: 'A', price: 100, total: 100, qty: 1 },
    { id: 'b', code: 'B', price: 150, total: 150, qty: 1 },
  ];
  const rules = [
    { kind: 'quantity', active: true, price: 250, items: [{ code: 'A', qty: 3 }] },
    {
      kind: 'bundle',
      active: true,
      price: 240,
      items: [
        { code: 'A', qty: 2 },
        { code: 'B', qty: 1 },
      ],
    },
  ];
  assert.equal(
    promotionDiscounts(items, rules).reduce((n, v) => n + v, 0),
    110,
  );
});
test('Promoção automática preserva preço base e é refeita ao remover item', () => {
  const s = initial();
  execute(s, 'product.save', { code: 'A', name: 'A', price: 1000 });
  execute(s, 'settings.promotions', {
    rules: [
      {
        id: 'p1',
        name: 'Leve 2',
        active: true,
        kind: 'quantity',
        price: 1500,
        items: [{ code: 'A', qty: 2 }],
      },
    ],
  });
  const o = execute(s, 'order.open');
  execute(s, 'order.add', { id: o.id, code: 'A', qty: 1 });
  execute(s, 'order.add', { id: o.id, code: 'A', qty: 1 });
  assert.equal(o.subtotal, 2000);
  assert.equal(o.promotionDiscount, 500);
  assert.equal(o.total, 1500);
  execute(s, 'order.remove', { id: o.id, itemId: o.items[1].id });
  assert.equal(o.total, 1000);
  assert.equal(o.promotionDiscount, 0);
});

test('Combina dois kits diferentes com SKU compartilhado sem consumir a mesma unidade duas vezes', () => {
  const items = ['A', 'B', 'C'].map((code) => ({
    code,
    qty: code === 'B' ? 2 : 1,
    price: 100,
    total: code === 'B' ? 200 : 100,
  }));
  const rules = [
    {
      kind: 'bundle',
      active: true,
      price: 120,
      items: [
        { code: 'A', qty: 1 },
        { code: 'B', qty: 1 },
      ],
    },
    {
      kind: 'bundle',
      active: true,
      price: 130,
      items: [
        { code: 'B', qty: 1 },
        { code: 'C', qty: 1 },
      ],
    },
  ];
  assert.equal(
    promotionDiscounts(items, rules).reduce((n, v) => n + v, 0),
    150,
  );
  items[1].qty = 1;
  items[1].total = 100;
  assert.equal(
    promotionDiscounts(items, rules).reduce((n, v) => n + v, 0),
    80,
  );
});
