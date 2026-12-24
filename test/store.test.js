import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { initial } from '../server/domain.js';
import { createStore } from '../server/store.js';
test('SQLite persists and rolls back failed command', () => {
  const dir = mkdtempSync(join(tmpdir(), 'pospdv-'));
  let s;
  try {
    const path = join(dir, 'db.sqlite');
    s = createStore(path);
    s.command('product.save', { code: 'A', name: 'A', price: 100 });
    s.command('cash.open', { opening: 0 });
    const o = s.command('order.open', {});
    s.command('order.add', { id: o.id, code: 'A', qty: 1 });
    assert.throws(() => s.command('order.pay', { id: o.id, payments: [{ method: 'cash', amount: 1 }] }));
    s.close();
    s = createStore(path);
    assert.equal(s.read().orders[0].total, 100);
    assert.equal(s.read().orders[0].status, 'open');
  } finally {
    s?.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('legacy SQLite migrates atomically and preserves all records and extensions', () => {
  const dir = mkdtempSync(join(tmpdir(), 'pospdv-migration-'));
  const path = join(dir, 'db.sqlite');
  let store;
  try {
    const legacy = initial();
    legacy.extension = { preserved: true };
    legacy.products.push({ code: 'A', name: 'A', price: 100, groups: [], components: [] });
    legacy.events.push({ action: 'legacy', at: 1, entity: 'A' });
    const db = new DatabaseSync(path);
    db.exec('CREATE TABLE pos_state (id INTEGER PRIMARY KEY, payload TEXT NOT NULL)');
    db.prepare('INSERT INTO pos_state VALUES(1,?)').run(JSON.stringify(legacy));
    db.close();
    store = createStore(path);
    assert.deepEqual(store.read(), legacy);
    store.command('product.save', { code: 'B', name: 'B', price: 200 });
    store.close();
    store = null;
    const inspect = new DatabaseSync(path);
    assert.equal(inspect.prepare('SELECT count(*) AS n FROM products').get().n, 2);
    assert.equal(inspect.prepare("SELECT count(*) AS n FROM records WHERE collection='products'").get().n, 0);
    inspect.close();
    store = createStore(path);
    assert.equal(store.read().events[0].action, 'legacy');
    assert.deepEqual(store.read().extension, { preserved: true });
  } finally {
    store?.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('product search is bounded, matches name or code, and does not browse by default', () => {
  const dir = mkdtempSync(join(tmpdir(), 'pospdv-product-search-'));
  let store;
  try {
    store = createStore(join(dir, 'db.sqlite'));
    store.command('product.save', { code: 'CAF001', name: 'Café Expresso', price: 700 });
    store.command('product.save', { code: 'LAN001', name: 'Lanche Natural', price: 1200 });
    assert.deepEqual(
      store.searchProducts({ q: 'café' }).map((p) => p.code),
      ['CAF001'],
    );
    assert.deepEqual(
      store.searchProducts({ q: 'expresso' }).map((p) => p.code),
      ['CAF001'],
    );
    assert.deepEqual(
      store.searchProducts({ q: 'LAN' }).map((p) => p.code),
      ['LAN001'],
    );
    assert.deepEqual(
      store.searchProducts().map((p) => p.code),
      [],
    );
    assert.equal(store.searchProducts({ browse: true, limit: 1 }).length, 1);
  } finally {
    store?.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
