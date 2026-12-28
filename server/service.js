import { randomUUID } from 'node:crypto';
import { RuleError } from './domain.js';
import { heldService } from '../src/customer-account.js';

// Taxa em venda fiado: repassar quando o cliente paga ou já na venda (a loja adianta).
export const serviceCreditPayouts = ['received', 'sale'];
export const serviceModes = ['individual', 'proportional', 'collective'];
const check = (v, m) => {
  if (!v) throw new RuleError(m);
};
const sum = (a, fn) => a.reduce((n, x) => n + fn(x), 0);
const key = (id, name) => id || 'legacy:' + name;
const balance = (a) => a.amount - sum(a.settlements, (x) => x.amount);

export function allocateService(s, o, now) {
  if (!o.serviceFee) return;
  const owner = { id: key(o.waiterId, o.waiter), name: o.waiter };
  const weights = new Map();
  const add = (id, name, weight) => {
    const v = weights.get(id) || { id, name, weight: 0 };
    v.weight += weight;
    weights.set(id, v);
  };
  const mode = o.serviceMode || 'individual';
  if (mode === 'collective') {
    for (const d of s.devices.filter((x) => x.active && x.role === 'waiter')) add(d.id, d.name, 1);
    if (!weights.has(owner.id)) add(owner.id, owner.name, 1);
  } else if (mode === 'proportional') {
    for (const i of o.items) {
      const name = i.actor || owner.name;
      const id = i.waiterId || (name === owner.name ? owner.id : key(null, name));
      add(id, name, i.total - (i.promotionDiscount || 0));
    }
  } else add(owner.id, owner.name, 1);
  const recipients = [...weights.values()].filter((x) => x.weight > 0);
  const totalWeight = sum(recipients, (x) => x.weight);
  const date = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(now);
  let cumulative = 0;
  let allocated = 0;
  o.serviceAllocations = [];
  for (const x of recipients) {
    cumulative += x.weight;
    const divisor = BigInt(totalWeight);
    const next = Number((2n * BigInt(o.serviceFee) * BigInt(cumulative) + divisor) / (2n * divisor));
    const amount = next - allocated;
    allocated = next;
    if (!amount) continue;
    const service = { orderId: o.id, orderNumber: o.number, recipientId: x.id, recipient: x.name, mode };
    const account = {
      id: randomUUID(),
      kind: 'payable',
      category: 'service',
      name: 'Taxa de serviço • ' + x.name,
      amount,
      due: date,
      competence: date,
      createdAt: now,
      settlements: [],
      cancelled: false,
      service,
    };
    s.accounts.push(account);
    o.serviceAllocations.push({ recipientId: x.id, recipient: x.name, amount });
  }
}

export function serviceBalances(accounts) {
  const rows = new Map();
  const held = heldService(accounts);
  for (const a of accounts.filter((x) => x.category === 'service' && !x.cancelled && x.service)) {
    const { recipientId: id, recipient: name } = a.service;
    const row = rows.get(id) || { id, name, accrued: 0, paid: 0, pending: 0, held: 0 };
    row.accrued += a.amount;
    const retained = held.get(a.id) || 0;
    row.pending += balance(a) - retained;
    row.held += retained;
    row.paid += a.amount - balance(a);
    rows.set(id, row);
  }
  return [...rows.values()];
}

export function servicePayouts(accounts, from = -Infinity, to = Infinity) {
  const rows = new Map();
  for (const a of accounts.filter((x) => x.category === 'service' && x.service && !x.cancelled)) {
    for (const x of a.settlements.filter((v) => v.at >= from && v.at < to)) {
      const id = x.payoutId || x.id;
      const row = rows.get(id) || {
        id,
        recipient: a.service.recipient,
        recipientId: a.service.recipientId,
        method: x.method,
        at: x.at,
        reason: x.reason || '',
        actor: x.actor || '',
        amount: 0,
        orders: [],
      };
      row.amount += x.amount;
      row.orders.push({ number: a.service.orderNumber, amount: x.amount });
      rows.set(id, row);
    }
  }
  return [...rows.values()].sort((a, b) => b.at - a.at);
}

export function payoutService(s, p, now, shift, expected) {
  check(
    Number.isSafeInteger(p.amount) &&
      p.amount > 0 &&
      p.amount <= 100000000 &&
      ['cash', 'pix', 'other'].includes(p.method) &&
      typeof p.reason === 'string' &&
      p.reason.trim() &&
      p.reason.length <= 500,
    'Repasse inválido',
  );
  if (p.requestId !== undefined) {
    check(typeof p.requestId === 'string' && /^[a-f0-9-]{36}$/i.test(p.requestId), 'Identificador inválido');
    const previous = servicePayouts(s.accounts).find((x) => x.id === p.requestId);
    if (previous) {
      check(
        previous.recipientId === p.recipientId &&
          previous.amount === p.amount &&
          previous.method === p.method,
        'Repasse já registrado com outros dados',
      );
      return previous;
    }
  }
  const held = heldService(s.accounts);
  const available = (a) => balance(a) - (held.get(a.id) || 0);
  const accounts = s.accounts
    .filter((a) => a.category === 'service' && !a.cancelled && a.service?.recipientId === p.recipientId)
    .filter((a) => available(a) > 0)
    .sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id));
  check(
    sum(accounts, available) >= p.amount,
    'Repasse acima do saldo disponível; a taxa de vendas fiado é liberada quando o cliente paga',
  );
  if (p.method === 'cash')
    check(shift && expected >= p.amount, 'Caixa fechado ou saldo em dinheiro insuficiente');
  const id = p.requestId || randomUUID();
  let remaining = p.amount;
  for (const a of accounts) {
    const amount = Math.min(remaining, available(a));
    if (!amount) break;
    a.settlements.push({
      id: randomUUID(),
      payoutId: id,
      at: now,
      amount,
      method: p.method,
      shiftId: shift?.id || null,
      reason: p.reason.trim(),
      actor: p.actor || '',
    });
    remaining -= amount;
  }
  return servicePayouts(accounts).find((x) => x.id === id);
}
