import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { initial, execute } from '../server/domain.js';
import { createStore } from '../server/store.js';
import { report } from '../server/finance.js';
import { shiftSummaries, shiftsToSum } from '../server/views.js';
import { commercialBreakdown } from '../src/analytics-model.js';
import { automaticBackup } from '../server/auto-backup.js';
import { readNativeSnapshot } from '../server/sqlite-integrity.js';
import { canonicalLabel, phoneKey } from '../server/canonical.js';
import { applySheet, previewSheet } from '../server/spreadsheets.js';

const at = Date.parse('2026-12-10T15:00:00Z');
const run = (s, a, d, now = at) => execute(s, a, d, now);
const product = (s, code, extra = {}) =>
  run(s, 'product.save', {
    code,
    name: 'Produto ' + code,
    price: 600,
    station: 'Bebidas',
    stockQty: 10,
    ...extra,
  });
const qty = (s, code) => s.products.find((p) => p.code === code).stockQty;
// A regra que sustenta todo o resto: o saldo é sempre a soma do histórico.
const ledger = (s, code) =>
  s.productMovements.filter((m) => m.code === code).reduce((n, m) => n + m.delta, 0) / 1000;
const temp = (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'pospdv-v5-'));
  // No Windows o banco precisa ser fechado antes de a pasta ser apagada.
  t.after(() => {
    for (const x of (opened.get(t) || []).reverse()) x.close();
    rmSync(dir, { recursive: true, force: true });
  });
  return dir;
};
const opened = new WeakMap();
const track = (t, x) => {
  opened.set(t, [...(opened.get(t) || []), x]);
  return x;
};
function sell(s, code, n, action = 'order.send') {
  const o = run(s, 'order.open', {});
  run(s, 'order.add', { id: o.id, code, qty: n });
  if (action === 'order.send') run(s, 'order.send', { id: o.id });
  else run(s, 'order.pay', { id: o.id, payments: [{ method: 'pix', amount: o.total }] });
  return o;
}

test('editar o cadastro não mexe no saldo vendido enquanto a ficha estava aberta', () => {
  const s = initial();
  run(s, 'cash.open', { opening: 0 });
  product(s, 'A');
  sell(s, 'A', 4, 'pay');
  run(s, 'product.save', { code: 'A', name: 'Produto A', price: 700 });
  assert.equal(qty(s, 'A'), 6);
  assert.equal(ledger(s, 'A'), 6);
});

test('entrada, perda e contagem ficam no histórico e a soma é sempre o saldo', () => {
  const s = initial();
  product(s, 'A');
  run(s, 'product.stock', { code: 'A', kind: 'purchase', qty: 12, reason: 'Fardo' });
  run(s, 'product.stock', { code: 'A', kind: 'waste', qty: 2, reason: 'Quebrou' });
  run(s, 'product.stock', { code: 'A', kind: 'adjust', qty: 15, reason: 'Contagem' });
  assert.equal(qty(s, 'A'), 15);
  assert.deepEqual(
    s.productMovements.map((m) => [m.kind, m.delta / 1000, m.balance / 1000]),
    [
      ['opening', 10, 10],
      ['purchase', 12, 22],
      ['waste', -2, 20],
      ['adjust', -5, 15],
    ],
  );
  assert.throws(
    () => run(s, 'product.stock', { code: 'A', kind: 'waste', qty: 16, reason: 'x' }),
    /insuficiente/,
  );
  assert.throws(
    () => run(s, 'product.stock', { code: 'A', kind: 'purchase', qty: 1.5, reason: 'x' }),
    /inválida/,
  );
});

test('cancelar pedido não iniciado devolve o produto; preparo iniciado vira perda registrada', () => {
  const s = initial();
  product(s, 'A');
  const early = sell(s, 'A', 3);
  assert.equal(qty(s, 'A'), 7);
  run(s, 'order.cancel', { id: early.id, reason: 'Desistiu' });
  assert.equal(qty(s, 'A'), 10);
  assert.equal(early.cancelStock.returned[0].qty, 3);
  const late = sell(s, 'A', 2);
  run(s, 'kds.advance', { id: s.tickets.at(-1).id, expected: 'received' });
  run(s, 'order.cancel', { id: late.id, reason: 'Desistiu' });
  assert.equal(qty(s, 'A'), 8);
  assert.equal(s.productMovements.at(-1).kind, 'waste');
  assert.equal(ledger(s, 'A'), 8);
});

test('ficha técnica e combo têm uma única fonte de estoque', () => {
  const s = initial();
  product(s, 'A');
  product(s, 'B');
  run(s, 'ingredient.save', { code: 'P', name: 'Pão', unit: 'un', min: 0, cost: 100 });
  run(s, 'stock.move', { code: 'P', kind: 'purchase', qty: 50000, cost: 100, reason: 'Compra' });
  run(s, 'recipe.save', { code: 'A', yield: 1, items: [{ code: 'P', qty: 1000 }] });
  assert.equal(qty(s, 'A'), null);
  sell(s, 'A', 12);
  assert.equal(s.ingredients[0].qty, 38000);
  assert.throws(() => run(s, 'product.stock', { code: 'A', kind: 'purchase', qty: 1, reason: 'x' }), /ficha/);
  const combo = run(s, 'product.save', {
    code: 'C',
    name: 'Combo',
    price: 900,
    components: [{ code: 'B', qty: 2 }],
  });
  assert.equal(combo.stockQty, null);
  sell(s, 'C', 2);
  assert.equal(qty(s, 'B'), 6);
  const free = run(s, 'product.save', { create: true, name: 'Taxa de rolha', price: 900, stockMode: 'none' });
  assert.equal(free.stockQty, null);
});

test('telefone identifica o cliente e o pedido não renomeia o cadastro', () => {
  assert.equal(phoneKey('+55 (16) 99999-0000'), phoneKey('016 99999 0000'));
  assert.equal(phoneKey('sem telefone'), null);
  const s = initial();
  run(s, 'customer.save', { name: 'Maria Souza', phone: '16999990000' });
  const o = run(s, 'delivery.create', {
    channel: 'Delivery',
    customer: 'mari',
    phone: '+55 (16) 99999-0000',
    address: 'Rua A',
  });
  assert.equal(s.customers.length, 1);
  assert.equal(s.customers[0].name, 'Maria Souza');
  assert.equal(s.customers[0].address, 'Rua A');
  assert.equal(o.customer, 'mari');
  assert.equal(o.customerId, s.customers[0].id);
  assert.throws(
    () => run(s, 'customer.save', { name: 'Outra', phone: '+55 16 99999-0000' }),
    /já cadastrado/,
  );
  assert.throws(
    () => run(s, 'delivery.create', { channel: 'Retirada', customer: 'Ana', phone: 'nao tem' }),
    /Telefone inválido/,
  );
  run(s, 'delivery.create', { channel: 'Retirada', customer: 'Ana', phone: '' });
  assert.equal(s.customers.length, 1);
});

test('setor, categoria e fornecedor reaproveitam a grafia existente', () => {
  assert.equal(canonicalLabel(['Chapa'], ' CHAPA '), 'Chapa');
  const s = initial();
  product(s, 'A', { station: 'Forno', category: 'Pizzas' });
  product(s, 'B', { station: 'forno ', category: 'pizzas' });
  assert.equal(s.products[1].station, 'Forno');
  assert.equal(s.products[1].category, 'Pizzas');
  const supplier = randomUUID();
  run(s, 'supplier.save', { id: supplier, name: 'Distribuidora São José' });
  const i = run(s, 'ingredient.save', {
    code: 'P',
    name: 'Pão',
    unit: 'un',
    min: 0,
    cost: 1,
    supplier: 'distribuidora sao jose',
  });
  assert.equal(i.supplierId, supplier);
  run(s, 'supplier.save', { id: supplier, name: 'São José Alimentos' });
  assert.equal(s.ingredients[0].supplier, 'São José Alimentos');
});

test('devolução abate produto, canal, ticket e dia, inclusive de venda fora do período', () => {
  const s = initial();
  run(s, 'cash.open', { opening: 0 });
  product(s, 'A');
  const o = sell(s, 'A', 4, 'pay');
  const later = at + 3 * 86400000;
  run(
    s,
    'order.return',
    {
      id: o.id,
      returnId: randomUUID(),
      lines: [{ itemId: o.items[0].id, qty: 2, restock: true }],
      expectedAmount: 1200,
      reason: 'Errado',
      method: 'pix',
      settleNow: true,
    },
    later,
  );
  const all = report(s, at - 1000, later + 1000, '2026-12-10', '2026-12-13');
  assert.equal(all.revenue, 1200);
  assert.equal(all.products[0].netRevenue, 1200);
  assert.equal(all.products[0].qty, 2);
  assert.equal(all.channels['Balcão'], 1200);
  assert.equal(all.ticket, 1200);
  assert.equal(
    commercialBreakdown(all).days.reduce((n, d) => n + d.revenue, 0),
    all.revenue,
  );
  const only = report(
    { ...s, orders: [], orderById: (id) => s.orders.find((x) => x.id === id) },
    later - 1000,
    later + 1000,
    '2026-12-13',
    '2026-12-13',
  );
  assert.equal(only.revenue, -1200);
  assert.equal(only.channels['Balcão'], -1200);
  assert.equal(only.products[0].netRevenue, -1200);
  assert.equal(qty(s, 'A'), 8);
  assert.equal(ledger(s, 'A'), 8);
});

test('garçons com o mesmo nome aparecem separados no relatório', () => {
  const s = initial();
  run(s, 'cash.open', { opening: 0 });
  product(s, 'A');
  for (const _ of [1, 2]) run(s, 'device.save', { name: 'João', role: 'waiter' });
  for (const [i, d] of s.devices.entries()) {
    const o = run(s, 'order.open', { card: String(i + 1) });
    run(s, 'order.waiter', { id: o.id, waiterId: d.id });
    run(s, 'order.add', { id: o.id, code: 'A', qty: 1 });
    run(s, 'order.pay', { id: o.id, payments: [{ method: 'pix', amount: 600 }] });
  }
  const r = report(s, at - 1, at + 1, '2026-12-10', '2026-12-10');
  assert.deepEqual(
    r.waiters.map((w) => [w.name, w.orders]),
    [
      ['João', 1],
      ['João', 1],
    ],
  );
});

test('cópia pedida pelo usuário reflete o momento e o dia segue São Paulo', (t) => {
  const dir = temp(t);
  const store = createStore(join(dir, 'pos.sqlite'));
  track(t, store);
  store.command('product.save', { code: 'A', name: 'Antes', price: 1 });
  const night = new Date('2026-12-24T21:30:00-03:00');
  assert.equal(automaticBackup(store, dir, night).day, '2026-12-24');
  store.command('product.save', { code: 'B', name: 'Depois', price: 1 });
  assert.equal(automaticBackup(store, dir, night).created, false);
  assert.equal(automaticBackup(store, dir, night, true).created, true);
  const files = readdirSync(join(dir, 'backups')).sort();
  assert.deepEqual(files, ['POSPDV-2026-12-24.json', 'POSPDV-2026-12-24.sqlite']);
  const json = JSON.parse(readFileSync(join(dir, 'backups', files[0]), 'utf8'));
  assert.equal(json.state.products.length, 2);
  assert.equal(readNativeSnapshot(join(dir, 'backups', files[1])).state.products.length, 2);
});

test('foto fica fora do cadastro, sem repetição, e volta inteira no backup', (t) => {
  const dir = temp(t);
  const path = join(dir, 'pos.sqlite');
  const store = createStore(path);
  track(t, store);
  const image = 'data:image/png;base64,' + Buffer.from('foto de teste').toString('base64');
  const a = store.command('product.save', { code: 'A', name: 'A', price: 1, image });
  store.command('product.save', { code: 'B', name: 'B', price: 1, image });
  assert.match(a.image, /^\/foto\/[a-f0-9]{64}$/);
  const db = new DatabaseSync(path);
  track(t, db);
  const count = () => db.prepare('SELECT COUNT(*) n FROM photos').get().n;
  assert.equal(count(), 1);
  store.command('product.save', { code: 'A', name: 'A2', price: 1, image: a.image });
  assert.equal(store.read().products[0].image, a.image);
  assert.throws(
    () => store.command('product.save', { code: 'B', name: 'B', price: 1, image: '/foto/' + 'f'.repeat(64) }),
    /Foto/,
  );
  const backup = store.exportBackup();
  assert.equal(backup.state.products[0].image, image);
  store.restoreBackup(backup);
  assert.equal(store.read().products[0].image, a.image);
  assert.equal(Buffer.from(store.photo(a.image.slice(6)).data).toString(), 'foto de teste');
});

test('itens e pagamentos do pedido acompanham cada gravação', (t) => {
  const dir = temp(t);
  const path = join(dir, 'pos.sqlite');
  const store = createStore(path);
  track(t, store);
  store.command('cash.open', { opening: 0 });
  store.command('product.save', { code: 'A', name: 'A', price: 500, station: 'Nenhum', category: 'Bebidas' });
  const o = store.command('order.open', {});
  store.command('order.add', { id: o.id, code: 'A', qty: 2 });
  const extra = store.command('order.add', { id: o.id, code: 'A', qty: 1 });
  store.command('order.remove', { id: o.id, itemId: extra.items[1].id });
  store.command('order.pay', { id: o.id, payments: [{ method: 'cash', amount: 1000 }] });
  const db = new DatabaseSync(path);
  track(t, db);
  assert.deepEqual(
    db
      .prepare('SELECT product_code, qty, total, sent FROM order_items')
      .all()
      .map((r) => ({ ...r })),
    [{ product_code: 'A', qty: 2, total: 1000, sent: 1 }],
  );
  assert.equal(db.prepare('SELECT SUM(amount) n FROM order_payments').get().n, 1000);
  assert.deepEqual(store.productSections(), [{ name: 'Bebidas', count: 1 }]);
  assert.equal(store.searchProducts({ section: 'Bebidas' })[0].code, 'A');
  assert.equal(store.searchProducts({ section: 'Outros' }).length, 0);
  const plan = db
    .prepare('EXPLAIN QUERY PLAN SELECT payload FROM orders WHERE customer_id = ? AND number < ?')
    .all('x', 1);
  assert.match(plan[0].detail, /orders_by_customer/);
});

test('turno fechado usa o resumo gravado no fechamento', (t) => {
  const store = createStore(join(temp(t), 'pos.sqlite'));
  track(t, store);
  store.command('cash.open', { opening: 100 });
  store.command('cash.close', { counted: 100 });
  store.command('cash.open', { opening: 200 });
  const s = store.read();
  assert.deepEqual(shiftsToSum(s.shifts), [s.shifts[1].id]);
  const rows = shiftSummaries(s, s.shifts, store.shiftTotals(shiftsToSum(s.shifts)));
  assert.deepEqual(
    rows.map((r) => r.expected),
    [100, 200],
  );
});

test('base v4 migra uma vez, guarda cópia anterior e recusa versão mais nova', (t) => {
  const dir = temp(t);
  const path = join(dir, 'pos.sqlite');
  const old = initial();
  run(old, 'cash.open', { opening: 0 });
  product(old, 'A', { station: 'Forno' });
  product(old, 'B');
  const image = 'data:image/png;base64,' + Buffer.from('x').toString('base64');
  Object.assign(old.products[1], { station: 'forno', image });
  run(old, 'customer.save', { name: 'Ana', phone: '16999990000' });
  run(old, 'ingredient.save', { code: 'P', name: 'Pão', unit: 'un', min: 0, cost: 1 });
  const o = sell(old, 'A', 2, 'pay');
  old.recipes.push({ code: 'B', yield: 1, items: [{ code: 'P', qty: 1000 }] });
  old.productMovements = undefined;
  delete old.productMovements;
  old.version = 4;
  const db = new DatabaseSync(path);
  db.exec(`CREATE TABLE meta (key TEXT PRIMARY KEY, payload TEXT NOT NULL);
    CREATE TABLE records (collection TEXT NOT NULL, idx INTEGER NOT NULL, rid TEXT, payload TEXT NOT NULL,
      PRIMARY KEY (collection, idx)) WITHOUT ROWID;
    CREATE UNIQUE INDEX products_code ON records(rid) WHERE collection = 'products';
    CREATE TABLE product_search (code TEXT PRIMARY KEY, name_key TEXT NOT NULL);
    CREATE TABLE orders (id TEXT PRIMARY KEY, number INTEGER NOT NULL UNIQUE, status TEXT NOT NULL, channel TEXT,
      table_id TEXT, card TEXT, customer TEXT, shift_id TEXT, total INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER, closed_at INTEGER, payload TEXT NOT NULL);`);
  const names = Object.keys(old).filter((k) => Array.isArray(old[k]));
  const meta = db.prepare('INSERT INTO meta VALUES(?,?)');
  meta.run('__collections', JSON.stringify(names));
  for (const [k, v] of Object.entries(old)) if (!Array.isArray(v)) meta.run(k, JSON.stringify(v));
  const rec = db.prepare('INSERT INTO records VALUES(?,?,?,?)');
  for (const k of names)
    if (k !== 'orders') old[k].forEach((x, i) => rec.run(k, i, x.code ?? x.id ?? null, JSON.stringify(x)));
  db.prepare(
    'INSERT INTO orders(id,number,status,channel,shift_id,total,created_at,closed_at,payload) VALUES(?,?,?,?,?,?,?,?,?)',
  ).run(o.id, 1, 'paid', o.channel, o.shiftId, o.total, at, at, JSON.stringify(o));
  db.close();

  let store = createStore(path);
  let s = store.read();
  assert.equal(s.version, 5);
  assert.equal(s.products[0].stockQty, 8);
  assert.equal(s.products[1].stockQty, null, 'ficha técnica passa a ser a única fonte');
  assert.equal(s.products[1].station, 'Forno');
  assert.match(s.products[1].image, /^\/foto\//);
  assert.equal(s.customers[0].name, 'Ana');
  const before = JSON.parse(JSON.stringify(s));
  store.close();
  store = createStore(path);
  s = store.read();
  assert.deepEqual(JSON.parse(JSON.stringify(s)), before, 'reabrir não migra de novo');
  store.close();
  const inspect = new DatabaseSync(path);
  assert.equal(inspect.prepare('SELECT COUNT(*) n FROM order_items').get().n, 1);
  assert.equal(inspect.prepare("SELECT COUNT(*) n FROM records WHERE collection='products'").get().n, 0);
  assert.equal(inspect.prepare('PRAGMA foreign_key_check').all().length, 0);
  const copies = readdirSync(join(dir, 'recovery-backups'));
  assert.equal(copies.length, 1);
  assert.equal(readNativeSnapshot(join(dir, 'recovery-backups', copies[0])).state.products[0].stockQty, 8);
  inspect.exec('PRAGMA user_version = 99');
  inspect.close();
  assert.throws(() => createStore(path), /versão mais nova/);
});

test('planilha atualiza preço de produto com ficha técnica sem exigir quantidade', () => {
  const s = initial();
  run(s, 'product.save', { code: 'A', name: 'Lanche', price: 500, stockMode: 'none', create: true });
  const input = {
    type: 'products',
    mode: 'update',
    headers: ['Código', 'Nome', 'Preço', 'Quantidade', 'Categoria'],
    rows: [['A', 'Lanche', '7,50', '', 'Lanches']],
  };
  const preview = previewSheet(s, input);
  assert.deepEqual(preview.errors, []);
  applySheet(s, { ...input, token: preview.token }, 'Teste');
  assert.equal(s.products[0].price, 750);
  assert.equal(s.products[0].stockQty, null);
  assert.equal(s.products[0].category, 'Lanches');
});

test('terminais da rede recebem todos os arquivos que suas telas importam', () => {
  const src = new URL('../src/', import.meta.url);
  const server = readFileSync(new URL('../server/index.js', import.meta.url), 'utf8');
  const set = (name) =>
    new Set(
      [
        ...server
          .match(new RegExp('const ' + name + ' = new Set\\(\\[([\\s\\S]*?)\\]\\)'))[1]
          .matchAll(/'([^']+)'/g),
      ].map((m) => m[1]),
    );
  const remote = set('remoteFiles');
  const lan = new Set([...remote, ...set('cashLanAssets')]);
  const missing = [];
  for (const [pages, allowed] of [
    [['garcom.html', 'cozinha-remota.html'], remote],
    [['index.html', 'login.html', 'financeiro.html', 'mesas.html', 'comandas.html'], lan],
  ])
    for (const page of pages) {
      const html = readFileSync(new URL(page, src), 'utf8');
      const queue = [...html.matchAll(/(?:src|href)="([\w./-]+\.(?:js|css))"/g)].map((m) => m[1]);
      const seen = new Set();
      while (queue.length) {
        const file = queue.pop().replace(/^\.\//, '');
        if (seen.has(file)) continue;
        seen.add(file);
        if (!allowed.has('/' + file)) missing.push(page + ' → ' + file);
        if (file.endsWith('.js') && !file.startsWith('vendor/'))
          for (const m of readFileSync(new URL(file, src), 'utf8').matchAll(
            /^(?:import|export) .*?from '\.\/([^']+)'|^} from '\.\/([^']+)'/gm,
          ))
            queue.push(m[1] || m[2]);
      }
    }
  assert.deepEqual(missing, []);
});
