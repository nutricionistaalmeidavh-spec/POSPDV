import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createStore } from '../server/store.js';
import { automaticBackup, backupStatus } from '../server/auto-backup.js';

test('Cópia SQLite preserva o estado confirmado e não sobrescreve um arquivo existente', () => {
  const dir = mkdtempSync(join(tmpdir(), 'pospdv-native-'));
  const store = createStore(join(dir, 'pos.sqlite'));
  try {
    store.command('product.save', { code: 'A', name: 'A', price: 100 });
    automaticBackup(store, dir, new Date('2026-12-10T12:00:00Z'));
    const names = backupStatus(dir).nativeFiles;
    assert.deepEqual(names, ['POSPDV-2026-12-10.sqlite']);
    const path = join(dir, 'backups', names[0]);
    assert.throws(() => store.nativeBackup(path), /já existe/);
    store.command('product.save', { code: 'B', name: 'B', price: 200 });
    const restored = createStore(path);
    try {
      assert.deepEqual(
        restored.read().products.map((p) => p.code),
        ['A'],
      );
      restored.checkIntegrity();
    } finally {
      restored.close();
    }
  } finally {
    store.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
test('Banco inválido não é substituído por uma instalação vazia', () => {
  const dir = mkdtempSync(join(tmpdir(), 'pospdv-corrupt-'));
  const path = join(dir, 'pos.sqlite');
  try {
    writeFileSync(path, 'not a sqlite file');
    assert.throws(() => createStore(path));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
