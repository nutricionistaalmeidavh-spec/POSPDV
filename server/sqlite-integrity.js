import { DatabaseSync } from 'node:sqlite';
import { existsSync, chmodSync, rmSync, renameSync, lstatSync } from 'node:fs';
import { backup, validateBackup } from './backup.js';
import { randomUUID } from 'node:crypto';
import { SCHEMA_VERSION } from './store-tables.js';

export function checkIntegrity(db) {
  const rows = db.prepare('PRAGMA quick_check').all();
  if (rows.length !== 1 || Object.values(rows[0])[0] !== 'ok')
    throw Error('Integridade do SQLite comprometida. Preserve a base e procure recuperação.');
}
export function checkedSnapshot(db, target) {
  if (existsSync(target)) throw Error('A cópia SQLite já existe');
  const temporary = target + '.' + randomUUID() + '.tmp';
  try {
    checkIntegrity(db);
    db.prepare('VACUUM INTO ?').run(temporary);
    const copy = new DatabaseSync(temporary, { readOnly: true });
    try {
      checkIntegrity(copy);
    } finally {
      copy.close();
    }
    chmodSync(temporary, 0o600);
    renameSync(temporary, target);
  } finally {
    rmSync(temporary, { force: true });
  }
}

export function sqliteErrorMessage(e) {
  const code = Number(e?.errcode) & 255;
  if ([5, 6].includes(code))
    return 'Banco ocupado ou bloqueado. Tente novamente; nenhuma base será recriada.';
  if (code === 13 || e?.code === 'ENOSPC')
    return 'Disco sem espaço. Libere espaço sem apagar a base do POSPDV.';
  if ([11, 26].includes(code))
    return 'Banco inválido ou corrompido. Preserve o arquivo e utilize uma cópia verificada.';
  return null;
}
export function readNativeSnapshot(path) {
  const file = lstatSync(path);
  if (!file.isFile() || file.size > 256 * 1024 * 1024)
    throw Error('Cópia SQLite inválida ou acima de 256 MB');
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    db.exec('PRAGMA trusted_schema=OFF; PRAGMA query_only=ON');
    checkIntegrity(db);
    if (db.prepare('PRAGMA user_version').get().user_version > SCHEMA_VERSION)
      throw Error('Cópia criada por uma versão mais nova do POSPDV');
    const keys = db
      .prepare("SELECT name FROM sqlite_master WHERE type='table'")
      .all()
      .map((r) => r.name);
    if (!['meta', 'records', 'orders'].every((k) => keys.includes(k)))
      throw Error('Cópia não pertence ao esquema POSPDV');
    const meta = db.prepare('SELECT key,payload FROM meta').all();
    const collections = JSON.parse(meta.find((r) => r.key === '__collections')?.payload || 'null');
    const keyValid = (k) =>
      typeof k === 'string' && /^[A-Za-z][A-Za-z0-9]*$/.test(k) && !['constructor', 'prototype'].includes(k);
    if (!Array.isArray(collections) || !collections.every(keyValid)) throw Error('Coleções inválidas');
    const s = Object.create(null);
    for (const k of collections) s[k] = [];
    for (const r of meta) {
      if (r.key === '__collections') continue;
      if (!keyValid(r.key) || Object.hasOwn(s, r.key)) throw Error('Metadados inválidos');
      s[r.key] = JSON.parse(r.payload);
    }
    for (const r of db.prepare('SELECT collection,idx,payload FROM records ORDER BY collection,idx').all()) {
      if (!Array.isArray(s[r.collection]) || r.collection === 'orders' || s[r.collection].length !== r.idx)
        throw Error('Registro fora da coleção');
      s[r.collection].push(JSON.parse(r.payload));
    }
    if (keys.includes('products') && keys.includes('photos')) {
      const rows = (sql) =>
        db
          .prepare(sql)
          .all()
          .map((r) => JSON.parse(r.payload));
      s.products = rows('SELECT payload FROM products ORDER BY idx').map((p) => {
        if (!p.image?.startsWith('/foto/')) return p;
        const f = db.prepare('SELECT mime, data FROM photos WHERE hash = ?').get(p.image.slice(6));
        return {
          ...p,
          image: f ? 'data:' + f.mime + ';base64,' + Buffer.from(f.data).toString('base64') : '',
        };
      });
      s.customers = rows('SELECT payload FROM customers ORDER BY idx');
      s.movements = rows("SELECT payload FROM stock_movements WHERE scope='ingredient' ORDER BY idx");
      s.productMovements = rows("SELECT payload FROM stock_movements WHERE scope='product' ORDER BY idx");
    }
    s.orders = db
      .prepare('SELECT payload FROM orders ORDER BY number')
      .all()
      .map((r) => JSON.parse(r.payload));
    const value = backup(s);
    validateBackup(value);
    return value;
  } finally {
    db.close();
  }
}
