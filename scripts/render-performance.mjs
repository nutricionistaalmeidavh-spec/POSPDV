import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { createStore } from '../server/store.js';

const dir = mkdtempSync(join(tmpdir(), 'pospdv-render-perf-'));
const metrics = {};
let browser, child;
try {
  const store = createStore(join(dir, 'pos.sqlite'));
  try {
    store.command('product.save', {
      code: 'SKU-1',
      name: 'Produto 1',
      price: 500,
      stockQty: 100,
      station: 'Chapa',
    });
    store.command('cash.open', { opening: 0 });
    store.command('table.save', { id: 'M1', name: 'Mesa QA', x: 0, y: 0 });
    store.command('qa.catalog', {}, (s) => {
      const template = JSON.parse(JSON.stringify(s.products[0]));
      for (let i = 2; i <= 50000; i++) {
        s.products.push({ ...template, code: 'SKU-' + i, name: 'Produto ' + i });
      }
    });
    assert.equal(store.read().products.length, 50000);
    metrics.seedWrites = store.lastWriteStats();
  } finally {
    store.close();
  }
  child = spawn(process.execPath, ['server/index.js'], {
    env: {
      ...process.env,
      POSPDV_LOCAL_AUTH: '0',
      NODE_ENV: 'test',
      PORT: '0',
      POSPDV_DATA_DIR: dir,
      POSPDV_LAN: '0',
    },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  const base = await new Promise((resolve, reject) => {
    let out = '';
    const timer = setTimeout(() => reject(Error('Servidor de desempenho não iniciou')), 30000);
    child.stdout.on('data', (chunk) => {
      out += chunk;
      const match = out.match(/http:\/\/127\.0\.0\.1:\d+/);
      if (match) {
        clearTimeout(timer);
        resolve(match[0]);
      }
    });
    child.once('exit', () => {
      clearTimeout(timer);
      reject(Error('Servidor encerrou'));
    });
  });
  const command = async (action, data) => {
    const response = await fetch(base + '/api/command', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action, data }),
    });
    const value = await response.json();
    assert.equal(response.status, 200, value.error);
    return value.result;
  };
  for (const [label, path] of [
    ['full', '/api/state'],
    ['kitchen', '/api/state?scope=kitchen'],
    ['catalog', '/api/state?scope=catalog&compact=1'],
    ['catalogPage', '/api/products?page=0'],
  ]) {
    const started = performance.now();
    const response = await fetch(base + path);
    assert.equal(response.status, 200);
    const raw = await response.text();
    metrics[label] = { bytes: Buffer.byteLength(raw), elapsedMs: Math.round(performance.now() - started) };
  }
  assert.ok(metrics.kitchen.bytes < metrics.full.bytes / 10, 'KDS baixou o catálogo inteiro');
  assert.ok(
    metrics.catalog.bytes < metrics.full.bytes / 100,
    'snapshot de catálogo ainda contém todos os produtos',
  );
  assert.ok(
    metrics.catalogPage.bytes < metrics.full.bytes / 100,
    'página do catálogo ainda contém todos os produtos',
  );

  browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 1366, height: 768 } });
  await context.addInitScript(() => {
    window.__longTasks = [];
    if (PerformanceObserver.supportedEntryTypes.includes('longtask')) {
      new PerformanceObserver((entries) =>
        window.__longTasks.push(...entries.getEntries().map((e) => e.duration)),
      ).observe({ type: 'longtask', buffered: true });
    }
  });
  const errors = [];
  const catalog = await context.newPage();
  catalog.on('pageerror', (e) => errors.push(e.message));
  await catalog.goto(base + '/catalogo.html');
  await catalog.locator('#catalog-range').getByText('1–100 de 50000', { exact: true }).waitFor();
  assert.equal(await catalog.locator('#products tr').count(), 100);
  await catalog.locator('#catalog-next').click();
  await catalog.locator('#catalog-range').getByText('101–200 de 50000', { exact: true }).waitFor();
  assert.equal(await catalog.locator('#products tr').count(), 100);
  const cdp = await context.newCDPSession(catalog);
  await cdp.send('HeapProfiler.collectGarbage');
  const startHeap = (await cdp.send('Runtime.getHeapUsage')).usedSize;
  const timings = [];
  for (const code of ['SKU-50000', 'SKU-49999', 'SKU-49998', 'SKU-49997', 'SKU-49996']) {
    const elapsed = await catalog.evaluate(
      (code) =>
        new Promise((resolve, reject) => {
          const input = document.getElementById('search'),
            rows = document.getElementById('products');
          const start = performance.now();
          const observer = new MutationObserver(() => {
            if (rows.rows.length === 1 && rows.rows[0].cells[0].textContent === code) {
              observer.disconnect();
              clearTimeout(timer);
              resolve(performance.now() - start);
            }
          });
          observer.observe(rows, { childList: true, subtree: true, characterData: true });
          const timer = setTimeout(() => {
            observer.disconnect();
            reject(Error('Busca não atualizou: ' + code));
          }, 5000);
          input.value = code;
          input.dispatchEvent(new Event('input', { bubbles: true }));
        }),
      code,
    );
    timings.push(Math.round(elapsed));
  }
  metrics.catalogSearchMs = timings;
  metrics.catalogSearchP95Ms = Math.max(...timings);
  assert.ok(metrics.catalogSearchP95Ms < 350, 'busca de catálogo sofreu regressão no runner');
  for (let i = 0; i < 20; i++) {
    await catalog.locator('#search').fill(i % 2 ? 'SKU-50000' : 'SKU-49999');
    await catalog
      .locator('#products tr')
      .getByText(i % 2 ? 'SKU-50000' : 'SKU-49999', { exact: true })
      .waitFor();
  }
  await cdp.send('HeapProfiler.collectGarbage');
  metrics.catalogHeapBeforeBytes = startHeap;
  metrics.catalogHeapAfterBytes = (await cdp.send('Runtime.getHeapUsage')).usedSize;
  metrics.catalogLongTasksMs = await catalog.evaluate(() => window.__longTasks);
  assert.ok(
    metrics.catalogHeapAfterBytes - startHeap < 20 * 1024 * 1024,
    'crescimento de heap após pesquisas',
  );
  await catalog.close();

  const cash = await context.newPage();
  cash.on('pageerror', (e) => errors.push(e.message));
  let cashRequests = 0;
  cash.on('request', (req) => {
    if (new URL(req.url()).pathname === '/api/state') cashRequests++;
  });
  await cash.goto(base + '/index.html');
  await cash.getByText('Tempo real', { exact: true }).waitFor();
  await cash.getByText('CAIXA ABERTO', { exact: true }).waitFor();
  await cash.waitForFunction(() => !document.getElementById('barcode').disabled);
  const barcode = cash.locator('#barcode');
  await barcode.fill('SKU-1');
  await barcode.press('Enter');
  await cash.locator('#itens').getByText('Produto 1', { exact: true }).waitFor();
  await cash.evaluate(() => {
    window.__firstRow = document.querySelector('#itens tr');
    window.__rowMutations = 0;
    new MutationObserver((events) => {
      window.__rowMutations += events.length;
    }).observe(document.getElementById('itens'), {
      childList: true,
      subtree: true,
      attributes: true,
      characterData: true,
    });
  });
  await cash.locator('#mais').click();
  await cash.locator('#qtd').getByText('2', { exact: true }).waitFor();
  const qtyMutations = await cash.evaluate(() => window.__rowMutations);
  assert.equal(qtyMutations, 0, 'alterar quantidade do próximo item reconstruiu a lista');
  metrics.quantityListMutations = qtyMutations;
  await cash.locator('#menos').click();
  await cash.locator('#qtd').getByText('1', { exact: true }).waitFor();
  await barcode.fill('SKU-2');
  await barcode.press('Enter');
  await cash.locator('#itens').getByText('Produto 2', { exact: true }).waitFor();
  assert.ok(
    await cash.evaluate(() => document.querySelector('#itens tr') === window.__firstRow),
    'item anterior foi recriado',
  );
  metrics.cashExistingRowPreserved = true;
  const beforeF5 = cashRequests;
  await cash.keyboard.press('F5');
  await cash.waitForTimeout(250);
  assert.equal(cashRequests, beforeF5, 'F5 fez GET sem modificar dados');
  metrics.f5HttpRequests = cashRequests - beforeF5;
  await cash.keyboard.press('F2');
  await cash.getByRole('heading', { name: 'Consultar produtos' }).waitFor();
  await cash.locator('.product-search').fill('SKU-50000');
  await cash.locator('dialog [data-product="SKU-50000"]').click();
  await cash.locator('#itens').getByText('Produto 50000', { exact: true }).waitFor();

  const kds = await context.newPage(),
    finance = await context.newPage();
  for (const page of [kds, finance]) page.on('pageerror', (e) => errors.push(e.message));
  let kdsRequests = 0,
    financeRequests = 0;
  kds.on('request', (req) => {
    if (new URL(req.url()).pathname === '/api/state') kdsRequests++;
  });
  finance.on('request', (req) => {
    if (new URL(req.url()).pathname === '/api/state') financeRequests++;
  });
  await Promise.all([kds.goto(base + '/kds.html'), finance.goto(base + '/financeiro.html')]);
  await kds.getByText('Tempo real', { exact: true }).waitFor();
  await finance.getByText('Conectado • tempo real', { exact: true }).waitFor();
  await finance.getByRole('button', { name: 'Fechar caixa' }).waitFor();
  await kds.locator('#board .col').first().waitFor();
  await kds.waitForTimeout(500);
  const counts = [cashRequests, kdsRequests, financeRequests];
  await command('printer.save', {
    name: 'QA',
    transport: 'tcp',
    host: '127.0.0.1',
    port: 9100,
    paper: '80mm',
    purpose: 'receipt',
  });
  await kds.waitForTimeout(600);
  const after = [cashRequests, kdsRequests, financeRequests];
  metrics.unrelatedHttpRequests = after.map((count, i) => count - counts[i]);
  assert.deepEqual(metrics.unrelatedHttpRequests, [0, 0, 0], 'impressora atualizou telas não relacionadas');
  const order = await command('order.open', {});
  await command('order.add', { id: order.id, code: 'SKU-1', qty: 1 });
  await command('order.send', { id: order.id });
  await kds.locator('.c-rec .ped').getByText('Produto 1', { exact: false }).waitFor();
  await kds.waitForTimeout(400);
  const beforeAdvance = kdsRequests;
  await kds.getByRole('button', { name: 'Iniciar preparo' }).click();
  await kds.locator('.c-pre .ped').getByText('Produto 1', { exact: false }).waitFor();
  await kds.waitForTimeout(500);
  metrics.kdsRequestsAfterAction = kdsRequests - beforeAdvance;
  assert.equal(metrics.kdsRequestsAfterAction, 1, 'KDS repetiu GET após comando próprio');
  assert.deepEqual(errors, []);
} finally {
  mkdirSync('qa-artifacts/performance', { recursive: true });
  writeFileSync('qa-artifacts/performance/render-mutations.json', JSON.stringify(metrics, null, 2));
  console.log(JSON.stringify(metrics));
  await browser?.close();
  if (child && child.exitCode === null) {
    child.kill();
    await once(child, 'exit');
  }
  rmSync(dir, { recursive: true, force: true });
}
