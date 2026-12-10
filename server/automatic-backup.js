import {
  mkdirSync,
  readdirSync,
  writeFileSync,
  existsSync,
  renameSync,
  unlinkSync,
  lstatSync,
} from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
const pattern = /^auto-\d{4}-\d{2}-\d{2}\.json$/;
const day = (now) =>
  new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Sao_Paulo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date(now));
export function automaticBackup(dir, store) {
  const folder = join(dir, 'automatic-backups');
  let lastError = null;
  const files = () =>
    existsSync(folder)
      ? readdirSync(folder)
          .filter((name) => pattern.test(name) && lstatSync(join(folder, name)).isFile())
          .sort()
          .reverse()
      : [];
  function run(now = Date.now()) {
    const state = store.read();
    const s = state.settings || {};
    if (s.autoBackup === false) return;
    const retention =
      Number.isInteger(s.backupRetention) && s.backupRetention >= 7 && s.backupRetention <= 90
        ? s.backupRetention
        : 14;
    const name = 'auto-' + day(now) + '.json';
    mkdirSync(folder, { recursive: true, mode: 0o700 });
    const target = join(folder, name);
    if (!Array.isArray(state.users) || state.users.length || state.orders?.length) {
      const tmp = join(folder, '.pending-' + randomUUID());
      try {
        writeFileSync(tmp, JSON.stringify(store.exportBackup()), { flag: 'wx', mode: 0o600 });
        renameSync(tmp, target);
      } finally {
        if (existsSync(tmp)) unlinkSync(tmp);
      }
    }
    for (const old of files().slice(retention)) unlinkSync(join(folder, old));
    lastError = null;
  }
  function tick() {
    try {
      run();
    } catch (e) {
      lastError = e.message;
      console.error('Backup automático:', e.message);
    }
  }
  return {
    run,
    tick,
    status: () => ({ files: files(), lastError }),
    path(name) {
      if (!pattern.test(name) || !files().includes(name)) return null;
      return join(folder, name);
    },
  };
}
