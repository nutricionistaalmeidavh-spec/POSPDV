// Visões enviadas às telas: apenas o conjunto operacional (pedidos abertos, turno atual e as últimas
// horas). O histórico completo fica no banco e é consultado por /api/orders (paginado) e /api/report.
import { shiftSummary } from './finance.js';
export const WINDOW_MS = 24 * 3600000;
const tail = (a, n) => (a.length > n ? a.slice(-n) : a);
export function recentOrders(s, now = Date.now()) {
  const shifts = new Set(s.shifts.filter((x) => x.closedAt == null).map((x) => x.id));
  return s.orders.filter(
    (o) =>
      o.status === 'open' ||
      shifts.has(o.shiftId) ||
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
  };
}
// Resumo dos turnos com pagamentos agregados por SQL (inclui pedidos já fora da memória).
export function shiftSummaries(s, shifts, totals = new Map()) {
  return shifts.map((sh) => ({
    id: sh.id,
    ...shiftSummary(s, sh, totals.get(sh.id) || { orders: 0, payments: {} }),
  }));
}
