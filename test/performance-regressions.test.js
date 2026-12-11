import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { estimateCost, estimateCosts } from '../server/operations.js';
import { createStore } from '../server/store.js';

test('P5: unchanged assignment does not write a row, even during a real audited command', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'pospdv-perf-'));
  const path = join(dir, 'pos.sqlite');
  const store = createStore(path);
  t.after(() => {
    store.close();
    rmSync(dir, { recursive: true, force: true });
  });
  store.command('product.save', { code: 'A', name: 'Café', price: 500, stockQty: 10 });
  const db = new DatabaseSync(path);
  try {
    db.exec(
      "CREATE TRIGGER reject_same BEFORE UPDATE ON records WHEN OLD.collection='products' AND OLD.payload=NEW.payload BEGIN SELECT RAISE(ABORT,'redundant product write'); END",
    );
    store.command('qa.noop', {}, (s) => {
      s.products[0].name = s.products[0].name;
      s.events.push({ action: 'qa.noop', at: 1 });
      return s.products[0];
    });
    assert.equal(store.read().products[0].name, 'Café');
    assert.equal(store.read().events.at(-1).action, 'qa.noop');
    assert.deepEqual(store.lastChanges(), ['events']);
    assert.deepEqual(store.lastWriteStats(), { events: 1 });
    store.command('qa.sameCollection', {}, (s) => {
      s.products = [...s.products];
      s.events.push({ action: 'qa.sameCollection', at: 2 });
      return s.products[0];
    });
    assert.deepEqual(store.lastWriteStats(), { events: 1 });
  } finally {
    db.close();
  }
});

test('P1: indexed catalog costs match individual estimates, including combos and rounding', () => {
  const s = {
    products: [
      { code: 'A', components: [] },
      { code: 'B', components: [] },
      {
        code: 'C',
        components: [
          { code: 'A', qty: 2 },
          { code: 'B', qty: 3 },
        ],
      },
      { code: 'D', components: [] },
    ],
    recipes: [
      {
        code: 'A',
        yield: 3,
        items: [
          { code: 'I', qty: 100 },
          { code: 'J', qty: 10 },
        ],
      },
      { code: 'B', yield: 2, items: [{ code: 'I', qty: 50 }] },
    ],
    ingredients: [
      { code: 'I', cost: 2377 },
      { code: 'J', cost: 1000 },
    ],
  };
  assert.deepEqual(
    estimateCosts(s),
    Object.fromEntries(s.products.map((p) => [p.code, estimateCost(s, p.code)])),
  );
  const large = {
    ...s,
    products: Array.from({ length: 50000 }, (_, i) => ({ code: 'SKU-' + i, components: [] })),
  };
  const started = performance.now();
  const costs = estimateCosts(large);
  const elapsed = performance.now() - started;
  assert.equal(Object.keys(costs).length, 50000);
  assert.equal(costs['SKU-49999'], 0);
  console.log(JSON.stringify({ catalogCostCount: 50000, elapsedMs: Math.round(elapsed) }));
  assert.ok(elapsed < 2000, 'regressão de complexidade no catálogo');
});
