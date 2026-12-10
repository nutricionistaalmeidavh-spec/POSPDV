import { randomUUID } from 'node:crypto';

export function allocateCommission(s, o, now) {
  if (o.commissionAllocated) return;
  o.commissionAllocated = true;
  const bps = s.settings.commissionBps || 0;
  if (!bps || !o.waiter) return;
  const base = o.total - (o.serviceFee || 0) - (o.passedFees || 0);
  const amount = Number((BigInt(base) * BigInt(bps) + 5000n) / 10000n);
  if (!amount) return;
  const date = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(now);
  const id = randomUUID();
  s.accounts.push({
    id,
    kind: 'payable',
    category: 'commission',
    name: ('Comissão • ' + o.waiter).slice(0, 120),
    amount,
    due: date,
    competence: date,
    createdAt: now,
    settlements: [],
    cancelled: false,
    orderId: o.id,
    commission: { waiterId: o.waiterId || null, waiter: o.waiter, bps, base, original: amount },
  });
  o.commissionAccountId = id;
  o.commissionAmount = amount;
}
export function reverseCommission(s, o, returnedRevenue) {
  const a = s.accounts.find((x) => x.id === o.commissionAccountId);
  if (!a || !a.commission) return 0;
  const previous = (o.returns || []).reduce((n, r) => n + r.revenue, 0);
  const amount = Math.min(
    a.commission.original,
    Number((BigInt(previous + returnedRevenue) * BigInt(a.commission.bps) + 5000n) / 10000n),
  );
  const settled = a.settlements.reduce((n, x) => n + x.amount, 0);
  const reduction = Math.min(Math.max(0, amount - (a.returnOffset || 0)), a.amount - settled);
  a.amount -= reduction;
  a.returnOffset = (a.returnOffset || 0) + reduction;
  return reduction;
}
export function countCash(rows) {
  const valid = [1, 5, 10, 25, 50, 100, 200, 500, 1000, 2000, 5000, 10000, 20000];
  if (
    !Array.isArray(rows) ||
    rows.length > valid.length ||
    new Set(rows.map((r) => r.value)).size !== rows.length ||
    rows.some((r) => !valid.includes(r.value) || !Number.isSafeInteger(r.qty) || r.qty < 0 || r.qty > 100000)
  )
    throw Error('Contagem de cédulas ou moedas inválida');
  const total = rows.reduce((n, r) => n + r.value * r.qty, 0);
  if (total > 100000000) throw Error('Contagem fora do limite');
  return total;
}
