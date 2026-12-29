import { timingSafeEqual } from 'node:crypto';
import { execute, RuleError, total } from './domain.js';
import { hideItemCost, hideProductCost } from './auth.js';
export function parseTokens(raw = '') {
  if (!raw) return [];
  let v;
  try {
    v = JSON.parse(raw);
  } catch {
    throw Error('POSPDV_WAITERS deve ser JSON nome:token');
  }
  if (!v || Array.isArray(v) || typeof v !== 'object') throw Error('POSPDV_WAITERS inválido');
  const entries = Object.entries(v);
  if (
    entries.some(
      ([name, token]) => !name.trim() || name.length > 120 || typeof token !== 'string' || token.length < 32,
    ) ||
    new Set(entries.map((x) => x[1])).size !== entries.length
  )
    throw Error('Cada garçom precisa de token exclusivo com pelo menos 32 caracteres');
  return entries;
}
export function authenticate(entries, authorization) {
  const value =
    typeof authorization === 'string' && authorization.startsWith('Bearer ') ? authorization.slice(7) : '';
  const b = Buffer.from(value);
  let actor = null;
  for (const [name, token] of entries) {
    const t = Buffer.from(token);
    if (t.length === b.length && timingSafeEqual(t, b)) actor = name;
  }
  return actor;
}
export function waiterState(s) {
  return {
    tables: s.tables,
    products: s.products.filter((p) => p.active).map(hideProductCost),
    orders: s.orders
      .filter((o) => o.status === 'open' && (o.table || o.card))
      .map(({ payments, delivery, ...o }) => ({
        ...o,
        items: o.items.map(hideItemCost),
      })),
  };
}
export function waiterCommand(s, action, p, actor, now = Date.now(), waiterId = null) {
  if (!['order.open', 'order.add', 'order.remove', 'order.send', 'order.requestClose'].includes(action))
    throw new RuleError('Operação não autorizada para garçom');
  if (action === 'order.open') {
    // Garçom abre por mesa, por número de comanda (cartão) ou pelos dois.
    if (!p.table && !p.card) throw new RuleError('Informe a mesa ou o número da comanda');
    p = {
      ...(p.table ? { table: p.table } : {}),
      ...(p.card ? { card: p.card } : {}),
      ...(typeof p.customer === 'string' ? { customer: p.customer } : {}),
    };
  } else if (!s.orders.some((o) => o.id === p.id && o.status === 'open' && (o.table || o.card)))
    throw new RuleError('Comanda indisponível');
  const out = execute(s, action, p, now);
  if (action === 'order.open' || (action === 'order.add' && !out.waiter)) {
    out.waiter = actor;
    out.waiterId = waiterId;
    out.serviceBps = s.settings.serviceBps ?? 0;
    out.serviceEnabled = out.serviceBps > 0;
    out.serviceMode = s.settings.serviceMode || 'individual';
    total(out);
  }
  s.events.at(-1).actor = actor;
  if (action === 'order.add') {
    out.items.at(-1).actor = actor;
    out.items.at(-1).waiterId = waiterId;
  }
  return out;
}
