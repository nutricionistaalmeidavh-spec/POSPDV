import { mkdirSync, readdirSync, writeFileSync, renameSync, rmSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';

export const BACKUP_LIMIT = 256 * 1024 * 1024;
export function automaticBackup(store, dir, now = new Date()) {
  const folder = join(dir, 'backups');
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  const day = now.toISOString().slice(0, 10);
  const file = join(folder, 'POSPDV-' + day + '.json');
  if (existsSync(file)) return { created: false, day };
  const data = JSON.stringify(store.exportBackup());
  if (Buffer.byteLength(data) > BACKUP_LIMIT)
    throw Error('Backup excede o limite de restauração; exporte por procedimento administrativo.');
  const tmp = file + '.' + randomUUID() + '.tmp';
  try {
    writeFileSync(tmp, data, { flag: 'wx', mode: 0o600 });
    renameSync(tmp, file);
  } finally {
    rmSync(tmp, { force: true });
  }
  const files = readdirSync(folder)
    .filter((name) => /^POSPDV-\d{4}-\d{2}-\d{2}\.json$/.test(name))
    .sort()
    .reverse();
  for (const name of files.slice(14)) rmSync(join(folder, name));
  return { created: true, day };
}
export function backupStatus(dir) {
  const folder = join(dir, 'backups');
  const files = existsSync(folder)
    ? readdirSync(folder)
        .filter((name) => /^POSPDV-\d{4}-\d{2}-\d{2}\.json$/.test(name))
        .sort()
        .reverse()
    : [];
  return { latest: files[0] || null, count: files.length, retention: 14 };
}
