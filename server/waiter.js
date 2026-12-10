import { timingSafeEqual } from 'node:crypto';
import { execute, RuleError } from './domain.js';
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
    products: s.products.filter((p) => p.active),
    orders: s.orders
      .filter((o) => o.status === 'open' && o.table)
      .map(({ payments, delivery, ...o }) => ({
        ...o,
        items: o.items.map(({ cost, consumption, ...i }) => i),
      })),
  };
}
export function waiterCommand(s, action, p, actor, now = Date.now()) {
  if (!['order.open', 'order.add', 'order.remove', 'order.send', 'order.requestClose'].includes(action))
    throw new RuleError('Operação não autorizada para garçom');
  if (action === 'order.open') {
    if (!p.table) throw new RuleError('Selecione uma mesa');
    p = { table: p.table };
  } else if (!s.orders.some((o) => o.id === p.id && o.status === 'open' && o.table))
    throw new RuleError('Comanda de mesa indisponível');
  const out = execute(s, action, p, now);
  s.events.at(-1).actor = actor;
  if (action === 'order.add') out.items.at(-1).actor = actor;
  return out;
}
