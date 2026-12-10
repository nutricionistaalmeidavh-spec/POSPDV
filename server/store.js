import { DatabaseSync } from 'node:sqlite';
import { initial, execute } from './domain.js';
import { upgrade } from './operations.js';
import { backup, validateBackup } from './backup.js';
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { randomUUID } from 'node:crypto';

export function createStore(path) {
  const db = new DatabaseSync(path);
  db.exec(`
    PRAGMA journal_mode=WAL;
    PRAGMA busy_timeout=5000;
    CREATE TABLE IF NOT EXISTS pos_meta (id INTEGER PRIMARY KEY CHECK(id=1), payload TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS pos_records (
      collection TEXT NOT NULL,
      ordinal INTEGER NOT NULL,
      payload TEXT NOT NULL,
      PRIMARY KEY(collection,ordinal)
    ) WITHOUT ROWID;
  `);
  const metaGet = db.prepare('SELECT payload FROM pos_meta WHERE id=1');
  const metaSave = db.prepare(
    'INSERT INTO pos_meta VALUES(1,?) ON CONFLICT(id) DO UPDATE SET payload=excluded.payload',
  );
  const rowsGet = db.prepare(
    'SELECT collection, ordinal, payload FROM pos_records ORDER BY collection,ordinal',
  );
  const rowSave = db.prepare(
    'INSERT INTO pos_records VALUES(?,?,?) ON CONFLICT(collection,ordinal) DO UPDATE SET payload=excluded.payload',
  );
  const rowDelete = db.prepare('DELETE FROM pos_records WHERE collection=? AND ordinal=?');
  const transaction = (fn) => {
    db.exec('BEGIN IMMEDIATE');
    try {
      const result = fn();
      db.exec('COMMIT');
      return result;
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
  };
  function snapshot() {
    const meta = metaGet.get();
    const { scalars, collections } = JSON.parse(meta.payload);
    const state = { ...scalars };
    for (const name of collections)
      Object.defineProperty(state, name, { value: [], writable: true, enumerable: true, configurable: true });
    const rows = rowsGet.all();
    for (const row of rows) state[row.collection].push(JSON.parse(row.payload));
    return { state: upgrade(state), rows, meta: meta.payload };
  }
  function persist(state, previous = { rows: [], meta: null }) {
    const scalars = {};
    const collections = [];
    const old = new Map(previous.rows.map((row) => [row.collection + ':' + row.ordinal, row]));
    for (const [name, value] of Object.entries(state)) {
      if (!Array.isArray(value)) {
        scalars[name] = value;
        continue;
      }
      collections.push(name);
      for (let i = 0; i < value.length; i++) {
        const key = name + ':' + i;
        const payload = JSON.stringify(value[i]);
        if (old.get(key)?.payload !== payload) rowSave.run(name, i, payload);
        old.delete(key);
      }
    }
    for (const row of old.values()) rowDelete.run(row.collection, row.ordinal);
    const meta = JSON.stringify({ scalars, collections });
    if (meta !== previous.meta) metaSave.run(meta);
  }
  try {
    transaction(() => {
      if (metaGet.get()) return;
      const hasLegacy = db
        .prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='pos_state'")
        .get();
      const legacy = hasLegacy ? db.prepare('SELECT payload FROM pos_state WHERE id=1').get() : null;
      // The old table remains an untouched migration snapshot; never read it once metadata exists.
      persist(legacy ? upgrade(JSON.parse(legacy.payload)) : initial());
    });
  } catch (e) {
    db.close();
    throw e;
  }
  const read = () => {
    db.exec('BEGIN');
    try {
      const state = snapshot().state;
      db.exec('COMMIT');
      return state;
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
  };
  return {
    read,
    exportBackup: () => backup(read()),
    restoreBackup(value) {
      const next = validateBackup(value);
      return transaction(() => {
        const previous = snapshot();
        const recovery = join(dirname(path), 'recovery-' + randomUUID() + '.json');
        writeFileSync(recovery, JSON.stringify(backup(previous.state)), { flag: 'wx', mode: 0o600 });
        persist(upgrade(next), previous);
        return { recovery };
      });
    },
    command(action, data, handler = execute) {
      return transaction(() => {
        const previous = snapshot();
        const result = handler(previous.state, action, data);
        persist(previous.state, previous);
        return result;
      });
    },
    close: () => db.close(),
  };
}
