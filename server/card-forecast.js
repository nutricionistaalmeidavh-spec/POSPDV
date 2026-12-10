import { addMonths } from './recurrence.js';
import { allocateCents } from '../src/checkout-model.js';

// Previsão contratual, não conciliação bancária.
export function cardSchedule(plan, date) {
  const weights = Array(plan.installments).fill(1);
  const gross = allocateCents(weights, plan.gross);
  const net = allocateCents(weights, plan.net);
  return gross.map((amount, i) => ({
    number: i + 1,
    due: addMonths(date, i + 1),
    gross: amount,
    net: net[i],
  }));
}
export function cardForecast(orders) {
  const rows = [];
  for (const o of orders) {
    if (o.status !== 'paid' || !o.cardSchedule?.length) continue;
    for (const entry of o.cardSchedule)
      rows.push({
        order: o.number,
        ...entry,
        needsReview: !!o.returns?.length,
      });
  }
  return rows.sort((a, b) => a.due.localeCompare(b.due) || a.order - b.order || a.number - b.number);
}
