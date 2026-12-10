import { allocateCents, itemBalances } from './checkout-model.js';

const check = (value, message) => {
  if (!value) throw Error(message);
};
const milli = (qty) => Math.round(qty * 1000);
const fraction = (amount, qty, base) =>
  Number((BigInt(amount) * BigInt(qty) * 2n + BigInt(base)) / (BigInt(base) * 2n));

export function returnPreview(order, requested) {
  check(order.status === 'paid' && order.items.length, 'Venda não concluída');
  check(
    Array.isArray(requested) &&
      requested.length &&
      requested.length <= order.items.length &&
      new Set(requested.map((l) => l?.itemId)).size === requested.length,
    'Itens inválidos',
  );
  const service = order.serviceFee || 0;
  const passedFees = order.passedFees || 0;
  const base = order.total - service - passedFees;
  const net = itemBalances({ ...order, total: base }).map((l) => l.amount);
  const weights = net.some(Boolean) ? net : order.items.map((i) => i.total || 1);
  const services = allocateCents(weights, service);
  const fees = allocateCents(weights, passedFees);
  const lines = requested.map((r) => {
    const idx = order.items.findIndex((i) => i.id === r.itemId);
    const i = order.items[idx];
    check(
      i && Number.isFinite(r.qty) && r.qty > 0 && Math.abs(r.qty * 1000 - milli(r.qty)) < 1e-6,
      'Quantidade inválida',
    );
    if (i.saleUnit !== 'kg') check(Number.isInteger(r.qty), 'Produto unitário exige quantidade inteira');
    const previous = (order.returns || []).reduce(
      (n, v) => n + (v.lines.find((l) => l.itemId === i.id)?.qtyMilli || 0),
      0,
    );
    const qty = milli(r.qty),
      maximum = milli(i.qty);
    check(previous + qty <= maximum, 'Quantidade acima do saldo devolvível');
    const part = (v) => fraction(v, previous + qty, maximum) - fraction(v, previous, maximum);
    const revenue = part(net[idx]),
      serviceFee = part(services[idx]),
      passedFee = part(fees[idx]);
    return {
      itemId: i.id,
      code: i.code,
      name: i.name,
      qtyMilli: qty,
      qty: qty / 1000,
      revenue,
      serviceFee,
      passedFee,
      amount: revenue + serviceFee + passedFee,
      restock: r.restock === true,
    };
  });
  const sum = (k) => lines.reduce((n, l) => n + l[k], 0);
  return {
    lines,
    amount: sum('amount'),
    revenue: sum('revenue'),
    serviceFee: sum('serviceFee'),
    passedFee: sum('passedFee'),
  };
}
