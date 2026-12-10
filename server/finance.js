import { randomUUID } from 'node:crypto';
import { RuleError } from './domain.js';
import { payoutService, serviceBalances, servicePayouts } from './service.js';
const check = (v, m) => {
  if (!v) throw new RuleError(m);
};
const amount = (v, min = 1) => Number.isSafeInteger(v) && v >= min && v <= 100000000;
const text = (v, max = 120) => typeof v === 'string' && v.trim().length > 0 && v.length <= max;
const date = (v) =>
  typeof v === 'string' &&
  /^\d{4}-\d{2}-\d{2}$/.test(v) &&
  !isNaN(Date.parse(v)) &&
  new Date(v + 'T00:00:00Z').toISOString().slice(0, 10) === v;
const methods = ['cash', 'pix', 'credit', 'debit', 'other'];
export const currentShift = (s) => s.shifts.find((x) => x.closedAt == null);
export function requireShift(s) {
  const sh = currentShift(s);
  check(sh, 'Abra o caixa antes de registrar pagamento');
  return sh;
}
// `totals` (opcional) traz pagamentos/quantidade já agregados no banco; sem ele, usa os pedidos em memória.
export function shiftSummary(s, sh, totals = null) {
  const payments = Object.fromEntries(methods.map((m) => [m, 0]));
  let count = 0;
  if (totals) {
    for (const [m, v] of Object.entries(totals.payments)) payments[m] = (payments[m] || 0) + v;
    count = totals.orders;
  } else
    for (const o of s.orders)
      if (['open', 'paid'].includes(o.status) && o.shiftId === sh.id) {
        if (o.status === 'paid') count++;
        for (const p of o.payments) payments[p.method] += p.amount;
      }
  const moves = s.cashMoves.filter((m) => m.shiftId === sh.id);
  const settlements = s.accounts.flatMap((a) =>
    a.settlements.filter((x) => x.shiftId === sh.id).map((x) => ({ ...x, kind: a.kind })),
  );
  const supplies = moves.filter((m) => m.kind === 'supply').reduce((n, m) => n + m.amount, 0),
    withdrawals = moves.filter((m) => m.kind === 'withdrawal').reduce((n, m) => n + m.amount, 0);
  const cashSettled = settlements
    .filter((x) => x.method === 'cash')
    .reduce((n, x) => n + (x.kind === 'receivable' ? x.amount : -x.amount), 0);
  return {
    payments,
    supplies,
    withdrawals,
    cashSettled,
    orders: count,
    expected: sh.opening + payments.cash + supplies - withdrawals + cashSettled,
  };
}
export function finance(s, a, p, now) {
  switch (a) {
    case 'cash.open': {
      check(!currentShift(s), 'Já existe caixa aberto');
      check(amount(p.opening, 0), 'Saldo inicial inválido');
      const v = { id: randomUUID(), opening: p.opening, openedAt: now, closedAt: null };
      s.shifts.push(v);
      return v;
    }
    case 'cash.move': {
      const sh = requireShift(s);
      check(
        ['supply', 'withdrawal'].includes(p.kind) && amount(p.amount) && text(p.reason, 500),
        'Movimentação inválida',
      );
      if (p.kind === 'withdrawal')
        check(shiftSummary(s, sh).expected >= p.amount, 'Saldo em dinheiro insuficiente');
      const v = {
        id: randomUUID(),
        shiftId: sh.id,
        kind: p.kind,
        amount: p.amount,
        reason: p.reason,
        at: now,
      };
      s.cashMoves.push(v);
      return v;
    }
    case 'cash.close': {
      const sh = requireShift(s);
      check(!s.orders.some((o) => o.status === 'open' && o.shiftId === sh.id && o.payments.length),
        'Finalize as comandas com pagamentos parciais antes de fechar o turno');
      check(amount(p.counted, 0), 'Contagem inválida');
      const summary = shiftSummary(s, sh);
      Object.assign(sh, {
        closedAt: now,
        counted: p.counted,
        expected: summary.expected,
        difference: p.counted - summary.expected,
        summary,
      });
      return sh;
    }
    case 'finance.servicePayout': {
      const sh = currentShift(s);
      return payoutService(s, p, now, sh, sh ? shiftSummary(s, sh).expected : 0);
    }
    case 'finance.create': {
      check(
        ['payable', 'receivable'].includes(p.kind) &&
          text(p.name) &&
          amount(p.amount) &&
          date(p.due) &&
          date(p.competence),
        'Conta inválida',
      );
      const categories =
        p.kind === 'payable' ? ['operating', 'inventory', 'investment', 'other'] : ['other_income', 'other'];
      check(categories.includes(p.category), 'Categoria inválida');
      const v = {
        id: randomUUID(),
        kind: p.kind,
        category: p.category,
        name: p.name,
        amount: p.amount,
        due: p.due,
        competence: p.competence,
        createdAt: now,
        settlements: [],
        cancelled: false,
      };
      s.accounts.push(v);
      return v;
    }
    case 'finance.settle': {
      const v = s.accounts.find((x) => x.id === p.id);
      check(v && !v.cancelled && v.category !== 'service', 'Use o painel de repasses para gorjetas');
      const balance = v.amount - v.settlements.reduce((n, x) => n + x.amount, 0);
      check(
        amount(p.amount) && p.amount <= balance && methods.includes(p.method),
        'Liquidação inválida ou acima do saldo',
      );
      const sh = p.method === 'cash' ? requireShift(s) : currentShift(s);
      if (p.method === 'cash' && v.kind === 'payable')
        check(shiftSummary(s, sh).expected >= p.amount, 'Saldo em dinheiro insuficiente');
      v.settlements.push({
        id: randomUUID(),
        at: now,
        amount: p.amount,
        method: p.method,
        shiftId: sh?.id || null,
      });
      return v;
    }
    case 'finance.cancel': {
      const v = s.accounts.find((x) => x.id === p.id);
      check(
        v && v.category !== 'service' && !v.cancelled && !v.settlements.length && text(p.reason, 500),
        'Somente contas sem liquidação podem ser canceladas',
      );
      v.cancelled = true;
      v.reason = p.reason;
      return v;
    }
    default:
      throw new RuleError('Operação financeira desconhecida');
  }
}
const sum = (a, fn) => a.reduce((n, x) => n + fn(x), 0);
export function report(s, from, to, startDate, endDate, tz = 'America/Sao_Paulo') {
  check(
    Number.isFinite(from) &&
      Number.isFinite(to) &&
      from < to &&
      date(startDate) &&
      date(endDate) &&
      startDate <= endDate,
    'Período inválido',
  );
  const inTime = (v) => Number.isFinite(v) && v >= from && v < to;
  const paid = s.orders.filter((o) => o.status === 'paid' && inTime(o.paidAt));
  const serviceFees = sum(paid, (o) => o.serviceFee || 0),
    revenue = sum(paid, (o) => o.total - (o.serviceFee || 0)),
    gross = sum(paid, (o) => o.subtotal),
    discounts = sum(paid, (o) => o.discount),
    delivery = sum(paid, (o) => o.delivery?.fee || 0);
  const cmv = sum(paid, (o) => sum(o.items, (i) => i.cost || 0)),
    missingCost = sum(paid, (o) => o.items.filter((i) => i.costKnown !== true).length);
  const accounts = s.accounts.filter(
      (a) => !a.cancelled && a.competence >= startDate && a.competence <= endDate,
    ),
    expenses = sum(
      accounts.filter((a) => a.kind === 'payable' && ['operating', 'other'].includes(a.category)),
      (a) => a.amount,
    ),
    otherIncome = sum(
      accounts.filter((a) => a.kind === 'receivable'),
      (a) => a.amount,
    );
  const settlements = s.accounts
    .filter((a) => !a.cancelled)
    .flatMap((a) => a.settlements.filter((x) => inTime(x.at)).map((x) => ({ ...x, kind: a.kind })));
  const cashIn =
      revenue +
      serviceFees +
      sum(
        settlements.filter((x) => x.kind === 'receivable'),
        (x) => x.amount,
      ),
    cashOut = sum(
      settlements.filter((x) => x.kind === 'payable'),
      (x) => x.amount,
    );
  const map = new Map(),
    channels = {},
    hours = Array(24).fill(0),
    payments = Object.fromEntries(methods.map((m) => [m, 0])),
    waiters = new Map(),
    drivers = new Map();
  const hourFormat = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', hourCycle: 'h23', timeZone: tz });
  for (const o of paid) {
    const net = o.total - (o.serviceFee || 0);
    channels[o.channel] = (channels[o.channel] || 0) + net;
    hours[Number(hourFormat.format(new Date(o.paidAt)))] += net;
    if (o.waiter) {
      const w = waiters.get(o.waiter) || { name: o.waiter, items: 0, revenue: 0 };
      w.orders = (w.orders || 0) + 1;
      w.serviceFees = (w.serviceFees || 0) + (o.serviceFee || 0);
      waiters.set(o.waiter, w);
    }
    for (const p of o.payments) payments[p.method] += p.amount;
    let allocated = 0;
    for (const i of o.items) {
      const cumulative = allocated + i.total;
      const discount = o.subtotal
        ? Math.round((o.discount * cumulative) / o.subtotal) -
          Math.round((o.discount * allocated) / o.subtotal)
        : 0;
      allocated = cumulative;
      let x = map.get(i.code) || { code: i.code, name: i.name, qty: 0, revenue: 0, cost: 0, missingCost: 0 };
      x.qty += i.qty;
      x.netRevenue = (x.netRevenue || 0) + i.total - discount;
      x.saleUnit = i.saleUnit || s.products?.find((p) => p.code === i.code)?.saleUnit || 'un';
      x.revenue += i.total;
      x.cost += i.cost || 0;
      if (i.costKnown !== true) x.missingCost++;
      map.set(i.code, x);
      if (i.actor) {
        const w = waiters.get(i.actor) || { name: i.actor, items: 0, revenue: 0 };
        w.items += i.qty;
        w.revenue += i.total;
        waiters.set(i.actor, w);
      }
    }
  }
  for (const o of s.orders.filter(
    (o) => o.delivery?.status === 'delivered' && inTime(o.delivery.updatedAt) && o.delivery.driver,
  )) {
    const name = s.drivers.find((d) => d.id === o.delivery.driver)?.name || o.delivery.driver;
    const x = drivers.get(o.delivery.driver) || { name, deliveries: 0, revenue: 0, totalMs: 0, timed: 0 };
    x.deliveries++;
    x.revenue += o.total;
    if (Number.isFinite(o.createdAt) && o.delivery.updatedAt >= o.createdAt) {
      x.totalMs += o.delivery.updatedAt - o.createdAt;
      x.timed++;
    }
    drivers.set(o.delivery.driver, x);
  }
  const tickets = s.tickets.filter((t) => Number.isFinite(t.prepMs) && inTime(t.statusAt)),
    stations = new Map();
  for (const t of tickets) {
    const x = stations.get(t.station) || { station: t.station, count: 0, ms: 0 };
    x.count++;
    x.ms += t.prepMs;
    stations.set(t.station, x);
  }
  const waste = sum(
    s.movements.filter((m) => m.kind === 'waste' && inTime(m.at)),
    (m) => Math.round((-m.delta * (m.unitCost || 0)) / 1000),
  );
  const cancelledCost = sum(
    s.orders.filter((o) => o.status === 'cancelled' && inTime(o.cancelledAt)),
    (o) => sum(o.items, (i) => i.cost || 0),
  );
  return {
    from,
    to,
    startDate,
    endDate,
    revenue,
    serviceFees,
    servicePaid: sum(servicePayouts(s.accounts, from, to), (x) => x.amount),
    serviceBalances: serviceBalances(s.accounts),
    servicePayouts: servicePayouts(s.accounts, from, to),
    gross,
    discounts,
    delivery,
    cmv,
    missingCost,
    waste,
    cancelledCost,
    expenses,
    otherIncome,
    operatingResult: revenue + otherIncome - cmv - waste - cancelledCost - expenses,
    cashIn,
    cashOut,
    orders: paid.length,
    ticket: paid.length ? Math.round(revenue / paid.length) : 0,
    variableBps: s.settings?.variableBps ?? null,
    business: s.settings?.business || {},
    products: [...map.values()].sort((a, b) => b.revenue - a.revenue),
    channels,
    hours,
    payments,
    waiters: [...waiters.values()],
    drivers: [...drivers.values()].map((x) => ({
      ...x,
      averageMs: x.timed ? Math.round(x.totalMs / x.timed) : null,
    })),
    stations: [...stations.values()].map((x) => ({ ...x, averageMs: Math.round(x.ms / x.count) })),
    inventory: {
      low: (s.ingredients || [])
        .filter((i) => i.qty <= i.min)
        .map((i) => ({ code: i.code, name: i.name, qty: i.qty, min: i.min, unit: i.unit })),
      expired: (s.batches || []).filter((b) => b.qty > 0 && b.expires < endDate).length,
      expiring: (s.batches || []).filter(
        (b) =>
          b.qty > 0 && b.expires >= endDate && Date.parse(b.expires) - Date.parse(endDate) <= 7 * 86400000,
      ).length,
    },
    sales: paid.map((o) => ({
      number: o.number,
      at: o.paidAt,
      channel: o.channel,
      customer: o.customer,
      total: o.total - (o.serviceFee || 0),
      collected: o.total,
      serviceFee: o.serviceFee || 0,
      waiter: o.waiter || null,
      discount: o.discount,
      cost: sum(o.items, (i) => i.cost || 0),
    })),
    accounts: accounts.map((a) => ({ ...a, balance: a.amount - sum(a.settlements, (x) => x.amount) })),
    settlements,
  };
}
