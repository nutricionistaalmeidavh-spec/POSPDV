import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createStore } from '../server/store.js';

test('Compra em rascunho não movimenta estoque; recebimento atômico e idempotente gera conta', () => {
  const dir = mkdtempSync(join(tmpdir(), 'pospdv-purchase-'));
  const path = join(dir, 'db.sqlite');
  let s = createStore(path);
  const supplierId = '11111111-1111-4111-8111-111111111111';
  const id = '22222222-2222-4222-8222-222222222222';
  try {
    s.command('ingredient.save', { code: 'A', name: 'Arroz', unit: 'kg', min: 0, cost: 500 });
    s.command('supplier.save', { id: supplierId, name: 'Fornecedor A' });
    const purchase = s.command('purchase.save', {
      id,
      supplierId,
      due: '2027-01-31',
      competence: '2027-01-01',
      lines: [{ code: 'A', qty: 2000, cost: 600 }],
    });
    assert.equal(s.read().ingredients[0].qty, 0);
    assert.equal(s.read().accounts.length, 0);
    assert.throws(() => s.command('purchase.receive', { id, expectedUpdatedAt: 0 }));
    s.command('purchase.receive', { id, expectedUpdatedAt: purchase.updatedAt });
    s.command('purchase.receive', { id, expectedUpdatedAt: purchase.updatedAt });
    assert.equal(s.read().ingredients[0].qty, 2000);
    assert.equal(s.read().ingredients[0].cost, 600);
    assert.equal(s.read().accounts.length, 1);
    assert.equal(s.read().accounts[0].amount, 1200);
    assert.equal(s.read().accounts[0].purchaseId, id);
    assert.equal(s.read().accounts[0].settlements.length, 0);
    assert.equal(s.read().movements[0].purchaseId, id);
    s.close();
    s = createStore(path);
    assert.equal(s.read().purchases[0].status, 'received');
    assert.equal(s.read().accounts.length, 1);
    assert.throws(() => s.command('purchase.cancel', { id, reason: 'Teste' }));
  } finally {
    s.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
