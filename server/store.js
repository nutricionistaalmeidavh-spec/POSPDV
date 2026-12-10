import { DatabaseSync } from 'node:sqlite';
import { initial, execute } from './domain.js';
import { upgrade } from './operations.js';
import { backup, validateBackup } from './backup.js';
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { randomUUID } from 'node:crypto';

// Persistência normalizada:
// - `meta`: chaves escalares/objetos da raiz do estado (settings, nextOrder, version...).
// - `orders`: uma linha por pedido, com colunas indexadas para busca e restrições de unicidade.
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
CREATE TABLE IF NOT EXISTS orders (
  idx INTEGER PRIMARY KEY,
  id TEXT NOT NULL UNIQUE,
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

export function createStore(path) {
  const db = new DatabaseSync(path);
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
    ordAll: db.prepare('SELECT payload FROM orders ORDER BY idx'),
    ordGet: db.prepare('SELECT payload FROM orders WHERE idx = ?'),
    ordDelIdx: db.prepare('DELETE FROM orders WHERE idx = ?'),
    ordPut: db.prepare(
      `INSERT INTO orders(idx,id,number,status,channel,table_id,card,customer,shift_id,total,created_at,closed_at,payload)
       VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)
       ON CONFLICT(idx) DO UPDATE SET id=excluded.id, number=excluded.number, status=excluded.status,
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

  // Gravação de um registro de pedido (com colunas indexadas).
  const putOrder = (i, o) => {
    // Linhas de mesma posição são atualizadas; um pedido que mudou de posição exige liberar o id antes.
    q.ordPut.run(
      i,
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
      q.ordDelAll.run();
      arr.forEach((o, i) => putOrder(i, o));
      return;
    }
    q.recDelColl.run(name);
    arr.forEach((x, i) =>
      q.recPut.run(name, i, str(name === 'products' ? x?.code : ridOf(x)), JSON.stringify(x)),
    );
  };
  const writeAll = (s) => {
    db.exec('DELETE FROM meta; DELETE FROM records; DELETE FROM orders;');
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

  const load = () => {
    const s = {};
    colls = new Set(JSON.parse(q.metaGet.get('__collections')?.payload || '[]'));
    for (const name of colls) s[name] = [];
    for (const r of q.metaAll.all()) if (r.key !== '__collections') s[r.key] = JSON.parse(r.payload);
    for (const r of q.recAll.all()) (s[r.collection] ??= [])[r.idx] = JSON.parse(r.payload);
    s.orders = q.ordAll.all().map((r) => JSON.parse(r.payload));
    return upgrade(s);
  };
  let state = load();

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
        // Remove primeiro as posições alteradas para não violar UNIQUE(id/number) durante a troca.
        for (const i of sorted) q.ordDelIdx.run(i);
        for (const i of sorted) putOrder(i, arr[i]);
      } else
        for (const i of sorted)
          q.recPut.run(
            name,
            i,
            str(name === 'products' ? arr[i]?.code : ridOf(arr[i])),
            JSON.stringify(arr[i]),
          );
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
    const reload = (name) =>
      name === 'orders'
        ? q.ordAll.all().map((r) => JSON.parse(r.payload))
        : q.recColl.all(name).map((r) => JSON.parse(r.payload));
    for (const name of dirty.full) state[name] = reload(name);
    for (const [name, rows] of dirty.rows) {
      if (dirty.full.has(name)) continue;
      const fresh = name === 'orders' ? q.ordAll : null;
      const arr = state[name];
      let maxPersisted = -1;
      for (const i of rows) {
        const r = fresh ? q.ordGet.get(i) : q.recGet.get(name, i);
        if (r) {
          arr[i] = JSON.parse(r.payload);
          maxPersisted = Math.max(maxPersisted, i);
        }
      }
      // Registros novos (push) que não chegaram ao banco são descartados.
      const persisted =
        name === 'orders'
          ? db.prepare('SELECT COUNT(*) n FROM orders').get().n
          : db.prepare('SELECT COUNT(*) n FROM records WHERE collection = ?').get(name).n;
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

  return {
    read,
    searchOrders,
    revision: () => state.events.length,
    exportBackup: () => backup(clone()),
    restoreBackup(value) {
      const next = upgrade(validateBackup(value));
      return tx(() => {
        const previous = backup(clone());
        const recovery = join(dirname(path), 'recovery-' + randomUUID() + '.json');
        writeFileSync(recovery, JSON.stringify(previous), { flag: 'wx', mode: 0o600 });
        writeAll(next);
        state = load();
        caches = new Map();
        proxy = rootProxy(state);
        return { recovery };
      });
    },
    command(action, data, handler = execute) {
      dirty = newDirty();
      db.exec('BEGIN IMMEDIATE');
      try {
        upgrade(proxy);
        const result = handler(proxy, action, data);
        persist();
        db.exec('COMMIT');
        // O resultado devolvido é uma cópia desacoplada do estado vivo.
        return result === undefined ? result : JSON.parse(JSON.stringify(result));
      } catch (e) {
        db.exec('ROLLBACK');
        revert();
        throw e;
      } finally {
        dirty = null;
      }
    },
    close: () => db.close(),
  };
}
