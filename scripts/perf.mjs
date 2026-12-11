import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { createStore } from '../server/store.js';
import { report } from '../server/finance.js';

const results = [];
for (const [count, catalogSize] of [
  [10000, 1000],
  [50000, 10000],
  [100000, 50000],
]) {
  const dir = mkdtempSync(join(tmpdir(), 'pospdv-perf-'));
  const path = join(dir, 'pos.sqlite');
  let store = createStore(path);
  try {
    store.command('cash.open', { opening: 0 });
    store.command('product.save', { code: 'P', name: 'Lanche', price: 1000, station: 'Nenhum' });
    const order = store.command('order.open', {});
    store.command('order.add', { id: order.id, code: 'P', qty: 1 });
    store.command('order.pay', { id: order.id, payments: [{ method: 'pix', amount: 1000 }] });
    const start = performance.now();
    store.command('benchmark.seed', {}, (state) => {
      // Cópia simples: o estado do comando é observado por Proxy (não clonável por structuredClone).
      const template = JSON.parse(JSON.stringify(state.orders[0]));
      for (let i = 2; i <= count; i++) {
        const o = structuredClone(template);
        o.id = 'benchmark-' + i;
        o.number = i;
        // Histórico realista: vendas espalhadas pelos últimos 365 dias (pedidos antigos saem da memória).
        o.paidAt = template.paidAt - Math.floor(((count - i) / count) * 365 * 86400000);
        o.createdAt = o.paidAt;
        o.shiftId = 'perf-old-shift';
        o.items[0].id = 'item-' + i;
        state.orders.push(o);
        state.events.push({ action: 'order.pay', at: o.paidAt, entity: o.id });
      }
      const product = JSON.parse(JSON.stringify(state.products[0]));
      for (let i = 2; i <= catalogSize; i++) {
        state.products.push({ ...product, code: 'SKU-' + i, name: 'Produto ' + i });
      }
      state.nextOrder = count + 1;
      return true;
    });
    const seedMs = performance.now() - start;
    store.close();
    store = createStore(path);
    const readStart = performance.now();
    const data = store.read();
    const readMs = performance.now() - readStart;
    const reportStart = performance.now();
    const all = { ...data, orders: store.ordersBetween(0, Date.now() + 1000) };
    const r = report(all, 0, Date.now() + 1000, '1970-01-01', '2099-12-31');
    const reportMs = performance.now() - reportStart;
    assert.equal(r.orders, count);
    assert.equal(r.revenue, count * 1000);
    assert.equal(new Set(all.orders.map((o) => o.id)).size, count);
    assert.ok(data.orders.length < count / 100, 'histórico antigo deveria ficar fora da memória');
    assert.equal(data.products.length, catalogSize);
    const operationStart = performance.now();
    const newOrder = store.command('order.open', {});
    store.command('order.add', { id: newOrder.id, code: 'SKU-' + catalogSize, qty: 1 });
    store.command('order.pay', { id: newOrder.id, payments: [{ method: 'pix', amount: 1000 }] });
    const saleMs = performance.now() - operationStart;
    const final = report(
      { ...store.read(), orders: store.ordersBetween(0, Date.now() + 1000) },
      0,
      Date.now() + 1000,
      '1970-01-01',
      '2099-12-31',
    );
    assert.equal(final.revenue, (count + 1) * 1000);
    const row = {
      historicalSales: count,
      catalogSize,
      seedMs: Math.round(seedMs),
      readMs: Math.round(readMs),
      reportMs: Math.round(reportMs),
      saleMs: Math.round(saleMs),
      sqliteBytes: statSync(path).size,
      rssBytes: process.memoryUsage().rss,
      ordersInMemory: store.read().orders.length,
      revenue: final.revenue,
    };
    results.push(row);
    console.log(JSON.stringify(row));
    assert.ok(readMs < 15000 && reportMs < 15000 && saleMs < 30000, 'Excedeu limites de regressão do runner');
  } finally {
    store?.close();
    rmSync(dir, { recursive: true, force: true });
  }
}
mkdirSync('qa-artifacts', { recursive: true });
writeFileSync('qa-artifacts/performance.json', JSON.stringify(results, null, 2));
