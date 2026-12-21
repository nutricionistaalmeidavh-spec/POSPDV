import { DatabaseSync } from 'node:sqlite';
import { checkIntegrity, checkedSnapshot } from './sqlite-integrity.js';
import { migrateLegacyPurchases } from './purchase-migration.js';
import { initial, execute } from './domain.js';
import { upgrade } from './operations.js';
import { backup, validateBackup } from './backup.js';
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { randomUUID } from 'node:crypto';

// Persistência normalizada:
// - `meta`: chaves escalares/objetos da raiz do estado (settings, nextOrder, version...).
// - `orders`: uma linha por pedido (chave = id), com colunas indexadas para busca e restrições de unicidade.
//   Na memória ficam só os pedidos "quentes" (abertos, do turno aberto, das últimas 48 h ou com
//   entrega/produção em andamento); o histórico fica apenas no banco e é lido por SQL sob demanda.
// - `records`: uma linha por registro das demais coleções (produtos, mesas, tickets, movimentos...).
// O estado fica em memória (o servidor local é o único escritor); cada comando grava apenas as
// linhas que mudaram, dentro de uma transação SQLite. Em caso de erro a memória é restaurada
// a partir do banco.
const SCHEMA = `
PRAGMA journal_mode=WAL;
PRAGMA busy_timeout=5000;
PRAGMA synchronous=NORMAL;
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, payload TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS records (
  collection TEXT NOT NULL,
  idx INTEGER NOT NULL,
  rid TEXT,
  payload TEXT NOT NULL,
  PRIMARY KEY (collection, idx)
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS records_rid ON records(collection, rid);
CREATE UNIQUE INDEX IF NOT EXISTS products_code ON records(rid) WHERE collection = 'products';
CREATE INDEX IF NOT EXISTS products_name ON records(json_extract(payload, '$.name') COLLATE NOCASE)
  WHERE collection = 'products';
CREATE TABLE IF NOT EXISTS product_search (
  code TEXT PRIMARY KEY,
  name_key TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS product_search_name ON product_search(name_key);
CREATE TABLE IF NOT EXISTS orders (
  id TEXT PRIMARY KEY,
  number INTEGER NOT NULL UNIQUE,
  status TEXT NOT NULL,
  channel TEXT,
  table_id TEXT,
  card TEXT,
  customer TEXT,
  shift_id TEXT,
  total INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER,
  closed_at INTEGER,
  payload TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS orders_status_created ON orders(status, created_at DESC);
CREATE INDEX IF NOT EXISTS orders_closed ON orders(closed_at);
CREATE INDEX IF NOT EXISTS orders_shift ON orders(shift_id);
CREATE INDEX IF NOT EXISTS orders_customer ON orders(customer COLLATE NOCASE);
CREATE UNIQUE INDEX IF NOT EXISTS orders_open_table ON orders(table_id) WHERE status = 'open' AND table_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS orders_open_card ON orders(card) WHERE status = 'open' AND card IS NOT NULL;
`;

const ridOf = (x) => (x && typeof x === 'object' ? (x.id ?? x.code ?? null) : null);
const str = (v) => (v == null ? null : String(v));
const productNameKey = (v) =>
  String(v ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLocaleLowerCase('pt-BR');

export function createStore(path) {
  const db = new DatabaseSync(path);
  try {
    db.exec('PRAGMA busy_timeout=5000');
    checkIntegrity(db);
  } catch (e) {
    db.close();
    throw e;
  }
  // P16 gravava pedidos por posição (idx). Converte para chave por id antes de criar o esquema atual.
  const oldOrders = db.prepare("SELECT 1 FROM pragma_table_info('orders') WHERE name = 'idx'").get();
  if (oldOrders) {
    db.exec('BEGIN IMMEDIATE');
    try {
      db.exec('ALTER TABLE orders RENAME TO orders_p16');
      for (const r of db
        .prepare(
          "SELECT name FROM sqlite_master WHERE type='index' AND tbl_name='orders_p16' AND sql IS NOT NULL",
        )
        .all())
        db.exec('DROP INDEX "' + r.name + '"');
      db.exec(SCHEMA.replace(/PRAGMA[^;]*;/g, ''));
      db.exec(
        'INSERT INTO orders(id,number,status,channel,table_id,card,customer,shift_id,total,created_at,closed_at,payload) SELECT id,number,status,channel,table_id,card,customer,shift_id,total,created_at,closed_at,payload FROM orders_p16 ORDER BY idx',
      );
      db.exec('DROP TABLE orders_p16');
      db.exec('COMMIT');
    } catch (e) {
      db.exec('ROLLBACK');
      db.close();
      throw e;
    }
  }
  db.exec(SCHEMA);
  const q = {
    metaAll: db.prepare('SELECT key, payload FROM meta'),
    metaGet: db.prepare('SELECT payload FROM meta WHERE key = ?'),
    metaPut: db.prepare(
      'INSERT INTO meta(key,payload) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET payload=excluded.payload',
    ),
    metaDel: db.prepare('DELETE FROM meta WHERE key = ?'),
    recAll: db.prepare('SELECT collection, idx, payload FROM records ORDER BY collection, idx'),
    recColl: db.prepare('SELECT idx, payload FROM records WHERE collection = ? ORDER BY idx'),
    recGet: db.prepare('SELECT payload FROM records WHERE collection = ? AND idx = ?'),
    recPut: db.prepare(
      'INSERT INTO records(collection,idx,rid,payload) VALUES(?,?,?,?) ON CONFLICT(collection,idx) DO UPDATE SET rid=excluded.rid, payload=excluded.payload',
    ),
    recDelColl: db.prepare('DELETE FROM records WHERE collection = ?'),
    productSearchDel: db.prepare('DELETE FROM product_search'),
    productSearchPut: db.prepare(
      'INSERT INTO product_search(code,name_key) VALUES(?,?) ON CONFLICT(code) DO UPDATE SET name_key=excluded.name_key',
    ),
    ordAll: db.prepare('SELECT payload FROM orders ORDER BY number'),
    ordGet: db.prepare('SELECT payload FROM orders WHERE id = ?'),
    ordCustomer: db.prepare(
      "SELECT payload FROM orders WHERE json_extract(payload, '$.customerId') = ? AND number < ? ORDER BY number DESC LIMIT ?",
    ),
    ordCount: db.prepare('SELECT COUNT(*) n FROM orders'),
    ordHot: db.prepare(
      `SELECT payload FROM orders
       WHERE status = 'open' OR shift_id IN (SELECT value FROM json_each(?)) OR closed_at >= ?
          OR json_extract(payload, '$.delivery.status') IN ('received','preparing','ready','out')
       ORDER BY number`,
    ),
    ordRange: db.prepare('SELECT payload FROM orders WHERE closed_at >= ? AND closed_at < ? ORDER BY number'),
    ordShiftPay: db.prepare(
      `SELECT o.shift_id AS shift, json_extract(p.value, '$.method') AS method,
              SUM(json_extract(p.value, '$.amount')) AS amount
       FROM orders o, json_each(o.payload, '$.payments') p
       WHERE o.status IN ('open','paid') AND o.shift_id IS NOT NULL GROUP BY o.shift_id, method`,
    ),
    ordShiftCount: db.prepare(
      "SELECT shift_id AS shift, COUNT(*) n FROM orders WHERE status = 'paid' AND shift_id IS NOT NULL GROUP BY shift_id",
    ),
    ordPut: db.prepare(
      `INSERT INTO orders(id,number,status,channel,table_id,card,customer,shift_id,total,created_at,closed_at,payload)
       VALUES(?,?,?,?,?,?,?,?,?,?,?,?)
       ON CONFLICT(id) DO UPDATE SET number=excluded.number, status=excluded.status,
         channel=excluded.channel, table_id=excluded.table_id, card=excluded.card, customer=excluded.customer,
         shift_id=excluded.shift_id, total=excluded.total, created_at=excluded.created_at,
         closed_at=excluded.closed_at, payload=excluded.payload`,
    ),
    ordDelAll: db.prepare('DELETE FROM orders'),
  };

  const tx = (fn) => {
    db.exec('BEGIN IMMEDIATE');
    try {
      const v = fn();
      db.exec('COMMIT');
      return v;
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
  };

  if (!db.prepare('SELECT 1 FROM product_search LIMIT 1').get()) {
    tx(() => {
      q.productSearchDel.run();
      for (const row of q.recColl.all('products')) {
        const product = JSON.parse(row.payload);
        q.productSearchPut.run(String(product.code || ''), productNameKey(product.name));
      }
    });
  }

  // Gravação de um registro de pedido (com colunas indexadas).
  const putOrder = (o) => {
    q.ordPut.run(
      String(o.id),
      o.number,
      String(o.status),
      str(o.channel),
      str(o.table),
      str(o.card),
      o.customer ? String(o.customer) : null,
      str(o.shiftId),
      Number.isSafeInteger(o.total) ? o.total : 0,
      o.createdAt ?? null,
      o.paidAt ?? o.cancelledAt ?? o.closedAt ?? null,
      JSON.stringify(o),
    );
  };
  let colls = new Set();
  const ensureColl = (name) => {
    if (colls.has(name)) return;
    colls.add(name);
    q.metaPut.run('__collections', JSON.stringify([...colls]));
  };
  const writeCollection = (name, arr) => {
    ensureColl(name);
    if (name === 'orders') {
      // Em memória só existem os pedidos quentes: a regravação faz upsert e nunca apaga o histórico.
      arr.forEach((o) => putOrder(o));
      return;
    }
    q.recDelColl.run(name);
    if (name === 'products') q.productSearchDel.run();
    arr.forEach((x, i) => {
      q.recPut.run(name, i, str(name === 'products' ? x?.code : ridOf(x)), JSON.stringify(x));
      if (name === 'products') q.productSearchPut.run(String(x?.code || ''), productNameKey(x?.name));
    });
  };
  const writeAll = (s) => {
    db.exec('DELETE FROM meta; DELETE FROM records; DELETE FROM orders;');
    for (const o of s.orders || []) putOrder(o);
    s = { ...s, orders: [] };
    colls = new Set();
    for (const [k, v] of Object.entries(s)) {
      if (Array.isArray(v)) writeCollection(k, v);
      else q.metaPut.run(k, JSON.stringify(v));
    }
  };

  // Migração única, em uma transação, de formatos anteriores para as tabelas normalizadas:
  // - `pos_meta`/`pos_records` (P14: registros por posição, ainda sem colunas de negócio);
  // - `pos_state` (JSON único original).
  // As tabelas antigas permanecem intactas como snapshot de inspeção e não são lidas depois.
  const has = (name) => db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(name);
  tx(() => {
    if (q.metaGet.get('__collections')) return;
    let s = null;
    if (has('pos_meta') && db.prepare('SELECT 1 FROM pos_meta WHERE id=1').get()) {
      const { scalars, collections } = JSON.parse(
        db.prepare('SELECT payload FROM pos_meta WHERE id=1').get().payload,
      );
      s = { ...scalars };
      for (const name of collections) s[name] = [];
      for (const r of db
        .prepare('SELECT collection, payload FROM pos_records ORDER BY collection, ordinal')
        .all())
        (s[r.collection] ??= []).push(JSON.parse(r.payload));
    } else if (has('pos_state')) {
      const row = db.prepare('SELECT payload FROM pos_state WHERE id=1').get();
      if (row) s = JSON.parse(row.payload);
    }
    writeAll(upgrade(s || initial()));
  });

  const HOT_MS = 48 * 3600000;
  const openShiftIds = (s) => (s.shifts || []).filter((x) => x.closedAt == null).map((x) => x.id);
  const hotOrders = (s, now = Date.now()) =>
    q.ordHot.all(JSON.stringify(openShiftIds(s)), now - HOT_MS).map((r) => JSON.parse(r.payload));
  const load = () => {
    const s = {};
    colls = new Set(JSON.parse(q.metaGet.get('__collections')?.payload || '[]'));
    for (const name of colls) s[name] = [];
    for (const r of q.metaAll.all()) if (r.key !== '__collections') s[r.key] = JSON.parse(r.payload);
    for (const r of q.recAll.all()) (s[r.collection] ??= [])[r.idx] = JSON.parse(r.payload);
    s.orders = hotOrders(s);
    return upgrade(s);
  };
  let state = load();
  tx(() => {
    for (const name of migrateLegacyPurchases(state)) writeCollection(name, state[name]);
  });

  // Rastreamento de mudanças: Proxies persistentes (criados uma vez por objeto) registram, durante um
  // comando, quais registros foram tocados. Fora de um comando não há rastreamento.
  let dirty = null;
  const newDirty = () => ({ meta: new Set(), rows: new Map(), full: new Set() });
  const markRow = (coll, i) => {
    if (!dirty || dirty.full.has(coll)) return;
    let set = dirty.rows.get(coll);
    if (!set) dirty.rows.set(coll, (set = new Set()));
    set.add(i);
  };
  let caches = new Map(); // coleção/chave da raiz -> WeakMap(objeto -> proxy)
  const cacheFor = (k) => {
    let c = caches.get(k);
    if (!c) caches.set(k, (c = new WeakMap()));
    return c;
  };
  const proxies = new WeakSet();
  const deep = (obj, mark, cache) => {
    if (obj === null || typeof obj !== 'object') return obj;
    const hit = cache.get(obj);
    if (hit) return hit;
    const p = new Proxy(obj, {
      get: (t, k, r) => deep(Reflect.get(t, k, r), mark, cache),
      set(t, k, v) {
        mark();
        return Reflect.set(t, k, v);
      },
      deleteProperty(t, k) {
        mark();
        return Reflect.deleteProperty(t, k);
      },
      defineProperty(t, k, d) {
        mark();
        return Reflect.defineProperty(t, k, d);
      },
    });
    cache.set(obj, p);
    proxies.add(p);
    return p;
  };
  const resetColl = (name) => {
    dirty?.full.add(name);
    caches.delete('@' + name);
    caches.delete('#' + name);
  };
  const isIndex = (k) => typeof k === 'string' && /^\d+$/.test(k);
  // Buscas (find/some/filter...) avaliam o predicado sobre os objetos crus e só envolvem os resultados:
  // evita criar/consultar um Proxy por registro a cada busca linear.
  const FAST = new Set(['find', 'findLast', 'findIndex', 'findLastIndex', 'some', 'every', 'filter']);
  const wrapAt = (name, t, i) => {
    const v = t[i];
    if (v === null || typeof v !== 'object') return v;
    const elems = cacheFor('@' + name);
    return elems.get(v) || deep(v, () => markRow(name, i), elems);
  };
  const fast = (name, t, k) =>
    function (fn, thisArg) {
      // O predicado recebe o objeto cru; mutações nele não seriam rastreadas, então predicados devem ser puros.
      const pred = (x, i) => fn.call(thisArg, x, i, this);
      if (k === 'find' || k === 'findLast') {
        const i = t[k === 'find' ? 'findIndex' : 'findLastIndex'](pred);
        return i < 0 ? undefined : wrapAt(name, t, i);
      }
      if (k === 'filter') {
        const out = [];
        for (let i = 0; i < t.length; i++) if (pred(t[i], i)) out.push(wrapAt(name, t, i));
        return out;
      }
      return t[k](pred);
    };
  const collection = (name, arr) => {
    const own = cacheFor('#' + name);
    const hit = own.get(arr);
    if (hit) return hit;
    const p = new Proxy(arr, {
      get(t, k, r) {
        if (typeof k === 'string' && FAST.has(k)) return fast(name, t, k);
        const v = Reflect.get(t, k, r);
        if (!isIndex(k) || v === null || typeof v !== 'object') return v;
        const elems = cacheFor('@' + name);
        const e = elems.get(v);
        if (e) return e;
        const i = Number(k);
        return deep(v, () => markRow(name, i), elems);
      },
      set(t, k, v) {
        if (k === 'length') {
          if (v < t.length) resetColl(name);
        } else if (isIndex(k)) {
          // Mover um registro já existente (sort/splice) muda posições: regrava a coleção.
          if (proxies.has(v)) resetColl(name);
          else markRow(name, Number(k));
        } else resetColl(name);
        return Reflect.set(t, k, v);
      },
      deleteProperty(t, k) {
        resetColl(name);
        return Reflect.deleteProperty(t, k);
      },
    });
    own.set(arr, p);
    return p;
  };
  const rootProxy = (root) =>
    new Proxy(root, {
      get(t, k, r) {
        const v = Reflect.get(t, k, r);
        if (typeof k !== 'string') return v;
        if (Array.isArray(v)) return collection(k, v);
        return deep(v, () => dirty?.meta.add(k), cacheFor('$' + k));
      },
      set(t, k, v) {
        if (Array.isArray(v) || Array.isArray(t[k])) resetColl(k);
        else dirty?.meta.add(k);
        return Reflect.set(t, k, v);
      },
      deleteProperty(t, k) {
        if (Array.isArray(t[k])) resetColl(k);
        else dirty?.meta.add(k);
        return Reflect.deleteProperty(t, k);
      },
    });
  let proxy = rootProxy(state);

  // Grava somente o que mudou e rematerializa esses registros a partir do JSON gravado, para que a
  // memória fique idêntica ao banco e nenhum objeto fique compartilhado entre registros.
  const persist = () => {
    for (const k of dirty.meta) {
      if (Array.isArray(state[k])) dirty.full.add(k);
      else if (state[k] === undefined) q.metaDel.run(k);
      else {
        const json = JSON.stringify(state[k]);
        q.metaPut.run(k, json);
        state[k] = JSON.parse(json);
      }
    }
    for (const name of dirty.full) {
      const arr = JSON.parse(JSON.stringify(state[name] || []));
      writeCollection(name, arr);
      state[name] = arr;
    }
    for (const [name, rows] of dirty.rows) {
      if (dirty.full.has(name)) continue;
      ensureColl(name);
      const arr = state[name];
      const sorted = [...rows].sort((a, b) => a - b).filter((i) => i < arr.length && arr[i] !== undefined);
      for (const i of sorted) arr[i] = JSON.parse(JSON.stringify(arr[i]));
      if (name === 'orders') {
        for (const i of sorted) putOrder(arr[i]);
      } else
        for (const i of sorted)
          q.recPut.run(
            name,
            i,
            str(name === 'products' ? arr[i]?.code : ridOf(arr[i])),
            JSON.stringify(arr[i]),
          );
      if (name === 'products')
        for (const i of sorted)
          q.productSearchPut.run(String(arr[i]?.code || ''), productNameKey(arr[i]?.name));
    }
  };

  // Restaura em memória somente o que foi tocado por um comando que falhou.
  const revert = () => {
    caches = new Map();
    colls = new Set(JSON.parse(q.metaGet.get('__collections')?.payload || '[]'));
    for (const k of dirty.meta) {
      const r = q.metaGet.get(k);
      if (r) state[k] = JSON.parse(r.payload);
      else delete state[k];
    }
    // Pedidos: volta ao conjunto quente gravado no banco.
    if (dirty.full.has('orders') || dirty.rows.has('orders')) state.orders = hotOrders(state);
    for (const name of dirty.full)
      if (name !== 'orders') state[name] = q.recColl.all(name).map((r) => JSON.parse(r.payload));
    for (const [name, rows] of dirty.rows) {
      if (dirty.full.has(name) || name === 'orders') continue;
      const arr = state[name];
      for (const i of rows) {
        const r = q.recGet.get(name, i);
        if (r) arr[i] = JSON.parse(r.payload);
      }
      // Registros novos (push) que não chegaram ao banco são descartados.
      const persisted = db.prepare('SELECT COUNT(*) n FROM records WHERE collection = ?').get(name).n;
      if (arr.length > persisted) arr.length = persisted;
    }
    upgrade(state);
  };

  // Leituras recebem uma visão somente leitura: impede que rotas GET alterem o estado vivo sem persistir.
  const roCache = new WeakMap();
  const readonly = (obj) => {
    if (obj === null || typeof obj !== 'object') return obj;
    const hit = roCache.get(obj);
    if (hit) return hit;
    const p = new Proxy(obj, {
      get: (t, k, r) => readonly(Reflect.get(t, k, r)),
      set: () => {
        throw new TypeError('Estado somente leitura fora de um comando');
      },
      deleteProperty: () => {
        throw new TypeError('Estado somente leitura fora de um comando');
      },
      defineProperty: () => {
        throw new TypeError('Estado somente leitura fora de um comando');
      },
    });
    roCache.set(obj, p);
    return p;
  };
  const read = () => readonly(state);
  const clone = () => JSON.parse(JSON.stringify(state));

  // Busca paginada de pedidos no banco, usando os índices (não carrega o histórico inteiro).
  const searchStmt = new Map();
  function searchOrders({ q: text = '', status = 'all', limit = 30, before = null, shiftId = null } = {}) {
    const where = [],
      args = [];
    if (['open', 'paid', 'cancelled', 'merged'].includes(status)) {
      where.push('o.status = ?');
      args.push(status);
    }
    if (shiftId !== null) {
      where.push("(o.status = 'open' OR o.shift_id = ?)");
      args.push(shiftId);
    }
    if (Number.isSafeInteger(before)) {
      where.push('o.number < ?');
      args.push(before);
    }
    const t = String(text || '')
      .trim()
      .slice(0, 60);
    if (t) {
      const like = '%' + t.replace(/[\\%_]/g, (c) => '\\' + c) + '%';
      const n = /^#?\d+$/.test(t) ? Number(t.replace('#', '')) : null;
      where.push(
        "(o.number = ? OR o.card = ? OR o.customer LIKE ? ESCAPE '\\' COLLATE NOCASE OR o.channel LIKE ? ESCAPE '\\' COLLATE NOCASE OR o.table_id IN (SELECT rid FROM records WHERE collection = 'tables' AND json_extract(payload, '$.name') LIKE ? ESCAPE '\\' COLLATE NOCASE))",
      );
      args.push(n ?? -1, t.replace(/^#/, ''), like, like, like);
    }
    const lim = Math.min(Math.max(Number.isSafeInteger(limit) ? limit : 30, 1), 200);
    const sql =
      'SELECT o.payload FROM orders o' +
      (where.length ? ' WHERE ' + where.join(' AND ') : '') +
      ' ORDER BY o.number DESC LIMIT ' +
      (lim + 1);
    let st = searchStmt.get(sql);
    if (!st) searchStmt.set(sql, (st = db.prepare(sql)));
    const rows = st.all(...args).map((r) => JSON.parse(r.payload));
    const more = rows.length > lim;
    if (more) rows.length = lim;
    return { orders: rows, next: more ? rows.at(-1).number : null };
  }

  // Busca somente os produtos necessários para o caixa. Nunca retorna o catálogo inteiro por acidente.
  const productSearchStmt = new Map();
  function searchProducts({ q: text = '', codes = [], limit = 20, active = true, browse = false } = {}) {
    const cleanCodes = [...new Set((Array.isArray(codes) ? codes : []).filter((v) => typeof v === 'string'))]
      .map((v) => v.trim())
      .filter(Boolean)
      .slice(0, 50);
    const where = ["collection = 'products'"];
    const args = [];
    if (active) where.push("COALESCE(json_extract(payload, '$.active'), 1) = 1");
    if (cleanCodes.length) {
      where.push('rid IN (' + cleanCodes.map(() => '?').join(',') + ')');
      args.push(...cleanCodes);
    } else {
      const term = String(text || '')
        .trim()
        .slice(0, 80);
      if (!term && !browse) return [];
      if (term) {
        const prefix = productNameKey(term).replace(/[\\%_]/g, (c) => '\\' + c) + '%';
        where.push("(rid = ? OR rid LIKE ? ESCAPE '\\' OR product_search.name_key LIKE ? ESCAPE '\\')");
        args.push(term, prefix, prefix);
      }
    }
    const lim = Math.min(Math.max(Number.isSafeInteger(limit) ? limit : 20, 1), 50);
    const sql =
      'SELECT records.payload FROM records JOIN product_search ON product_search.code = records.rid WHERE ' +
      where.join(' AND ') +
      ' ORDER BY product_search.name_key LIMIT ' +
      (lim + 1);
    let st = productSearchStmt.get(sql);
    if (!st) productSearchStmt.set(sql, (st = db.prepare(sql)));
    let rows = st.all(...args).map((r) => JSON.parse(r.payload));
    if (rows.length || !text || cleanCodes.length) return rows.slice(0, lim);
    const containsSql =
      'SELECT records.payload FROM records JOIN product_search ON product_search.code = records.rid WHERE ' +
      [
        "collection = 'products'",
        ...(active ? ["COALESCE(json_extract(payload, '$.active'), 1) = 1"] : []),
      ].join(' AND ') +
      " AND (rid = ? OR product_search.name_key LIKE ? ESCAPE '\\')" +
      ' ORDER BY product_search.name_key LIMIT ' +
      (lim + 1);
    let contains = productSearchStmt.get(containsSql);
    if (!contains) productSearchStmt.set(containsSql, (contains = db.prepare(containsSql)));
    const term = String(text || '')
      .trim()
      .slice(0, 80);
    const wildcard = '%' + productNameKey(term).replace(/[\\%_]/g, (c) => '\\' + c) + '%';
    rows = contains.all(term, wildcard).map((r) => JSON.parse(r.payload));
    return rows.slice(0, lim);
  }

  // Tira da memória pedidos frios (já gravados): fechados há mais de 48 h, fora do turno aberto e
  // sem entrega em andamento. Roda ao abrir e periodicamente; não altera o banco.
  let sinceEvict = 0;
  const evict = (now = Date.now()) => {
    const shifts = new Set(openShiftIds(state));
    const activeTickets = new Set(
      state.tickets.filter((t) => !['delivered', 'cancelled'].includes(t.status)).map((t) => t.orderId),
    );
    const keep = state.orders.filter(
      (o) =>
        o.status === 'open' ||
        shifts.has(o.shiftId) ||
        (o.paidAt ?? o.cancelledAt ?? o.closedAt ?? 0) >= now - HOT_MS ||
        ['received', 'preparing', 'ready', 'out'].includes(o.delivery?.status) ||
        activeTickets.has(o.id),
    );
    if (keep.length !== state.orders.length) {
      state.orders = keep;
      caches = new Map();
    }
    sinceEvict = 0;
  };
  evict();
  const parse = (r) => JSON.parse(r.payload);
  return {
    read,
    searchOrders,
    searchProducts,
    customerOrders: (id, before = Number.MAX_SAFE_INTEGER, limit = 50) =>
      q.ordCustomer.all(id, before, limit).map(parse),
    evict,
    // Pedido por id direto no banco (inclui histórico fora da memória).
    getOrder: (id) => {
      const r = q.ordGet.get(String(id));
      return r ? parse(r) : null;
    },
    // Pedidos fechados no intervalo, para relatórios. Inclui 7 dias de margem antes do início para
    // capturar entregas concluídas no período de pedidos pagos antes dele; o relatório filtra exato.
    ordersBetween: (from, to) => q.ordRange.all(from - 7 * 86400000, to).map(parse),
    // Pagamentos e quantidade de pedidos pagos por turno, agregados em SQL.
    shiftTotals: () => {
      const out = new Map();
      for (const r of q.ordShiftCount.all()) out.set(r.shift, { orders: r.n, payments: {} });
      for (const r of q.ordShiftPay.all()) {
        const x = out.get(r.shift) || { orders: 0, payments: {} };
        x.payments[r.method] = (x.payments[r.method] || 0) + r.amount;
        out.set(r.shift, x);
      }
      return out;
    },
    orderCount: () => q.ordCount.get().n,
    // Traz um pedido do histórico de volta à memória (ex.: reimpressão); sai na próxima limpeza.
    hydrate(id) {
      if (state.orders.some((o) => o.id === id)) return true;
      const r = q.ordGet.get(String(id));
      if (!r) return false;
      const o = parse(r);
      const at = state.orders.findIndex((x) => x.number > o.number);
      if (at < 0) state.orders.push(o);
      else state.orders.splice(at, 0, o);
      caches = new Map();
      return true;
    },
    revision: () => state.events.length,
    checkIntegrity: () => checkIntegrity(db),
    nativeBackup: (target) => checkedSnapshot(db, target),
    exportBackup: () => backup({ ...clone(), orders: q.ordAll.all().map(parse) }),
    restoreBackup(value) {
      const next = upgrade(validateBackup(value));
      migrateLegacyPurchases(next);
      const result = tx(() => {
        const previous = backup({ ...clone(), orders: q.ordAll.all().map(parse) });
        const recovery = join(dirname(path), 'recovery-' + randomUUID() + '.json');
        writeFileSync(recovery, JSON.stringify(previous), { flag: 'wx', mode: 0o600 });
        writeAll(next);
        return { recovery };
      });
      state = load();
      caches = new Map();
      proxy = rootProxy(state);
      return result;
    },
    command(action, data, handler = execute) {
      if (action === 'order.return' && !state.orders.some((o) => o.id === data?.id)) {
        const r = q.ordGet.get(String(data?.id));
        if (r) {
          const o = parse(r);
          const at = state.orders.findIndex((x) => x.number > o.number);
          if (at < 0) state.orders.push(o);
          else state.orders.splice(at, 0, o);
          caches = new Map();
        }
      }
      dirty = newDirty();
      let begun = false;
      try {
        db.exec('BEGIN IMMEDIATE');
        begun = true;
        upgrade(proxy);
        const result = handler(proxy, action, data);
        persist();
        db.exec('COMMIT');
        begun = false;
        if (++sinceEvict >= 500) evict();
        // O resultado devolvido é uma cópia desacoplada do estado vivo.
        return result === undefined ? result : JSON.parse(JSON.stringify(result));
      } catch (e) {
        if (begun) {
          try {
            db.exec('ROLLBACK');
          } catch (rollbackError) {
            // SQLite may have already rolled back the transaction (FULL, IOERR, RAISE).
            if (!/no transaction is active/i.test(rollbackError.message)) throw rollbackError;
          } finally {
            revert();
          }
        }
        throw e;
      } finally {
        dirty = null;
      }
    },
    close: () => db.close(),
  };
}
