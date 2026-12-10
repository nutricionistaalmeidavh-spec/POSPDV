import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { automaticBackup, backupStatus } from '../server/auto-backup.js';
import { createStore } from '../server/store.js';
import { validateBackup } from '../server/backup.js';

test('daily backup is restorable, idempotent, and retains 14 copies', () => {
  const dir = mkdtempSync(join(tmpdir(), 'pospdv-backup-'));
  const store = createStore(join(dir, 'db.sqlite'));
  try {
    store.command('product.save', { code: 'X', name: 'Lanche', price: 1000 });
    for (let day = 1; day <= 16; day++) {
      const now = new Date(Date.UTC(2026, 0, day, 12));
      assert.equal(automaticBackup(store, dir, now).created, true);
      assert.equal(automaticBackup(store, dir, now).created, false);
    }
    const status = backupStatus(dir);
    assert.equal(status.count, 14);
    const value = JSON.parse(readFileSync(join(dir, 'backups', status.latest), 'utf8'));
    assert.equal(validateBackup(value).products[0].code, 'X');
    store.restoreBackup(value);
    assert.equal(store.read().products[0].code, 'X');
  } finally {
    store.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
