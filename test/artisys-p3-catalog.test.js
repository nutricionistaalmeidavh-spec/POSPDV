import test from 'node:test';
import assert from 'node:assert/strict';
import { initial, execute } from '../server/domain.js';

test('happy hour uses local time and freezes rules on first item', () => {
  const s = initial();
  execute(s, 'product.save', { code: 'A', name: 'Café', price: 500, stockQty: 10 });
  execute(s, 'settings.promotions', {
    rules: [
      {
        id: 'happy',
        name: 'Happy hour',
        active: true,
        kind: 'quantity',
        price: 300,
        items: [{ code: 'A', qty: 1 }],
        schedule: { days: [4], start: '16:00', end: '19:00' },
      },
    ],
  });
  const now = Date.parse('2026-12-10T20:00:00Z');
  const o = execute(s, 'order.open', {}, now);
  execute(s, 'order.add', { id: o.id, code: 'A', qty: 1 }, now);
  assert.equal(o.total, 300);
  execute(s, 'order.add', { id: o.id, code: 'A', qty: 1 }, now + 7200000);
  assert.equal(o.total, 600);
  const later = execute(s, 'order.open', {}, now + 7200000);
  execute(s, 'order.add', { id: later.id, code: 'A', qty: 1 }, now + 7200000);
  assert.equal(later.total, 500);
});
test('variant has independent SKU and stock and recipe versions are immutable', () => {
  const s = initial();
  execute(s, 'product.save', { code: 'A', name: 'Suco', price: 500, stockQty: 10 });
  execute(s, 'product.save', {
    code: 'B',
    name: 'Suco grande',
    price: 700,
    stockQty: 5,
    variantOf: 'A',
    variantName: 'Grande',
  });
  assert.equal(s.products[1].variantOf, 'A');
  execute(s, 'ingredient.save', { code: 'I', name: 'Fruta', unit: 'kg', cost: 500, min: 0 });
  execute(s, 'recipe.save', { code: 'B', yield: 1, items: [{ code: 'I', qty: 100 }] });
  execute(s, 'recipe.save', { code: 'B', yield: 1, items: [{ code: 'I', qty: 200 }] });
  assert.equal(s.recipes[0].version, 2);
  assert.equal(s.recipeVersions[0].items[0].qty, 100);
  execute(s, 'recipe.restore', { code: 'B', version: 1 });
  assert.equal(s.recipes[0].version, 3);
  assert.equal(s.recipes[0].items[0].qty, 100);
});
