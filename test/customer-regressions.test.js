import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync, statSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID, createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { createStore } from '../server/store.js';
import { automaticBackup, backupStatus } from '../server/auto-backup.js';
import { validateBackup } from '../server/backup.js';
import { initial, execute } from '../server/domain.js';
import { receipt } from '../server/hardware.js';
import { queueWorker } from '../server/peripherals/queue.js';
import { report, shiftSummary } from '../server/finance.js';
import update from '../desktop/update.cjs';

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'pospdv-customer-'));
  const path = join(dir, 'pos.sqlite');
  let store = createStore(path);
  t.after(() => {
    store.close();
    rmSync(dir, { recursive: true, force: true });
  });
  return {
    dir,
    path,
    get store() {
      return store;
    },
    reopen() {
      store.close();
      store = createStore(path);
      return store;
    },
  };
}

function product(store) {
  store.command('product.save', {
    code: '00123',
    name: 'Café',
    price: 500,
    station: 'Nenhum',
    stockQty: 100,
  });
}

function draft(store) {
  const o = store.command('order.open', {});
  store.command('order.add', { id: o.id, code: '00123', qty: 1 });
  return o.id;
}

test('P0 Nexus #16: SQLite bloqueado rejeita venda sem alterar estado e permite nova tentativa', (t) => {
  const f = fixture(t);
  product(f.store);
  f.store.command('cash.open', { opening: 0 });
  const id = draft(f.store);
  const before = JSON.stringify(f.store.read());
  const lock = new DatabaseSync(f.path);
  try {
    lock.exec('BEGIN IMMEDIATE');
    assert.throws(() => f.store.command('order.pay', { id, payments: [{ method: 'cash', amount: 500 }] }));
    assert.equal(JSON.stringify(f.store.read()), before);
  } finally {
    lock.exec('ROLLBACK');
    lock.close();
  }
  f.store.command('order.pay', { id, payments: [{ method: 'cash', amount: 500 }] });
  assert.equal(f.reopen().read().orders[0].status, 'paid');
  assert.equal(f.store.read().products[0].stockQty, 99);
});

test('P0 Plus #22: falha na gravação real reverte venda, caixa e estoque', (t) => {
  const f = fixture(t);
  product(f.store);
  f.store.command('cash.open', { opening: 0 });
  const id = draft(f.store);
  const before = JSON.stringify(f.store.read());
  const db = new DatabaseSync(f.path);
  try {
    db.exec(
      "CREATE TRIGGER qa_failure BEFORE UPDATE ON orders BEGIN SELECT RAISE(ABORT,'QA write failure'); END",
    );
    db.exec(
      "CREATE TRIGGER qa_failure_insert BEFORE INSERT ON orders BEGIN SELECT RAISE(ABORT,'QA write failure'); END",
    );
    assert.throws(() => f.store.command('order.pay', { id, payments: [{ method: 'cash', amount: 500 }] }));
    assert.equal(JSON.stringify(f.store.read()), before);
  } finally {
    db.exec('DROP TRIGGER IF EXISTS qa_failure; DROP TRIGGER IF EXISTS qa_failure_insert');
    db.close();
  }
  assert.equal(JSON.stringify(f.reopen().read()), before);
  f.store.command('order.pay', { id, payments: [{ method: 'cash', amount: 500 }] });
  assert.equal(f.store.read().products[0].stockQty, 99);
});

test('P0: encerramento abrupto dentro de transação SQLite não apaga estado confirmado', (t) => {
  const f = fixture(t);
  product(f.store);
  const child = spawnSync(
    process.execPath,
    [
      '--input-type=module',
      '-e',
      "import { DatabaseSync } from 'node:sqlite'; const d = new DatabaseSync(process.argv[1]); d.exec('BEGIN IMMEDIATE; DELETE FROM records; DELETE FROM meta'); process.exit(77);",
      f.path,
    ],
    { timeout: 15000 },
  );
  assert.equal(child.status, 77, child.stderr.toString());
  assert.equal(f.reopen().read().products[0].code, '00123');
  f.store.checkIntegrity();
});

test('P0 Nexus #52: backups sucessivos não incorporam cópias anteriores nem crescem exponencialmente', (t) => {
  const f = fixture(t);
  product(f.store);
  const sizes = [];
  for (let day = 1; day <= 16; day++) {
    automaticBackup(f.store, f.dir, new Date(Date.UTC(2026, 0, day, 12)));
    const status = backupStatus(f.dir);
    const file = join(f.dir, 'backups', status.latest);
    const state = validateBackup(JSON.parse(readFileSync(file, 'utf8')));
    assert.equal(state.products[0].code, '00123');
    assert.equal(state.autoBackups, undefined);
    sizes.push(statSync(file).size);
  }
  assert.equal(backupStatus(f.dir).count, 14);
  assert.equal(backupStatus(f.dir).nativeFiles.length, 14);
  assert.ok(Math.max(...sizes) <= sizes[0] * 1.05, 'backup sem alterações não deve crescer');
});

test('P0 Nexus #51: impressão indisponível não impede venda e retry exige conferência', async (t) => {
  const f = fixture(t);
  product(f.store);
  f.store.command('printer.save', {
    name: 'Caixa',
    transport: 'tcp',
    host: '127.0.0.1',
    port: 9100,
    paper: '80mm',
    purpose: 'receipt',
    auto: true,
  });
  f.store.command('cash.open', { opening: 0 });
  const id = draft(f.store);
  const worker = queueWorker(f.store, () => {}, {
    send: async () => {
      throw Error('Impressora desconectada');
    },
  });
  f.store.command('order.pay', { id, payments: [{ method: 'cash', amount: 500 }] });
  await worker.kick();
  worker.stop();
  const job = f.store.read().printJobs[0];
  assert.equal(job.status, 'uncertain');
  assert.equal(f.store.read().orders[0].status, 'paid');
  assert.throws(() => f.store.command('print.retry', { id: job.id }));
  f.store.command('print.retry', { id: job.id, confirm: true, reason: 'Papel conferido' });
  const next = draft(f.store);
  f.store.command('order.pay', { id: next, payments: [{ method: 'cash', amount: 500 }] });
  assert.equal(f.store.read().products[0].stockQty, 98);
});

test('P0: reinício com impressão em envio não causa reimpressão automática', (t) => {
  const f = fixture(t);
  const p = f.store.command('printer.save', {
    name: 'Caixa',
    transport: 'tcp',
    host: '127.0.0.1',
    port: 9100,
    paper: '58mm',
    purpose: 'receipt',
  });
  const job = f.store.command('print.test', { printerId: p.id });
  f.store.command('print.claim', { id: job.id });
  const worker = queueWorker(f.reopen(), () => {});
  worker.stop();
  assert.equal(f.store.read().printJobs[0].status, 'uncertain');
});

test('P3 ArtiSys #180/#181: vinte personalizações mantêm preços, observações e comprovante', () => {
  const s = initial();
  execute(s, 'product.save', {
    code: 'P',
    name: 'Porção',
    price: 0,
    station: 'Chapa',
    groups: [
      {
        name: 'Tamanho',
        min: 1,
        max: 1,
        options: [
          { id: 'a', name: 'Pequena', price: 500 },
          { id: 'b', name: 'Grande', price: 800 },
        ],
      },
    ],
  });
  const o = execute(s, 'order.open', {});
  assert.throws(() => execute(s, 'order.add', { id: o.id, code: 'P', qty: 1 }));
  assert.equal(o.items.length, 0);
  for (let i = 0; i < 20; i++) {
    execute(s, 'order.add', {
      id: o.id,
      code: 'P',
      qty: 1,
      options: [i % 2 ? 'b' : 'a'],
      notes: 'Nota ' + i,
    });
  }
  assert.equal(o.items.length, 20);
  assert.equal(o.total, 13000);
  assert.equal(new Set(o.items.map((i) => i.id)).size, 20);
  for (const [index, item] of o.items.entries()) {
    assert.equal(item.total, index % 2 ? 800 : 500);
    assert.equal(item.options[0], index % 2 ? 'Grande' : 'Pequena');
  }
  execute(s, 'cash.open', { opening: 0 });
  execute(s, 'order.pay', { id: o.id, payments: [{ method: 'cash', amount: 13000 }] });
  const text = receipt(o);
  assert.equal(text.match(/Pequena/g).length, 10);
  assert.equal(text.match(/Grande/g).length, 10);
  assert.match(text, /Nota 19/);
  assert.equal(shiftSummary(s, s.shifts[0]).expected, 13000);
});

test('P3 Plus #42: editar saldo e inativar/reativar o mesmo SKU preserva venda histórica', (t) => {
  const f = fixture(t);
  product(f.store);
  f.store.command('cash.open', { opening: 0 });
  const id = draft(f.store);
  f.store.command('order.pay', { id, payments: [{ method: 'cash', amount: 500 }] });
  f.store.command('product.save', { code: '00123', name: 'Café', price: 700, stockQty: 55, active: false });
  const next = f.store.command('order.open', {});
  assert.throws(() => f.store.command('order.add', { id: next.id, code: '00123', qty: 1 }));
  f.store.command('product.save', { code: '00123', name: 'Café', price: 700, active: true });
  f.reopen();
  assert.equal(f.store.read().products.length, 1);
  assert.equal(f.store.read().products[0].stockQty, 55);
  assert.equal(f.store.read().orders.find((o) => o.id === id).total, 500);
  assert.equal(f.store.command('order.add', { id: next.id, code: '00123', qty: 1 }).total, 700);
});

test('P3 ArtiSys #170: reenvio do pagamento mantém uma venda, um recebimento e uma baixa', (t) => {
  const f = fixture(t);
  product(f.store);
  f.store.command('cash.open', { opening: 0 });
  const id = draft(f.store);
  const data = { id, requestId: randomUUID(), payments: [{ method: 'cash', amount: 500 }] };
  f.store.command('order.pay', data);
  f.reopen();
  f.store.command('order.pay', data);
  assert.throws(() => f.store.command('order.pay', { ...data, payments: [{ method: 'cash', amount: 600 }] }));
  const s = f.store.read();
  assert.equal(s.products[0].stockQty, 99);
  assert.equal(s.orders[0].payments.length, 1);
  assert.equal(shiftSummary(s, s.shifts[0]).expected, 500);
  assert.equal(report(s, 0, Date.now() + 1000, '1970-01-01', '2099-12-31').revenue, 500);
});

test('P4 Plus #44: download interrompido remove arquivo parcial e não autoriza instalador', async (t) => {
  const f = fixture(t);
  const data = Buffer.from('installer');
  const sha = createHash('sha256').update(data).digest('hex');
  const name = 'POSPDV-Setup-2.0.1.exe';
  const base = 'https://github.com/nutricionistaalmeidavh-spec/POSPDV/releases/download/v2.0.1/';
  const release = {
    tag_name: 'v2.0.1',
    assets: [
      { name, size: data.length, browser_download_url: base + name },
      { name: 'SHA256SUMS.txt', browser_download_url: base + 'SHA256SUMS.txt' },
    ],
  };
  const before = readdirSync(f.dir).sort();
  await assert.rejects(
    update.downloadVerified(release, f.dir, async (url) => {
      if (url.endsWith('.txt')) return new Response(sha + '  ' + name + '\n');
      return new Response(
        new ReadableStream({
          start(controller) {
            controller.enqueue(data.subarray(0, 3));
            controller.error(Error('conexão interrompida'));
          },
        }),
      );
    }),
  );
  assert.deepEqual(readdirSync(f.dir).sort(), before);
  const valid = await update.downloadVerified(
    release,
    f.dir,
    async (url) => new Response(url.endsWith('.txt') ? sha + '  ' + name + '\n' : data),
  );
  assert.equal(await update.verifyFile(valid.file, sha), true);
});
