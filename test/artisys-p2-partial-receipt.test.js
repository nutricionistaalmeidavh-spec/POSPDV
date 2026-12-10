import test from 'node:test';
import assert from 'node:assert/strict';
import { initial, execute } from '../server/domain.js';

test('recebimentos parciais registram somente o recebido e protegem saldo e duplicidade', () => {
  const s = initial();
  const supplierId = '11111111-1111-4111-8111-111111111111';
  const id = '22222222-2222-4222-8222-222222222222';
  execute(s, 'ingredient.save', { code: 'A', name: 'Arroz', unit: 'kg', min: 0, cost: 500 });
  execute(s, 'supplier.save', { id: supplierId, name: 'Fornecedor' });
  const p = execute(
    s,
    'purchase.save',
    {
      id,
      supplierId,
      due: '2027-01-31',
      competence: '2027-01-01',
      lines: [{ code: 'A', qty: 3000, cost: 600 }],
    },
    100,
  );
  const first = {
    id,
    expectedUpdatedAt: p.updatedAt,
    receiptId: '33333333-3333-4333-8333-333333333333',
    lines: [{ code: 'A', qty: 1000 }],
  };
  execute(s, 'purchase.receive', first, 200);
  execute(s, 'purchase.receive', first, 300);
  assert.equal(p.status, 'partial');
  assert.equal(s.ingredients[0].qty, 1000);
  assert.equal(s.accounts[0].amount, 600);
  const second = {
    id,
    expectedUpdatedAt: p.updatedAt,
    receiptId: '44444444-4444-4444-8444-444444444444',
    lines: [{ code: 'A', qty: 3000 }],
  };
  assert.throws(() => execute(s, 'purchase.receive', second, 400));
  assert.equal(s.ingredients[0].qty, 1000);
  execute(s, 'purchase.receive', { ...second, lines: [{ code: 'A', qty: 2000 }] }, 500);
  assert.equal(p.status, 'received');
  assert.equal(s.ingredients[0].qty, 3000);
  assert.equal(
    s.accounts.reduce((n, a) => n + a.amount, 0),
    1800,
  );
  assert.equal(s.accounts.length, 2);
});
