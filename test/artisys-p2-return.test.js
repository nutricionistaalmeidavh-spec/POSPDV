import test from 'node:test';
import assert from 'node:assert/strict';
import { initial, execute } from '../server/domain.js';

test('lote recebido em duas parcelas pode ser devolvido sem duplicar créditos', () => {
  const s = initial();
  const supplierId = '11111111-1111-4111-8111-111111111111';
  const id = '22222222-2222-4222-8222-222222222222';
  const receiptId = '33333333-3333-4333-8333-333333333333';
  const now = Date.parse('2026-12-10T15:00:00Z');
  execute(s, 'ingredient.save', { code: 'A', name: 'Arroz', unit: 'kg', min: 0, cost: 500 });
  execute(s, 'supplier.save', { id: supplierId, name: 'Fornecedor' });
  const p = execute(
    s,
    'purchase.save',
    {
      id,
      supplierId,
      due: '2027-01-01',
      competence: '2026-12-01',
      lines: [
        { code: 'A', qty: 2000, cost: 500, lot: 'L1', manufactured: '2026-12-01', expires: '2027-12-01' },
      ],
    },
    now,
  );
  execute(
    s,
    'purchase.receive',
    { id, receiptId, expectedUpdatedAt: p.updatedAt, lines: [{ code: 'A', qty: 1000 }] },
    now + 1,
  );
  execute(
    s,
    'purchase.receive',
    {
      id,
      receiptId: '44444444-4444-4444-8444-444444444444',
      expectedUpdatedAt: p.updatedAt,
      lines: [{ code: 'A', qty: 1000 }],
    },
    now + 2,
  );
  assert.equal(s.batches.length, 1);
  assert.equal(s.batches[0].qty, 2000);
  const data = {
    id,
    receiptId,
    returnId: '55555555-5555-4555-8555-555555555555',
    reason: 'Avaria',
    lines: [{ code: 'A', qty: 1000 }],
  };
  execute(s, 'purchase.return', data, now + 3);
  execute(s, 'purchase.return', data, now + 4);
  assert.equal(s.ingredients[0].qty, 1000);
  assert.equal(s.batches[0].qty, 1000);
  assert.equal(s.accounts[0].amount, 0);
  assert.equal(p.returns.length, 1);
});
