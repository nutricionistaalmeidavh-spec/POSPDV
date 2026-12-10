import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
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
