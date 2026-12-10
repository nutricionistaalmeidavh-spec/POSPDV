import { DatabaseSync } from 'node:sqlite';
import { existsSync, chmodSync, rmSync, renameSync } from 'node:fs';
import { randomUUID } from 'node:crypto';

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
