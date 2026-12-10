import { mkdirSync, readdirSync, writeFileSync, renameSync, rmSync, existsSync, lstatSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';

export const BACKUP_LIMIT = 256 * 1024 * 1024;
export function automaticBackup(store, dir, now = new Date(), manual = false) {
  const settings = store.read().settings || {};
  if (settings.autoBackup === false && !manual) return { created: false, disabled: true };
  const folder = join(dir, 'backups');
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  const day = now.toISOString().slice(0, 10);
  const file = join(folder, 'POSPDV-' + day + '.json');
  const sqlite = join(folder, 'POSPDV-' + day + '.sqlite');
  if (!existsSync(sqlite)) store.nativeBackup(sqlite);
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
    .filter((name) => /^POSPDV-\d{4}-\d{2}-\d{2}\.json$/.test(name) && lstatSync(join(folder, name)).isFile())
    .sort()
    .reverse();
  for (const name of files.slice(retention(settings))) rmSync(join(folder, name));
  const native = readdirSync(folder)
    .filter(
      (name) => /^POSPDV-\d{4}-\d{2}-\d{2}\.sqlite$/.test(name) && lstatSync(join(folder, name)).isFile(),
    )
    .sort()
    .reverse();
  for (const name of native.slice(retention(settings))) rmSync(join(folder, name));
  return { created: true, day };
}
function retention(settings = {}) {
  const n = settings.backupRetention;
  return Number.isInteger(n) && n >= 7 && n <= 90 ? n : 14;
}
export function backupStatus(dir, settings = {}) {
  const folder = join(dir, 'backups');
  const files = existsSync(folder)
    ? readdirSync(folder)
        .filter(
          (name) => /^POSPDV-\d{4}-\d{2}-\d{2}\.json$/.test(name) && lstatSync(join(folder, name)).isFile(),
        )
        .sort()
        .reverse()
    : [];
  return {
    nativeFiles: existsSync(folder)
      ? readdirSync(folder)
          .filter(
            (name) =>
              /^POSPDV-\d{4}-\d{2}-\d{2}\.sqlite$/.test(name) && lstatSync(join(folder, name)).isFile(),
          )
          .sort()
          .reverse()
      : [],
    latest: files[0] || null,
    count: files.length,
    retention: retention(settings),
    files,
    enabled: settings.autoBackup !== false,
  };
}
