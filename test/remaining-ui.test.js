import test from 'node:test';
import assert from 'node:assert/strict';
import { menuEngineering } from '../src/analytics-model.js';
import { automaticBackup, backupStatus } from '../server/auto-backup.js';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

test('engenharia usa margem unitária, separa kg e unidades e não classifica CMV desconhecido', () => {
  const products = [
    { code: 'a', qty: 10, revenue: 10000, netRevenue: 9000, cost: 2000, missingCost: 0, saleUnit: 'un' },
    { code: 'b', qty: 2, revenue: 2000, netRevenue: 2000, cost: 1800, missingCost: 0, saleUnit: 'un' },
    { code: 'c', qty: 20, revenue: 10000, netRevenue: 10000, cost: 0, missingCost: 1, saleUnit: 'un' },
    { code: 'd', qty: 0.5, revenue: 3000, netRevenue: 3000, cost: 1000, missingCost: 0, saleUnit: 'kg' },
  ];
  const rows = menuEngineering(products, 1000).rows;
  assert.equal(rows.find((x) => x.code === 'a').unitMargin, 610);
  assert.equal(rows.find((x) => x.code === 'c').category, 'Sem custo confiável');
  assert.equal(rows.find((x) => x.code === 'd').unitMargin, 3400);
});

test('backup automático mantém uma cópia atualizada por dia', () => {
  const dir = mkdtempSync(join(tmpdir(), 'pospdv-auto-test-'));
  try {
    const store = {
      read: () => ({ settings: { autoBackup: true, backupRetention: 7 } }),
      exportBackup: () => ({ format: 'POSPDV_BACKUP', checksum: 'test' }),
    };
    automaticBackup(store, dir, new Date('2026-12-10T15:00:00Z'));
    automaticBackup(store, dir, new Date('2026-12-10T18:00:00Z'));
    const files = readdirSync(join(dir, 'backups'));
    assert.equal(files.length, 1);
    assert.equal(backupStatus(dir, store.read().settings).retention, 7);
    assert.equal(JSON.parse(readFileSync(join(dir, 'backups', files[0]), 'utf8')).checksum, 'test');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('seleção de exportação não aceita campos desconhecidos', async () => {
  const { selectedSections } = await import('../server/reports.js');
  assert.deepEqual(selectedSections('menu,sales,menu'), ['menu', 'sales']);
  assert.throws(() => selectedSections('unknown'), /Selecione/);
});
