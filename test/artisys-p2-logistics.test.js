import test from 'node:test';
import assert from 'node:assert/strict';
import { initial, execute } from '../server/domain.js';
import { availableAt, stockAt } from '../server/stock-logistics.js';
test('estoque segregado e reserva não permitem consumir saldo de outro local', () => {
  const s = initial();
  const loc = '11111111-1111-4111-8111-111111111111';
  const tr = '22222222-2222-4222-8222-222222222222';
  const res = '33333333-3333-4333-8333-333333333333';
  execute(s, 'ingredient.save', { code: 'A', name: 'Arroz', unit: 'kg', min: 0, cost: 100 });
  execute(s, 'stock.move', { code: 'A', qty: 5000, cost: 100, kind: 'purchase', reason: 'Entrada' });
  execute(s, 'location.save', { id: loc, name: 'Depósito' });
  execute(s, 'location.transfer', {
    id: tr,
    from: 'main',
    to: loc,
    code: 'A',
    qty: 3000,
    reason: 'Transferência',
  });
  execute(s, 'location.transfer', {
    id: tr,
    from: 'main',
    to: loc,
    code: 'A',
    qty: 3000,
    reason: 'Transferência',
  });
  assert.equal(stockAt(s, loc, 'A'), 3000);
  assert.equal(s.ingredients[0].qty, 5000);
  execute(s, 'reservation.create', { id: res, locationId: 'main', code: 'A', qty: 1000, reason: 'Pedido' });
  assert.equal(availableAt(s, 'main', 'A'), 1000);
  assert.throws(() => execute(s, 'stock.move', { code: 'A', qty: 2000, kind: 'out', reason: 'Saída' }));
  execute(s, 'reservation.release', { id: res, reason: 'Liberar' });
  execute(s, 'stock.move', { code: 'A', qty: 2000, kind: 'out', reason: 'Saída' });
  assert.equal(s.ingredients[0].qty, 3000);
  assert.equal(stockAt(s, loc, 'A'), 3000);
});
