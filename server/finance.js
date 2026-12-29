import { cardForecast } from './card-forecast.js';
import { cashContext, openCashFor } from './cash-context.js';
import { countCash } from './commissions.js';
import { advancedFinance } from './finance-advanced.js';
import { addMonths } from './recurrence.js';
import { randomUUID } from 'node:crypto';
import { RuleError } from './domain.js';
import { allocateCredit, openCredits } from '../src/customer-account.js';
import { creditProfit, returnCost, returnLineCost, saleProfit, sumProfits } from '../src/profit-model.js';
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
export const currentShift = (s) => openCashFor(s, cashContext(s).terminal);
export function requireShift(s) {
  const sh = currentShift(s);
  check(sh, 'Abra o caixa antes de registrar pagamento');
  return sh;
}
// `totals` (opcional) traz pagamentos/quantidade já agregados no banco; sem ele, usa os pedidos em memória.
export function shiftSummary(s, sh, totals = null) {
  const payments = Object.fromEntries([...methods, 'fiado'].map((m) => [m, 0]));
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
      const v = {
        id: randomUUID(),
        opening: p.opening,
        openedAt: now,
        closedAt: null,
        blind: s.settings?.blindCashClose === true,
        terminalId: cashContext(s).terminal,
        operatorId: cashContext(s).operatorId,
      };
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
      check(
        !s.orders.some((o) => o.status === 'open' && o.shiftId === sh.id && o.payments.length),
        'Quite as comandas parcialmente pagas antes de fechar o turno',
      );
      check(amount(p.counted, 0), 'Contagem inválida');
      if (p.denominations != null) {
        let counted;
        try {
          counted = countCash(p.denominations);
        } catch (e) {
          throw new RuleError(e.message);
        }
        check(counted === p.counted, 'Contagem diverge do total');
      }
      check(
        p.reason == null || (typeof p.reason === 'string' && p.reason.length <= 500),
        'Observação inválida',
      );
      const summary = shiftSummary(s, sh);
      let reconciliation;
      if (sh.blind || p.counts !== undefined) {
        check(
          p.counts &&
            typeof p.counts === 'object' &&
            methods.every(
              (method) => Number.isSafeInteger(p.counts[method]) && Math.abs(p.counts[method]) <= 100000000,
            ) &&
            p.counts.cash === p.counted,
          'Informe a contagem de todas as formas de pagamento',
        );
        const expected = Object.fromEntries(methods.map((m) => [m, summary.payments[m] || 0]));
        expected.cash = summary.expected;
        for (const account of s.accounts) {
          for (const x of account.settlements) {
            if (x.shiftId !== sh.id || x.method === 'cash' || !methods.includes(x.method)) continue;
            expected[x.method] += (account.kind === 'receivable' ? 1 : -1) * x.amount;
          }
        }
        reconciliation = methods.map((method) => ({
          method,
          counted: p.counts[method],
          expected: expected[method],
          difference: p.counts[method] - expected[method],
        }));
      }
      Object.assign(sh, {
        ...(reconciliation ? { reconciliation } : {}),
        closedAt: now,
        counted: p.counted,
        denominations: p.denominations || null,
        closeReason: p.reason?.trim() || '',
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
      check(
        p.costCenter == null || (typeof p.costCenter === 'string' && p.costCenter.length <= 80),
        'Centro de custo inválido',
      );
      const v = {
        id: randomUUID(),
        kind: p.kind,
        costCenter: p.costCenter?.trim() || '',
        category: p.category,
        name: p.name,
        amount: p.amount,
        due: p.due,
        competence: p.competence,
        createdAt: now,
        settlements: [],
        cancelled: false,
      };
      const repeat = p.repeat ?? 1;
      check(Number.isInteger(repeat) && repeat >= 1 && repeat <= 60, 'Recorrência inválida (1 a 60 meses)');
      const schedule =
        p.schedule ??
        Array.from({ length: repeat }, (_, i) => ({
          amount: v.amount,
          due: addMonths(v.due, i),
          competence: addMonths(v.competence, i),
        }));
      check(
        Array.isArray(schedule) &&
          schedule.length === repeat &&
          schedule.every((m) => m && amount(m.amount) && date(m.due) && date(m.competence)) &&
          schedule.every((m, i) => i === 0 || m.due.slice(0, 7) > schedule[i - 1].due.slice(0, 7)),
        'Configure um valor e vencimento válido para cada mês, em ordem',
      );
      if (p.requestId != null)
        check(
          typeof p.requestId === 'string' && /^[a-f0-9-]{36}$/.test(p.requestId),
          'Identificador inválido',
        );
      check(repeat === 1 || p.requestId, 'Identificador obrigatório para recorrência');
      const previous = p.requestId ? s.accounts.filter((a) => a.recurrenceId === p.requestId) : [];
      if (previous.length) {
        check(
          previous.length === repeat &&
            previous.every(
              (a, i) =>
                a.kind === v.kind &&
                a.category === v.category &&
                (a.costCenter || '') === v.costCenter &&
                a.name === v.name &&
                a.amount === schedule[i].amount &&
                a.due === schedule[i].due &&
                a.competence === schedule[i].competence,
            ),
          'Reenvio divergente de conta',
        );
        return previous[0];
      }
      const entries = Array.from({ length: repeat }, (_, i) => ({
        ...v,
        id: i === 0 ? v.id : randomUUID(),
        settlements: [],
        amount: schedule[i].amount,
        due: schedule[i].due,
        competence: schedule[i].competence,
        ...(p.requestId ? { recurrenceId: p.requestId, recurrenceIndex: i } : {}),
      }));
      s.accounts.push(...entries);
      return entries[0];
    }
    case 'finance.editMonth': {
      const a = s.accounts.find((x) => x.id === p.id);
      check(
        a?.recurrenceId &&
          !a.cancelled &&
          !a.settlements.length &&
          !a.purchaseId &&
          !a.service &&
          !a.orderId &&
          a.category !== 'service' &&
          a.category !== 'sale_credit',
        'Somente mensalidades sem liquidação podem ser editadas',
      );
      check(amount(p.amount) && date(p.due) && date(p.competence), 'Dados do mês inválidos');
      check(p.due.slice(0, 7) === a.due.slice(0, 7), 'O vencimento deve permanecer no mês original');
      Object.assign(a, { amount: p.amount, due: p.due, competence: p.competence, updatedAt: now });
      return a;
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
    case 'finance.settleCustomer': {
      const customer = s.customers.find((c) => c.id === p.customerId);
      check(customer, 'Cliente não encontrado');
      check(typeof p.requestId === 'string' && /^[a-f0-9-]{36}$/.test(p.requestId), 'Identificador inválido');
      check(amount(p.amount) && methods.includes(p.method), 'Recebimento inválido');
      const open = () =>
        openCredits(s.accounts, customer.id).reduce(
          (n, a) => n + a.amount - a.settlements.reduce((t, x) => t + x.amount, 0),
          0,
        );
      const previous = s.accounts.flatMap((a) =>
        a.settlements
          .filter((x) => x.batchId === p.requestId)
          .map((x) => ({ ...x, customerId: a.customerId })),
      );
      if (previous.length) {
        check(
          previous.every((x) => x.customerId === customer.id && x.method === p.method) &&
            previous.reduce((n, x) => n + x.amount, 0) === p.amount,
          'Reenvio divergente de recebimento',
        );
        return { id: p.requestId, amount: p.amount, sales: previous.length, balance: open() };
      }
      const before = open();
      check(p.expectedBalance === before, 'Saldo do cliente mudou; confira novamente o recebimento');
      check(p.amount <= before, 'Recebimento acima do saldo do cliente');
      const sh = p.method === 'cash' ? requireShift(s) : currentShift(s);
      const { parts } = allocateCredit(s.accounts, customer.id, p.amount);
      for (const part of parts)
        part.account.settlements.push({
          id: randomUUID(),
          batchId: p.requestId,
          at: now,
          amount: part.amount,
          method: p.method,
          shiftId: sh?.id || null,
        });
      return { id: p.requestId, amount: p.amount, sales: parts.length, balance: before - p.amount };
    }
    case 'finance.cancel': {
      const v = s.accounts.find((x) => x.id === p.id);
      check(
        v &&
          !['service', 'sale_credit', 'sale_refund', 'inventory_return', 'commission'].includes(v.category) &&
          !v.purchaseId &&
          !v.cancelled &&
          !v.settlements.length &&
          text(p.reason, 500),
        'Somente contas sem liquidação podem ser canceladas',
      );
      v.cancelled = true;
      v.reason = p.reason;
      return v;
    }
    default:
      return advancedFinance(s, a, p, now, finance);
  }
}
const sum = (a, fn) => a.reduce((n, x) => n + fn(x), 0);
const waiterKey = (id, name) => id || 'nome:' + name;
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
  const saleReturns = (s.saleReturns || []).filter((r) => inTime(r.at));
  const campaigns = new Map();
  for (const o of paid) {
    for (const a of o.promotionApplied || []) {
      const row = campaigns.get(a.id) || { id: a.id, name: a.name, orders: 0, count: 0, discount: 0 };
      row.orders++;
      row.count += a.count;
      row.discount += a.discount;
      campaigns.set(a.id, row);
    }
  }
  const returnedRevenue = sum(saleReturns, (r) => r.revenue);
  const returnedService = sum(saleReturns, (r) => r.serviceFee);
  const serviceLoss = sum(saleReturns, (r) => r.serviceFee - r.serviceReduction);
  const serviceFees = sum(paid, (o) => o.serviceFee || 0),
    revenue = sum(paid, (o) => o.total - (o.serviceFee || 0) - (o.passedFees || 0)),
    feeTotal = sum(paid, (o) => o.feeTotal || 0),
    passedFees = sum(paid, (o) => o.passedFees || 0),
    absorbedFees = feeTotal - passedFees,
    deferred = sum(paid, (o) => o.deferredAmount || 0),
    serviceDeferred = sum(paid, (o) => o.serviceDeferred || 0),
    gross = sum(paid, (o) => o.subtotal),
    discounts = sum(paid, (o) => o.discount + (o.promotionDiscount || 0)),
    promotionDiscounts = sum(paid, (o) => o.promotionDiscount || 0),
    delivery = sum(paid, (o) => o.delivery?.fee || 0);
  // Devoluções entram no dia em que foram feitas e abatem produto, canal e ticket, como na receita.
  const orderOf = (r) => s.orders.find((o) => o.id === r.orderId) || s.orderById?.(r.orderId) || null;
  const returnRows = saleReturns.map((r) => {
    const origin = orderOf(r);
    return { ...r, returnedCost: origin ? returnCost(origin, r) : 0 };
  });
  const returnedCost = sum(returnRows, (r) => r.returnedCost);
  const sold = new Map(paid.map((o) => [o.id, saleProfit(o, [])]));
  const knownSales = [...sold.values()].filter((x) => x.known);
  const knownReturns = returnRows.filter((r) => orderOf(r) && saleProfit(orderOf(r), []).known);
  const profitRevenue = sum(knownSales, (x) => x.revenue) - sum(knownReturns, (r) => r.revenue);
  const salesProfit = sum(knownSales, (x) => x.profit) - sum(knownReturns, (r) => r.revenue - r.returnedCost);
  const creditAccounts = new Map(
    s.accounts.filter((a) => a.category === 'sale_credit' && !a.cancelled).map((a) => [a.id, a]),
  );
  const credits = new Map(
    paid
      .filter((o) => creditAccounts.has(o.creditAccountId))
      .map((o) => [o.id, creditProfit(o, creditAccounts.get(o.creditAccountId))]),
  );
  const cmv = sum(paid, (o) => sum(o.items, (i) => i.cost || 0)) - returnedCost,
    missingCost = sum(paid, (o) => o.items.filter((i) => i.costKnown !== true).length);
  const accounts = s.accounts.filter(
      (a) => !a.cancelled && a.competence >= startDate && a.competence <= endDate,
    ),
    expenses = sum(
      accounts.filter(
        (a) => a.kind === 'payable' && ['operating', 'other', 'commission'].includes(a.category),
      ),
      (a) => a.amount,
    ),
    otherIncome = sum(
      accounts.filter(
        (a) => a.kind === 'receivable' && a.category !== 'sale_credit' && a.category !== 'inventory_return',
      ),
      (a) => a.amount,
    );
  const settlements = s.accounts
    .filter((a) => !a.cancelled)
    .flatMap((a) => a.settlements.filter((x) => inTime(x.at)).map((x) => ({ ...x, kind: a.kind })));
  const cashIn =
      revenue +
      serviceFees -
      deferred -
      absorbedFees +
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
    payments = Object.fromEntries([...methods, 'fiado'].map((m) => [m, 0])),
    waiters = new Map(),
    drivers = new Map();
  const hourFormat = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', hourCycle: 'h23', timeZone: tz });
  for (const o of paid) {
    const net = o.total - (o.serviceFee || 0) - (o.passedFees || 0);
    channels[o.channel] = (channels[o.channel] || 0) + net;
    hours[Number(hourFormat.format(new Date(o.paidAt)))] += net;
    if (o.waiter) {
      const key = waiterKey(o.waiterId, o.waiter);
      const w = waiters.get(key) || { id: o.waiterId || null, name: o.waiter, items: 0, revenue: 0 };
      w.orders = (w.orders || 0) + 1;
      w.serviceFees = (w.serviceFees || 0) + (o.serviceFee || 0);
      waiters.set(key, w);
    }
    for (const p of o.payments) payments[p.method] += p.amount;
    let allocated = 0;
    for (const i of o.items) {
      const lineNet = i.total - (i.promotionDiscount || 0);
      const base = o.subtotal - (o.promotionDiscount || 0);
      const cumulative = allocated + lineNet;
      const discount = base
        ? Math.round((o.discount * cumulative) / base) - Math.round((o.discount * allocated) / base)
        : 0;
      allocated = cumulative;
      let x = map.get(i.code) || { code: i.code, name: i.name, qty: 0, revenue: 0, cost: 0, missingCost: 0 };
      x.qty += i.qty;
      x.netRevenue = (x.netRevenue || 0) + lineNet - discount;
      x.saleUnit = i.saleUnit || s.products?.find((p) => p.code === i.code)?.saleUnit || 'un';
      x.revenue += i.total;
      x.cost += i.cost || 0;
      if (i.costKnown !== true) x.missingCost++;
      map.set(i.code, x);
      if (i.actor) {
        const key = waiterKey(i.waiterId, i.actor);
        const w = waiters.get(key) || { id: i.waiterId || null, name: i.actor, items: 0, revenue: 0 };
        w.items += i.qty;
        w.revenue += i.total;
        waiters.set(key, w);
      }
    }
  }
  for (const r of saleReturns) {
    const origin = orderOf(r);
    const channel = r.channel || origin?.channel || 'Balcão';
    channels[channel] = (channels[channel] || 0) - r.revenue;
    for (const l of r.lines) {
      const item = origin?.items.find((i) => i.id === l.itemId);
      const x = map.get(l.code) || {
        code: l.code,
        name: l.name,
        qty: 0,
        revenue: 0,
        netRevenue: 0,
        cost: 0,
        missingCost: 0,
        saleUnit: item?.saleUnit || 'un',
      };
      const gross = item ? Math.round((item.total * l.qtyMilli) / Math.round(item.qty * 1000)) : l.revenue;
      x.qty = Math.round((x.qty - l.qty) * 1000) / 1000;
      x.revenue -= gross;
      x.netRevenue -= l.revenue;
      if (origin) x.cost -= returnLineCost(origin, r, l);
      x.returnedQty = Math.round(((x.returnedQty || 0) + l.qty) * 1000) / 1000;
      x.returnedRevenue = (x.returnedRevenue || 0) + l.revenue;
      map.set(l.code, x);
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
    revenue: revenue - returnedRevenue,
    grossRevenue: revenue,
    returnedRevenue,
    saleReturns: returnRows,
    returnedCost,
    salesProfit,
    profitRevenue,
    salesWithoutCost: paid.length - knownSales.length,
    creditProfit: sumProfits([...credits.values()]),
    returnedService,
    serviceLoss,
    feeTotal,
    passedFees,
    absorbedFees,
    deferred,
    serviceFees,
    serviceDeferred,
    servicePaid: sum(servicePayouts(s.accounts, from, to), (x) => x.amount),
    serviceBalances: serviceBalances(s.accounts),
    servicePayouts: servicePayouts(s.accounts, from, to),
    gross,
    discounts,
    promotionDiscounts,
    campaigns: [...campaigns.values()].sort((a, b) => b.discount - a.discount),
    delivery,
    cmv,
    missingCost,
    waste,
    cancelledCost,
    expenses,
    otherIncome,
    operatingResult:
      revenue -
      returnedRevenue +
      otherIncome -
      cmv -
      waste -
      cancelledCost -
      expenses -
      absorbedFees -
      serviceLoss,
    cashIn,
    cashOut,
    orders: paid.length,
    ticket: paid.length ? Math.round((revenue - returnedRevenue) / paid.length) : 0,
    variableBps: s.settings?.variableBps ?? null,
    business: s.settings?.business || {},
    products: [...map.values()].sort((a, b) => b.revenue - a.revenue),
    channels,
    hours,
    payments,
    cardForecast: cardForecast(paid),
    netByPayment: Object.fromEntries(
      Object.entries(payments).map(([method, gross]) => [
        method,
        gross -
          sum(paid, (o) =>
            sum(
              (o.paymentFees || []).filter((f) => f.method === method),
              (f) => f.amount,
            ),
          ),
      ]),
    ),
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
      total: o.total - (o.serviceFee || 0) - (o.passedFees || 0),
      fees: o.feeTotal || 0,
      passedFees: o.passedFees || 0,
      deferred: o.deferredAmount || 0,
      collected: o.total,
      serviceFee: o.serviceFee || 0,
      waiter: o.waiter || null,
      discount: o.discount + (o.promotionDiscount || 0),
      promotionDiscount: o.promotionDiscount || 0,
      cost: sum(o.items, (i) => i.cost || 0),
      ...(({ profit, revenue, cost, returned }) => ({
        profit,
        netRevenue: revenue,
        netCost: cost,
        returned,
        missingItems: o.items.filter((i) => i.costKnown !== true).map((i) => i.name),
      }))(saleProfit(o)),
      pendingProfit: credits.get(o.id)?.pending ?? null,
    })),
    accounts: accounts.map((a) => ({ ...a, balance: a.amount - sum(a.settlements, (x) => x.amount) })),
    settlements,
  };
}
