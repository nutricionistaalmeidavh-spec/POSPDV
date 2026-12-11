import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import ExcelJS from 'exceljs';
import { createStore } from '../server/store.js';
import { initial, execute } from '../server/domain.js';
import { report } from '../server/finance.js';
import { spreadsheet } from '../server/reports.js';
import { commercialBreakdown } from '../src/analytics-model.js';
import update from '../desktop/update.cjs';

test('P6: rollback automático do SQLite não deixa venda fantasma na memória', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'pospdv-rollback-'));
  const path = join(dir, 'pos.sqlite');
  const store = createStore(path);
  t.after(() => {
    store.close();
    rmSync(dir, { recursive: true, force: true });
  });
  store.command('product.save', { code: 'A', name: 'Café', price: 500, stockQty: 10 });
  store.command('cash.open', { opening: 0 });
  const order = store.command('order.open', {});
  store.command('order.add', { id: order.id, code: 'A', qty: 1 });
  const before = JSON.stringify(store.read());
  const db = new DatabaseSync(path);
  try {
    db.exec(
      "CREATE TRIGGER qa_rollback BEFORE INSERT ON orders BEGIN SELECT RAISE(ROLLBACK,'QA rollback'); END",
    );
    db.exec(
      "CREATE TRIGGER qa_rollback_update BEFORE UPDATE ON orders BEGIN SELECT RAISE(ROLLBACK,'QA rollback'); END",
    );
    assert.throws(() =>
      store.command('order.pay', { id: order.id, payments: [{ method: 'cash', amount: 500 }] }),
    );
    assert.equal(JSON.stringify(store.read()), before);
  } finally {
    db.exec('DROP TRIGGER qa_rollback; DROP TRIGGER qa_rollback_update');
    db.close();
  }
  store.command('order.pay', { id: order.id, payments: [{ method: 'cash', amount: 500 }] });
  assert.equal(store.read().products[0].stockQty, 9);
  store.checkIntegrity();
});

test('P8 Plus #29: exporta 601 vendas sem truncar e respeita virada do dia em São Paulo', async () => {
  const s = initial();
  const before = Date.parse('2026-12-10T02:59:00Z');
  const after = Date.parse('2026-12-10T03:01:00Z');
  execute(s, 'cash.open', { opening: 0 }, before);
  execute(s, 'product.save', { code: 'P', name: 'Café', price: 500, station: 'Nenhum' }, before);
  for (let i = 0; i < 601; i++) {
    const at = i === 0 ? before : after;
    const o = execute(s, 'order.open', {}, at);
    execute(s, 'order.add', { id: o.id, code: 'P', qty: 1 }, at);
    execute(s, 'order.pay', { id: o.id, payments: [{ method: 'pix', amount: 500 }] }, at);
  }
  const r = report(s, before - 1, after + 1, '2026-12-09', '2026-12-10');
  assert.equal(r.revenue, 300500);
  assert.equal(r.sales.length, 601);
  const { days } = commercialBreakdown(r);
  assert.deepEqual(
    days.map(({ date, count }) => [date, count]),
    [
      ['2026-12-09', 1],
      ['2026-12-10', 600],
    ],
  );
  const book = new ExcelJS.Workbook();
  await book.xlsx.load(await spreadsheet(r));
  const sheet = book.getWorksheet('Vendas');
  const sales = [];
  sheet.eachRow((row) => {
    if (typeof row.getCell(1).value === 'number') {
      sales.push({ number: row.getCell(1).value, total: row.getCell(5).value });
    }
  });
  assert.equal(sales.length, 601);
  const numbers = new Set();
  let total = 0;
  for (const sale of sales) {
    numbers.add(sale.number);
    total += sale.total;
  }
  assert.equal(numbers.size, 601);
  assert.equal(total, 3005);
});

test('P9: atualização rejeita redirecionamento externo e checksum ambíguo', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'pospdv-updater-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const name = 'POSPDV-Setup-2.0.1.exe';
  const base = 'https://github.com/nutricionistaalmeidavh-spec/POSPDV/releases/download/v2.0.1/';
  const bytes = Buffer.from('installer');
  const sha = createHash('sha256').update(bytes).digest('hex');
  const release = {
    tag_name: 'v2.0.1',
    assets: [
      { name, size: bytes.length, browser_download_url: base + name },
      { name: 'SHA256SUMS.txt', browser_download_url: base + 'SHA256SUMS.txt' },
    ],
  };
  let calls = 0;
  await assert.rejects(
    update.downloadVerified(release, dir, async () => {
      calls++;
      return new Response(null, { status: 302, headers: { Location: 'https://example.invalid/file' } });
    }),
    /não autorizado/,
  );
  assert.equal(calls, 1);
  const line = sha + '  ' + name + '\n';
  await assert.rejects(
    update.downloadVerified(release, dir, async () => new Response(line + line)),
    /ambíguo/,
  );
  assert.deepEqual(readdirSync(dir), []);
});
