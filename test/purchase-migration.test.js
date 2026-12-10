import test from 'node:test';
import assert from 'node:assert/strict';
import { migrateLegacyPurchases } from '../server/purchase-migration.js';

test('Migração reconstrói recebimento comprovado sem alterar saldo ou conta', () => {
  const p = {
    id: 'p',
    status: 'received',
    total: 1200,
    accountId: 'a',
    receivedAt: 10,
    lines: [{ code: 'A', qty: 2000, cost: 600, total: 1200 }],
  };
  const s = {
    purchases: [p],
    accounts: [{ id: 'a', purchaseId: 'p', kind: 'payable', amount: 1200, settlements: [] }],
    movements: [{ purchaseId: 'p', code: 'A', kind: 'purchase', delta: 2000 }],
    batches: [],
    ingredients: [{ code: 'A', qty: 1000 }],
  };
  assert.deepEqual(migrateLegacyPurchases(s), ['purchases', 'accounts', 'movements']);
  assert.equal(p.receipts[0].accountId, 'a');
  assert.equal(s.accounts[0].amount, 1200);
  assert.equal(s.ingredients[0].qty, 1000);
  assert.deepEqual(migrateLegacyPurchases(s), []);
});
test('Migração não inventa origem quando faltam movimentos', () => {
  const p = {
    id: 'p',
    status: 'received',
    total: 100,
    accountId: 'a',
    receivedAt: 10,
    lines: [{ code: 'A', qty: 1000, total: 100 }],
  };
  const s = {
    purchases: [p],
    accounts: [{ id: 'a', purchaseId: 'p', kind: 'payable', amount: 100 }],
    movements: [],
    batches: [],
  };
  migrateLegacyPurchases(s);
  assert.equal(p.receipts, undefined);
  assert.ok(p.migrationWarning);
});
