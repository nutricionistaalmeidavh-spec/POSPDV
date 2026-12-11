import test from 'node:test';
import assert from 'node:assert/strict';
import { catalogIndex } from '../server/catalog-query.js';
import { createEntitySync } from '../server/entity-sync.js';
import { applyEntityDelta } from '../src/entity-sync.js';

test('catalog page and exact SKU never return entire catalog; preserve leading zeros and detail', () => {
  const products = Array.from({ length: 50000 }, (_, i) => ({
    code: String(i).padStart(5, '0'),
    name: 'Produto ' + i,
    active: i !== 1,
    price: 500,
    components: [],
    groups: [],
    image: 'large-image',
  }));
  const index = catalogIndex(products);
  const page = index.query({ q: '', limit: 100, page: 499, active: false });
  assert.equal(page.total, 50000);
  assert.equal(page.products.length, 100);
  assert.equal(page.products.at(-1).code, '49999');
  assert.equal(page.products[0].image, undefined);
  assert.equal(index.query({ codes: ['00001'], active: true }).products.length, 0);
  assert.equal(index.query({ codes: ['00002'], active: true }).products[0].image, 'large-image');
});

test('entity delta sends only changed rows and removals, and cannot cross identities', () => {
  const sync = createEntitySync();
  const first = {
    orders: [
      { id: 'a', total: 100 },
      { id: 'b', total: 200 },
    ],
    actor: { name: 'A' },
  };
  const initial = sync.respond('A:cashier', '', first);
  const second = {
    orders: [
      { id: 'b', total: 300 },
      { id: 'c', total: 400 },
    ],
    actor: first.actor,
  };
  const update = sync.respond('A:cashier', initial.cursor, second);
  assert.equal(update.full, false);
  assert.deepEqual(update.arrays.orders.upsert, second.orders);
  assert.deepEqual(update.arrays.orders.remove, ['a']);
  assert.deepEqual(applyEntityDelta(first, update), second);
  assert.equal(sync.respond('B:cashier', initial.cursor, second).full, true);
  const unchanged = sync.respond('A:cashier', update.cursor, second);
  assert.deepEqual(unchanged.arrays, {});
  assert.deepEqual(unchanged.fields, {});
  assert.equal(sync.respond('A:cashier', '', second).full, true);
});
