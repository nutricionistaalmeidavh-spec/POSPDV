import test from 'node:test';
import assert from 'node:assert/strict';
import { previousPeriod, commercialBreakdown } from '../src/analytics-model.js';

test('compara períodos de mesma duração, inclusive virada do mês', () => {
  assert.deepEqual(previousPeriod('2026-12-01', '2026-12-10'), {
    from: '2026-11-21',
    to: '2026-11-30',
  });
});

test('agrega dias, horários e curva ABC sem inventar margem de produtos sem custo', () => {
  const result = commercialBreakdown({
    sales: [{ at: Date.parse('2026-12-10T15:00:00Z'), total: 1000 }],
    products: [{ code: 'A', name: 'A', revenue: 1000, qty: 2, cost: 300, missingCost: 0 }],
  });
  assert.equal(result.days[0].revenue, 1000);
  assert.equal(result.heat[4][12], 1000);
  assert.equal(result.products[0].abc, 'A');
  assert.equal(result.products[0].margin, 700);
});
