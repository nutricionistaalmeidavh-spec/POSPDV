import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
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
  } finally {
    db.close();
  }
});
