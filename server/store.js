import { DatabaseSync } from 'node:sqlite';
import { initial, execute } from './domain.js';
import { upgrade } from './operations.js';
import { backup, validateBackup } from './backup.js';
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { randomUUID } from 'node:crypto';
export function createStore(path) {
  const db = new DatabaseSync(path);
  db.exec(
    'PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000; CREATE TABLE IF NOT EXISTS pos_state (id INTEGER PRIMARY KEY CHECK(id=1), payload TEXT NOT NULL)',
  );
  const get = db.prepare('SELECT payload FROM pos_state WHERE id=1'),
    save = db.prepare(
      'INSERT INTO pos_state(id,payload) VALUES(1,?) ON CONFLICT(id) DO UPDATE SET payload=excluded.payload',
    );
  db.exec('BEGIN IMMEDIATE');
  try {
    if (!get.get()) save.run(JSON.stringify(initial()));
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
  const read = () => upgrade(JSON.parse(get.get().payload));
  return {
    read,
    exportBackup: () => backup(read()),
    restoreBackup(value) {
      const next = validateBackup(value);
      db.exec('BEGIN IMMEDIATE');
      try {
        const previous = backup(read());
        const recovery = join(dirname(path), 'recovery-' + randomUUID() + '.json');
        writeFileSync(recovery, JSON.stringify(previous), { flag: 'wx', mode: 0o600 });
        save.run(JSON.stringify(next));
        db.exec('COMMIT');
        return { recovery };
      } catch (e) {
        db.exec('ROLLBACK');
        throw e;
      }
    },
    command(action, data, handler = execute) {
      db.exec('BEGIN IMMEDIATE');
      try {
        const s = upgrade(JSON.parse(get.get().payload));
        const result = handler(s, action, data);
        save.run(JSON.stringify(s));
        db.exec('COMMIT');
        return result;
      } catch (e) {
        db.exec('ROLLBACK');
        throw e;
      }
    },
    close: () => db.close(),
  };
}
