import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { DatabaseSync } from 'node:sqlite';
import { createStore } from '../server/store.js';
import { initial, execute } from '../server/domain.js';
import { waiterCommand, waiterState } from '../server/waiter.js';
import { adminView } from '../server/views.js';
import { report } from '../server/finance.js';

const tmp = () => mkdtempSync(join(tmpdir(), 'pospdv-esc-'));

test('persistência normalizada: cada comando grava só as linhas tocadas e reabre idêntico', () => {
  const dir = tmp(),
    path = join(dir, 'pos.sqlite');
  let s = createStore(path);
  try {
    s.command('product.save', { code: 'A', name: 'Lanche', price: 1000, station: 'Nenhum' });
    s.command('cash.open', { opening: 0 });
    const o = s.command('order.open', { card: '15', customer: 'Joana' });
    s.command('order.add', { id: o.id, code: 'A', qty: 2 });
    const db = new DatabaseSync(path);
    // Tabelas normalizadas com índices, sem o JSON único antigo.
    const tables = db
      .prepare("SELECT name FROM sqlite_master WHERE type='table'")
      .all()
      .map((r) => r.name);
    assert.ok(tables.includes('orders') && tables.includes('records') && tables.includes('meta'));
    const row = db.prepare('SELECT number, status, card, customer, total FROM orders WHERE id=?').get(o.id);
    assert.deepEqual({ ...row }, { number: 1, status: 'open', card: '15', customer: 'Joana', total: 2000 });
    db.close();
    const before = JSON.stringify(s.read());
    s.close();
    s = createStore(path);
    assert.equal(JSON.stringify(s.read()), before);
  } finally {
    s.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('falha no comando desfaz memória e banco; leitura fora de comando é somente leitura', () => {
  const dir = tmp(),
    path = join(dir, 'pos.sqlite');
  const s = createStore(path);
  try {
    s.command('product.save', { code: 'A', name: 'Lanche', price: 1000, station: 'Nenhum' });
    const o = s.command('order.open', {});
    const before = JSON.stringify(s.read());
    assert.throws(() =>
      s.command('x', {}, (st) => {
        st.orders[0].items.push({ fake: true });
        st.orders.push({ id: 'z', number: 99, status: 'open', items: [] });
        st.settings.fake = 1;
        st.nextOrder = 500;
        throw new Error('falhou');
      }),
    );
    assert.equal(JSON.stringify(s.read()), before);
    assert.throws(() => {
      s.read().orders[0].status = 'paid';
    }, /somente leitura/);
    assert.equal(s.read().orders.find((x) => x.id === o.id).status, 'open');
  } finally {
    s.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('migra o banco antigo (JSON em pos_state) para as tabelas e preserva o legado', () => {
  const dir = tmp(),
    path = join(dir, 'pos.sqlite');
  const legacy = initial();
  execute(legacy, 'product.save', { code: 'A', name: 'Lanche', price: 500, station: 'Nenhum' });
  execute(legacy, 'cash.open', { opening: 0 });
  const o = execute(legacy, 'order.open', {});
  execute(legacy, 'order.add', { id: o.id, code: 'A', qty: 1 });
  const db = new DatabaseSync(path);
  db.exec('CREATE TABLE pos_state (id INTEGER PRIMARY KEY CHECK(id=1), payload TEXT NOT NULL)');
  db.prepare('INSERT INTO pos_state VALUES (1, ?)').run(JSON.stringify(legacy));
  db.close();
  const s = createStore(path);
  try {
    assert.equal(s.read().orders[0].total, 500);
    assert.equal(s.read().products[0].code, 'A');
    const db2 = new DatabaseSync(path);
    // O snapshot legado fica intacto para inspeção.
    assert.ok(db2.prepare('SELECT 1 FROM pos_state WHERE id=1').get());
    db2.close();
    const p = s.command('order.pay', { id: o.id, payments: [{ method: 'pix', amount: 500 }] });
    assert.equal(p.status, 'paid');
  } finally {
    s.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('comanda sem mesa: cartão único entre abertas, reutilizável após fechar, garçom opera por cartão', () => {
  const dir = tmp();
  const s = createStore(join(dir, 'pos.sqlite'));
  try {
    s.command('product.save', { code: 'A', name: 'Chopp', price: 1200, station: 'Nenhum' });
    s.command('cash.open', { opening: 0 });
    const a = s.command('order.open', { card: '7' });
    assert.equal(a.channel, 'Comanda');
    assert.equal(a.table, null);
    assert.throws(() => s.command('order.open', { card: ' 7 ' }), /já está aberta/);
    assert.throws(() => s.command('order.open', { channel: 'Comanda' }), /Canal inválido/);
    assert.throws(() => s.command('order.open', { card: 'x y' }), /inválido/);
    // Garçom abre por cartão, sem mesa, e lança itens.
    const w = s.command('order.open', { card: '8' }, (st, act, d) => waiterCommand(st, act, d, 'Ana'));
    s.command('order.add', { id: w.id, code: 'A', qty: 1 }, (st, act, d) => waiterCommand(st, act, d, 'Ana'));
    assert.ok(waiterState(s.read()).orders.some((o) => o.card === '8' && o.total === 1200));
    assert.throws(
      () => s.command('order.open', {}, (st, act, d) => waiterCommand(st, act, d, 'Ana')),
      /mesa ou o número da comanda/,
    );
    s.command('order.add', { id: a.id, code: 'A', qty: 1 });
    s.command('order.pay', { id: a.id, payments: [{ method: 'cash', amount: 1200 }] });
    const again = s.command('order.open', { card: '7' });
    assert.notEqual(again.id, a.id);
    // Trocar o cartão de uma comanda aberta respeita a unicidade.
    assert.throws(() => s.command('order.card', { id: again.id, card: '8' }), /já está aberta/);
    assert.equal(s.command('order.card', { id: again.id, card: '9' }).card, '9');
    // Busca indexada encontra pelo cartão, número e cliente.
    assert.equal(s.searchOrders({ q: '9', status: 'open' }).orders[0].id, again.id);
    assert.equal(s.searchOrders({ q: '#' + a.number }).orders[0].id, a.id);
  } finally {
    s.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('carga: 20 mil vendas com custo por venda estável, busca paginada e /api/state enxuto', () => {
  const dir = tmp();
  const s = createStore(join(dir, 'pos.sqlite'));
  try {
    s.command('product.save', { code: 'A', name: 'Lanche', price: 1000, station: 'Nenhum' });
    s.command('cash.open', { opening: 0 });
    const sale = (i) => {
      const o = s.command('order.open', { customer: 'Cliente ' + i });
      s.command('order.add', { id: o.id, code: 'A', qty: 1 });
      s.command('order.pay', { id: o.id, payments: [{ method: 'pix', amount: 1000 }] });
    };
    const N = 20000;
    let t = performance.now();
    for (let i = 0; i < 500; i++) sale(i);
    const early = (performance.now() - t) / 500;
    for (let i = 500; i < N - 500; i++) sale(i);
    t = performance.now();
    for (let i = N - 500; i < N; i++) sale(i);
    const late = (performance.now() - t) / 500;
    // Antes: ~146 ms por venda com 6 mil vendas (crescimento linear). Agora deve ficar baixo e estável.
    assert.ok(late < 25, 'venda com 20 mil pedidos levou ' + late.toFixed(1) + ' ms');
    assert.ok(late < early * 8 + 5, 'custo cresceu demais: ' + early.toFixed(1) + ' → ' + late.toFixed(1));
    t = performance.now();
    const page1 = s.searchOrders({ status: 'paid', limit: 50 });
    const page2 = s.searchOrders({ status: 'paid', limit: 50, before: page1.next });
    const byName = s.searchOrders({ q: 'Cliente 12345' });
    assert.ok(performance.now() - t < 300);
    assert.equal(page1.orders.length, 50);
    assert.equal(page2.orders[0].number, page1.orders.at(-1).number - 1);
    assert.equal(byName.orders[0].customer, 'Cliente 12345');
    // Estado das telas não carrega o histórico inteiro (turno fechado + mais de 24h).
    s.command('cash.close', { counted: s.read().orders.length * 1000 }, (st, a, d) => {
      const sh = st.shifts.find((x) => x.closedAt == null);
      sh.closedAt = 1;
      for (const o of st.orders) o.paidAt = 1;
      return sh;
    });
    assert.equal(adminView(s.read()).orders.length, 0);
    // Pedidos frios saem da memória, mas continuam no banco: busca, relatório e turnos por SQL.
    s.evict();
    assert.equal(s.read().orders.length, 0);
    assert.equal(s.orderCount(), N);
    assert.equal(s.searchOrders({ q: 'Cliente 19999' }).orders.length, 1);
    const old = s.ordersBetween(0, 2);
    assert.equal(old.length, N);
    assert.equal(report({ ...s.read(), orders: old }, 0, 2, '1970-01-01', '1970-01-01').revenue, N * 1000);
    const totals = s.shiftTotals().get(s.read().shifts[0].id);
    assert.equal(totals.orders, N);
    assert.equal(totals.payments.pix, N * 1000);
    // Reabrir carrega só o conjunto quente; nova venda segue normal e numerada em sequência.
    const nextNumber = s.read().nextOrder;
    s.command('cash.open', { opening: 0 });
    const fresh = s.command('order.open', {});
    assert.equal(fresh.number, nextNumber);
    assert.equal(s.read().orders.length, 1);
    assert.ok(s.getOrder(old[0].id));
    assert.ok(s.hydrate(old[0].id));
    assert.ok(s.read().orders.some((o) => o.id === old[0].id));
  } finally {
    s.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('HTTP: /api/orders busca global paginada e caixa só enxerga abertas e turno atual', async (t) => {
  const dir = tmp();
  const child = spawn(process.execPath, ['server/index.js'], {
    env: {
      ...process.env,
      POSPDV_LOCAL_AUTH: '0',
      NODE_ENV: 'test',
      PORT: '0',
      POSPDV_DATA_DIR: dir,
      POSPDV_LAN: '0',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  t.after(async () => {
    if (child.exitCode === null) {
      child.kill();
      await once(child, 'exit');
    }
    rmSync(dir, { recursive: true, force: true });
  });
  const base = await new Promise((resolve, reject) => {
    let out = '';
    const to = setTimeout(() => reject(Error('Servidor não iniciou')), 5000);
    child.stdout.on('data', (b) => {
      out += b;
      const m = out.match(/http:\/\/127\.0\.0\.1:\d+/);
      if (m) {
        clearTimeout(to);
        resolve(m[0]);
      }
    });
  });
  const cmd = async (action, data) => {
    const r = await fetch(base + '/api/command', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action, data }),
    });
    const v = await r.json();
    assert.equal(r.status, 200, v.error);
    return v.result;
  };
  await cmd('table.save', { id: 'M1', name: 'Varanda 3', x: 0, y: 0 });
  await cmd('product.save', { code: 'A', name: 'Lanche', price: 1000, station: 'Nenhum' });
  await cmd('cash.open', { opening: 0 });
  const m = await cmd('order.open', { table: 'M1' });
  const c = await cmd('order.open', { card: '42', customer: 'Bruno' });
  for (let i = 0; i < 5; i++) await cmd('order.open', {});
  const get = async (qs) => (await fetch(base + '/api/orders?' + qs)).json();
  assert.equal((await get('q=varanda')).orders[0].id, m.id);
  assert.equal((await get('q=varanda')).orders[0].tableName, 'Varanda 3');
  assert.equal((await get('q=42&status=open')).orders[0].id, c.id);
  assert.equal((await get('q=bruno')).orders[0].card, '42');
  const p1 = await get('status=open&limit=3');
  assert.equal(p1.orders.length, 3);
  const p2 = await get('status=open&limit=3&before=' + p1.next);
  assert.ok(p2.orders.every((o) => o.number < p1.next));
  assert.equal((await get('q=%25')).orders.length, 0);
});

test('converte o banco P16 (pedidos por posição) para pedidos por id sem perder dados', () => {
  const dir = tmp(),
    path = join(dir, 'pos.sqlite');
  const db = new DatabaseSync(path);
  db.exec(`CREATE TABLE meta (key TEXT PRIMARY KEY, payload TEXT NOT NULL);
    CREATE TABLE orders (idx INTEGER PRIMARY KEY, id TEXT NOT NULL UNIQUE, number INTEGER NOT NULL UNIQUE,
      status TEXT NOT NULL, channel TEXT, table_id TEXT, card TEXT, customer TEXT, shift_id TEXT,
      total INTEGER NOT NULL DEFAULT 0, created_at INTEGER, closed_at INTEGER, payload TEXT NOT NULL);
    CREATE INDEX orders_closed ON orders(closed_at);`);
  const base = initial();
  db.prepare('INSERT INTO meta VALUES (?, ?)').run(
    '__collections',
    JSON.stringify(Object.keys(base).filter((k) => Array.isArray(base[k]))),
  );
  for (const [k, v] of Object.entries(base))
    if (!Array.isArray(v)) db.prepare('INSERT INTO meta VALUES (?, ?)').run(k, JSON.stringify(v));
  const o = {
    id: 'o1',
    number: 1,
    status: 'open',
    channel: 'Comanda',
    card: '5',
    items: [],
    total: 0,
    createdAt: 1,
  };
  db.prepare(
    'INSERT INTO orders(idx,id,number,status,channel,card,total,created_at,payload) VALUES(0,?,?,?,?,?,?,?,?)',
  ).run('o1', 1, 'open', 'Comanda', '5', 0, 1, JSON.stringify(o));
  db.close();
  const s = createStore(path);
  try {
    assert.equal(s.read().orders[0].card, '5');
    assert.throws(() => s.command('order.open', { card: '5' }), /já está aberta/);
    const db2 = new DatabaseSync(path);
    assert.ok(!db2.prepare("SELECT 1 FROM pragma_table_info('orders') WHERE name='idx'").get());
    assert.ok(db2.prepare("SELECT 1 FROM sqlite_master WHERE name='orders_open_card'").get());
    db2.close();
  } finally {
    s.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
