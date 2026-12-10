import test from 'node:test';
import assert from 'node:assert/strict';
import { createStore } from '../server/store.js';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { report } from '../server/finance.js';
test('1001 historical sales retain accurate totals after persistence', () => {
  const dir = mkdtempSync(join(tmpdir(), 'pospdv-load-'));
  const path = join(dir, 'pos.sqlite');
  let s = createStore(path);
  try {
    s.command('cash.open', { opening: 0 });
    s.command('product.save', { code: 'A', name: 'Lanche', price: 1000, station: 'Nenhum' });
    for (let i = 0; i < 1001; i++) {
      const o = s.command('order.open', {});
      s.command('order.add', { id: o.id, code: 'A', qty: 1 });
      s.command('order.pay', { id: o.id, payments: [{ method: 'pix', amount: 1000 }] });
    }
    s.close();
    s = createStore(path);
    const d = s.read(),
      r = report(d, 0, Date.now() + 1000, '1970-01-01', '2099-12-31');
    assert.equal(r.orders, 1001);
    assert.equal(r.revenue, 1001000);
    assert.equal(new Set(d.orders.map((o) => o.number)).size, 1001);
    assert.equal(r.ticket, 1000);
  } finally {
    s.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
