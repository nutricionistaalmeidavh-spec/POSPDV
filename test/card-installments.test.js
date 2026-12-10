import test from 'node:test';
import assert from 'node:assert/strict';
import { checkout } from '../src/checkout-model.js';
import { cardSchedule, cardForecast } from '../server/card-forecast.js';

test('Parcelamento congela taxa e distribui centavos sem duplicar valores', () => {
  const order = { total: 1001, items: [{ id: 'x', name: 'X', total: 1001 }] };
  const config = { creditPlans: [{ installments: 3, bps: 500, fixed: 10, passed: false }] };
  const req = { rows: [{ method: 'credit', amount: 1001 }], creditInstallments: 3, applyFees: true };
  const result = checkout(order, config, req);
  assert.equal(result.total, 1001);
  assert.equal(result.feeTotal, 60);
  assert.equal(result.cardPlan.net, 941);
  const schedule = cardSchedule(result.cardPlan, '2027-01-31');
  assert.deepEqual(
    schedule.map((p) => p.due),
    ['2027-02-28', '2027-03-31', '2027-04-30'],
  );
  assert.equal(
    schedule.reduce((n, p) => n + p.net, 0),
    941,
  );
  assert.equal(
    schedule.reduce((n, p) => n + p.gross, 0),
    1001,
  );
  assert.throws(() => checkout(order, config, { ...req, creditInstallments: 4 }));
  assert.ok(
    cardForecast([{ status: 'paid', number: 1, cardSchedule: schedule, returns: [{}] }]).every(
      (p) => p.needsReview,
    ),
  );
});
test('Taxa repassada ao cliente mantém líquido original', () => {
  const order = { total: 1000, items: [{ id: 'x', name: 'X', total: 1000 }] };
  const result = checkout(
    order,
    { creditPlans: [{ installments: 2, bps: 1000, fixed: 0, passed: true }] },
    {
      rows: [{ method: 'credit', amount: 1000 }],
      creditInstallments: 2,
      applyFees: true,
    },
  );
  assert.equal(result.total, 1100);
  assert.equal(result.cardPlan.net, 1000);
});
