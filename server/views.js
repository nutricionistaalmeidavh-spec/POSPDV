// Visões enviadas às telas: apenas o conjunto operacional (pedidos abertos, turno atual e as últimas
// horas). O histórico completo fica no banco e é consultado por /api/orders (paginado) e /api/report.
import { shiftSummary } from './finance.js';
export const WINDOW_MS = 24 * 3600000;
const tail = (a, n) => (a.length > n ? a.slice(-n) : a);
export function recentOrders(s, now = Date.now()) {
  const sh = s.shifts.find((x) => x.closedAt == null);
  return s.orders.filter(
    (o) =>
      o.status === 'open' ||
      (sh && o.shiftId === sh.id) ||
      (o.paidAt ?? o.cancelledAt ?? o.createdAt ?? 0) >= now - WINDOW_MS,
  );
}
export function adminView(s, now = Date.now()) {
  const orders = recentOrders(s, now);
  const ids = new Set(orders.map((o) => o.id));
  return {
    ...s,
    orders,
    tickets: s.tickets.filter((t) => !['delivered', 'cancelled'].includes(t.status) || ids.has(t.orderId)),
    movements: tail(s.movements, 2000),
    events: tail(s.events, 300),
    printJobs: s.printJobs.filter(
      (j, i) => ['pending', 'uncertain', 'printing'].includes(j.status) || i >= s.printJobs.length - 300,
    ),
    history: { orders: s.orders.length },
  };
}
// Resumo de todos os turnos em uma passada (antes: um filtro do histórico inteiro por turno).
export function shiftSummaries(s, shifts) {
  const byShift = new Map();
  for (const o of s.orders)
    if (o.status === 'paid' && o.shiftId) {
      const a = byShift.get(o.shiftId);
      if (a) a.push(o);
      else byShift.set(o.shiftId, [o]);
    }
  return shifts.map((sh) => ({ id: sh.id, ...shiftSummary({ ...s, orders: byShift.get(sh.id) || [] }, sh) }));
}
