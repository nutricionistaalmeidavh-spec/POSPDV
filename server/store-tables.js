// Tabelas próprias do esquema v5. O registro é gravado uma única vez em `payload`; as demais colunas são
// geradas pelo próprio SQLite a partir dele (ou calculadas na mesma gravação, no caso das chaves de busca),
// portanto não existe segunda cópia que possa divergir. Itens e pagamentos dos pedidos são mantidos por
// gatilhos do banco a cada gravação do pedido.
import { createHash } from 'node:crypto';
import { phoneKey, textKey } from './canonical.js';

export const SCHEMA_VERSION = 5;
export const PHOTO_PATH = '/foto/';
const field = (name, type = 'TEXT') =>
  type + " GENERATED ALWAYS AS (json_extract(payload, '$." + name + "')) VIRTUAL";

export const TABLES_SCHEMA = `
CREATE TABLE IF NOT EXISTS photos (
  hash TEXT PRIMARY KEY,
  mime TEXT NOT NULL,
  data BLOB NOT NULL
);
CREATE TABLE IF NOT EXISTS products (
  idx INTEGER PRIMARY KEY,
  payload TEXT NOT NULL,
  name_key TEXT NOT NULL,
  code ${field('code')} NOT NULL UNIQUE,
  name ${field('name')},
  price INTEGER GENERATED ALWAYS AS (json_extract(payload, '$.price')) VIRTUAL CHECK (price IS NULL OR price >= 0),
  active INTEGER GENERATED ALWAYS AS (COALESCE(json_extract(payload, '$.active'), 1)) VIRTUAL,
  station ${field('station')},
  stock_qty REAL GENERATED ALWAYS AS (json_extract(payload, '$.stockQty')) VIRTUAL
    CHECK (stock_qty IS NULL OR stock_qty >= 0),
  section TEXT GENERATED ALWAYS AS (
    CASE
      WHEN COALESCE(json_extract(payload, '$.category'), '') <> '' THEN json_extract(payload, '$.category')
      WHEN COALESCE(json_extract(payload, '$.station'), 'Nenhum') <> 'Nenhum' THEN json_extract(payload, '$.station')
      ELSE 'Outros'
    END
  ) VIRTUAL,
  photo TEXT GENERATED ALWAYS AS (
    CASE WHEN json_extract(payload, '$.image') LIKE '/foto/%' THEN substr(json_extract(payload, '$.image'), 7) END
  ) VIRTUAL REFERENCES photos(hash)
);
CREATE INDEX IF NOT EXISTS products_by_name ON products(active, name_key);
CREATE INDEX IF NOT EXISTS products_by_section ON products(active, section, name_key);
CREATE INDEX IF NOT EXISTS products_by_photo ON products(photo) WHERE photo IS NOT NULL;
CREATE TABLE IF NOT EXISTS customers (
  idx INTEGER PRIMARY KEY,
  payload TEXT NOT NULL,
  phone_key TEXT,
  id ${field('id')} UNIQUE,
  name ${field('name')}
);
CREATE INDEX IF NOT EXISTS customers_by_phone ON customers(phone_key);
CREATE TABLE IF NOT EXISTS stock_movements (
  scope TEXT NOT NULL CHECK (scope IN ('ingredient', 'product')),
  idx INTEGER NOT NULL,
  payload TEXT NOT NULL,
  code ${field('code')},
  kind ${field('kind')},
  delta ${field('delta', 'INTEGER')},
  at ${field('at', 'INTEGER')},
  order_id ${field('orderId')},
  PRIMARY KEY (scope, idx)
);
CREATE INDEX IF NOT EXISTS stock_movements_by_code ON stock_movements(scope, code, idx);
CREATE TABLE IF NOT EXISTS order_items (
  order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  item_id TEXT,
  product_code TEXT,
  name TEXT,
  qty REAL NOT NULL,
  unit_price INTEGER,
  total INTEGER NOT NULL,
  promotion_discount INTEGER NOT NULL DEFAULT 0,
  cost INTEGER,
  sent INTEGER NOT NULL DEFAULT 0,
  waiter_id TEXT,
  PRIMARY KEY (order_id, position)
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS order_items_by_product ON order_items(product_code);
CREATE TABLE IF NOT EXISTS order_payments (
  order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  method TEXT NOT NULL,
  amount INTEGER NOT NULL,
  PRIMARY KEY (order_id, position)
) WITHOUT ROWID;
`;

const lines = `
  DELETE FROM order_items WHERE order_id = NEW.id;
  DELETE FROM order_payments WHERE order_id = NEW.id;
  INSERT INTO order_items
    SELECT NEW.id, key, json_extract(value, '$.id'), json_extract(value, '$.code'), json_extract(value, '$.name'),
      COALESCE(json_extract(value, '$.qty'), 0), json_extract(value, '$.price'),
      COALESCE(json_extract(value, '$.total'), 0), COALESCE(json_extract(value, '$.promotionDiscount'), 0),
      json_extract(value, '$.cost'), COALESCE(json_extract(value, '$.sent'), 0), json_extract(value, '$.waiterId')
    FROM json_each(NEW.payload, '$.items');
  INSERT INTO order_payments
    SELECT NEW.id, key, COALESCE(json_extract(value, '$.method'), 'other'), COALESCE(json_extract(value, '$.amount'), 0)
    FROM json_each(NEW.payload, '$.payments');
`;
export const ORDER_TRIGGERS = `
CREATE TRIGGER IF NOT EXISTS orders_lines_insert AFTER INSERT ON orders BEGIN ${lines} END;
CREATE TRIGGER IF NOT EXISTS orders_lines_update AFTER UPDATE OF payload ON orders BEGIN ${lines} END;
`;

const str = (v) => (v == null ? null : String(v));

// Acesso por coleção. `records` continua atendendo as coleções pequenas e de configuração.
export function collections(db) {
  const photoPut = db.prepare(
    'INSERT INTO photos(hash, mime, data) VALUES(?,?,?) ON CONFLICT(hash) DO NOTHING',
  );
  const photoGet = db.prepare('SELECT mime, data FROM photos WHERE hash = ?');
  const photoHas = db.prepare('SELECT 1 FROM photos WHERE hash = ?');
  const photoClean = db.prepare(
    'DELETE FROM photos WHERE NOT EXISTS (SELECT 1 FROM products WHERE products.photo = photos.hash)',
  );
  let photoChanged = false;

  // A foto sai do cadastro e vai para `photos`, identificada pelo conteúdo (fotos iguais ocupam uma linha).
  const storePhoto = (product) => {
    const image = product?.image;
    if (typeof image !== 'string' || !image) return product;
    const m = /^data:(image\/(?:png|jpeg|webp));base64,(.*)$/s.exec(image);
    if (m) {
      const hash = createHash('sha256').update(image).digest('hex');
      photoPut.run(hash, m[1], Buffer.from(m[2], 'base64'));
      photoChanged = true;
      return { ...product, image: PHOTO_PATH + hash };
    }
    if (image.startsWith(PHOTO_PATH) && photoHas.get(image.slice(PHOTO_PATH.length))) return product;
    return { ...product, image: '' };
  };
  const photo = (hash) => photoGet.get(String(hash)) || null;
  // Backup exportado continua autossuficiente: a foto volta para dentro do produto.
  const embedPhoto = (product) => {
    if (!product.image?.startsWith(PHOTO_PATH)) return product;
    const p = photo(product.image.slice(PHOTO_PATH.length));
    return {
      ...product,
      image: p ? 'data:' + p.mime + ';base64,' + Buffer.from(p.data).toString('base64') : '',
    };
  };

  const dedicated = (table, { scope = null, extra = null, prepare = (x) => x } = {}) => {
    const cols = [...(scope ? ['scope'] : []), 'idx', 'payload', ...(extra ? [extra.column] : [])];
    const where = scope ? " WHERE scope = '" + scope + "'" : '';
    const and = scope ? where + ' AND ' : ' WHERE ';
    const put = db.prepare(
      'INSERT INTO ' +
        table +
        '(' +
        cols.join(',') +
        ') VALUES(' +
        cols.map(() => '?').join(',') +
        ')' +
        ' ON CONFLICT(' +
        (scope ? 'scope, ' : '') +
        'idx) DO UPDATE SET payload = excluded.payload' +
        (extra ? ', ' + extra.column + ' = excluded.' + extra.column : ''),
    );
    const all = db.prepare('SELECT idx, payload FROM ' + table + where + ' ORDER BY idx');
    const get = db.prepare('SELECT payload FROM ' + table + and + 'idx = ?');
    const clear = db.prepare('DELETE FROM ' + table + where);
    const count = db.prepare('SELECT COUNT(*) n FROM ' + table + where);
    return {
      put(idx, value) {
        const stored = prepare(value);
        const json = JSON.stringify(stored);
        put.run(...(scope ? [scope] : []), idx, json, ...(extra ? [extra.of(stored)] : []));
        return json;
      },
      all: () => all.all(),
      get: (idx) => get.get(idx),
      clear: () => clear.run(),
      count: () => count.get().n,
    };
  };
  const own = {
    products: dedicated('products', {
      extra: { column: 'name_key', of: (p) => textKey(p?.name) },
      prepare: storePhoto,
    }),
    customers: dedicated('customers', { extra: { column: 'phone_key', of: (c) => phoneKey(c?.phone) } }),
    movements: dedicated('stock_movements', { scope: 'ingredient' }),
    productMovements: dedicated('stock_movements', { scope: 'product' }),
  };

  const recPut = db.prepare(
    'INSERT INTO records(collection,idx,rid,payload) VALUES(?,?,?,?) ON CONFLICT(collection,idx) DO UPDATE SET rid=excluded.rid, payload=excluded.payload',
  );
  const recAll = db.prepare('SELECT idx, payload FROM records WHERE collection = ? ORDER BY idx');
  const recGet = db.prepare('SELECT payload FROM records WHERE collection = ? AND idx = ?');
  const recClear = db.prepare('DELETE FROM records WHERE collection = ?');
  const recCount = db.prepare('SELECT COUNT(*) n FROM records WHERE collection = ?');
  const generic = (name) => ({
    put(idx, value) {
      const json = JSON.stringify(value);
      const rid = value && typeof value === 'object' ? (value.id ?? value.code ?? null) : null;
      recPut.run(name, idx, str(rid), json);
      return json;
    },
    all: () => recAll.all(name),
    get: (idx) => recGet.get(name, idx),
    clear: () => recClear.run(name),
    count: () => recCount.get(name).n,
  });
  const cache = new Map(Object.entries(own));
  return {
    of(name) {
      let c = cache.get(name);
      if (!c) cache.set(name, (c = generic(name)));
      return c;
    },
    dedicatedNames: Object.keys(own),
    legacy: (name) => recAll.all(name),
    clearLegacy: (name) => recClear.run(name),
    photo,
    embedPhoto,
    cleanPhotos(force = false) {
      if (force || photoChanged) photoClean.run();
      photoChanged = false;
    },
  };
}
