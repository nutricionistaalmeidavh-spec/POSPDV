export const paymentLabels = {
  cash: 'Dinheiro',
  pix: 'Pix',
  credit: 'Cartão de crédito',
  debit: 'Cartão de débito',
  other: 'Outro',
  fiado: 'Fiado',
};
const validAmount = (v) => Number.isSafeInteger(v) && v >= 0 && v <= 100000000;
const sum = (a) => a.reduce((n, v) => n + v, 0);
const check = (v, message) => {
  if (!v) throw Error(message);
};
export function allocateCents(weights, value) {
  check(weights.length && weights.every(validAmount) && validAmount(value), 'Rateio inválido');
  const total = sum(weights);
  if (!total) {
    check(!value, 'Não é possível ratear sem valor base');
    return weights.map(() => 0);
  }
  const den = BigInt(total);
  const parts = weights.map((w) => Number((BigInt(w) * BigInt(value)) / den));
  const order = weights
    .map((w, i) => ({ i, rem: (BigInt(w) * BigInt(value)) % den }))
    .sort((a, b) => (a.rem === b.rem ? a.i - b.i : a.rem > b.rem ? -1 : 1));
  let left = value - sum(parts);
  for (const v of order) {
    if (!left) break;
    parts[v.i]++;
    left--;
  }
  return parts;
}
export function normalizeFees(input = {}) {
  check(input && typeof input === 'object' && !Array.isArray(input), 'Taxas inválidas');
  const result = {};
  for (const method of ['credit', 'debit']) {
    const row = input[method] || {};
    const { bps = 0, fixed = 0, passed = false } = row;
    check(
      validAmount(bps) && bps <= 10000 && validAmount(fixed) && typeof passed === 'boolean',
      'Taxa inválida',
    );
    result[method] = { bps, fixed, passed };
  }
  return result;
}
export function itemBalances(order) {
  const gross = order.items.map((i) => i.total - (i.promotionDiscount || 0));
  const discounts = allocateCents(gross, order.discount || 0);
  const net = gross.map((v, i) => v - discounts[i]);
  const extra = order.total - sum(net);
  const shares = allocateCents(sum(net) ? net : order.items.map((i) => i.total || 1), extra);
  return order.items.map((i, k) => ({ id: i.id, name: i.name, amount: net[k] + shares[k] }));
}
export function checkout(order, config, request) {
  check(order.items.length > 0 && validAmount(order.total), 'Comanda inválida');
  const items = itemBalances(order);
  let rows = request.rows;
  if (request.itemMethods) {
    check(
      Array.isArray(request.itemMethods) &&
        request.itemMethods.length === items.length &&
        new Set(request.itemMethods.map((v) => v.id)).size === items.length,
      'Selecione o pagamento de cada item',
    );
    rows = items.map((i) => {
      const x = request.itemMethods.find((v) => v.id === i.id);
      check(x, 'Item de pagamento desconhecido');
      return { method: x.method, amount: i.amount, itemId: i.id };
    });
  }
  check(
    Array.isArray(rows) &&
      rows.length > 0 &&
      rows.length <= 1000 &&
      rows.every((v) => v && Object.hasOwn(paymentLabels, v.method) && validAmount(v.amount)) &&
      sum(rows.map((v) => v.amount)) === order.total,
    'Pagamento deve corresponder ao total',
  );
  const grouped = new Map();
  for (const v of rows) grouped.set(v.method, (grouped.get(v.method) || 0) + v.amount);
  const rules = normalizeFees(config);
  const fees = [];
  const payments = [];
  let feeTotal = 0;
  let passedFees = 0;
  for (const [method, base] of grouped) {
    const rule = rules[method];
    const fee =
      request.applyFees === true && rule && base
        ? Number((BigInt(base) * BigInt(rule.bps) + 5000n) / 10000n) + rule.fixed
        : 0;
    check(validAmount(fee) && fee <= base, 'Taxa superior à parcela');
    const passed = fee && rule.passed ? fee : 0;
    if (fee)
      fees.push({ method, base, amount: fee, passed: !!rule.passed, bps: rule.bps, fixed: rule.fixed });
    feeTotal += fee;
    passedFees += passed;
    payments.push({ method, amount: base + passed, base });
  }
  const total = order.total + passedFees;
  check(validAmount(total) && validAmount(feeTotal), 'Total fora do limite');
  const itemPayments = [];
  if (request.itemMethods) {
    for (const p of payments) {
      const group = rows.filter((v) => v.method === p.method);
      const extras = allocateCents(
        group.map((v) => v.amount),
        p.amount - p.base,
      );
      group.forEach((v, i) =>
        itemPayments.push({ itemId: v.itemId, method: p.method, amount: v.amount + extras[i] }),
      );
    }
  } else {
    // Rateio determinístico, consumindo os saldos dos itens em ordem.
    const remaining = items.map((i) => i.amount);
    for (const p of payments) {
      let left = p.base;
      const portions = [];
      for (let i = 0; i < items.length && left; i++) {
        const amount = Math.min(left, remaining[i]);
        if (!amount) continue;
        remaining[i] -= amount;
        left -= amount;
        portions.push({ itemId: items[i].id, method: p.method, amount });
      }
      if (portions.length) {
        const extras = allocateCents(
          portions.map((v) => v.amount),
          p.amount - p.base,
        );
        portions.forEach((v, i) => itemPayments.push({ ...v, amount: v.amount + extras[i] }));
      }
    }
  }
  return { total, payments, itemPayments, fees, feeTotal, passedFees, deferred: grouped.get('fiado') || 0 };
}
