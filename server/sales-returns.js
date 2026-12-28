import { unpaidService } from '../src/customer-account.js';
import { randomUUID } from 'node:crypto';
import { RuleError } from './domain.js';
import { reverseCommission } from './commissions.js';
import { returnPreview } from '../src/returns-model.js';
import { MAX_MILLI, milli, moveProduct, tracksOwn } from './product-stock.js';

const check = (v, m) => {
  if (!v) throw new RuleError(m);
};
const uuid = (v) => typeof v === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(v);
const sum = (rows, fn) => rows.reduce((n, r) => n + fn(r), 0);
const balance = (a) => a.amount - sum(a.settlements, (x) => x.amount);
const day = (now) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(now);
const proportion = (amount, part, total) =>
  total ? Number((BigInt(amount) * BigInt(part) * 2n + BigInt(total)) / (BigInt(total) * 2n)) : 0;

export function returnSale(s, p, now, finance) {
  check(
    uuid(p.returnId) &&
      typeof p.reason === 'string' &&
      p.reason.trim() &&
      p.reason.length <= 500 &&
      ['cash', 'pix', 'credit', 'debit', 'other'].includes(p.method) &&
      typeof p.settleNow === 'boolean',
    'Dados de estorno inválidos',
  );
  const o = s.orders.find((x) => x.id === p.id);
  check(o?.status === 'paid', 'Venda não encontrada');
  const signature = JSON.stringify({
    orderId: p.id,
    lines: p.lines,
    reason: p.reason,
    method: p.method,
    settleNow: p.settleNow,
  });
  const previous = s.saleReturns.find((x) => x.id === p.returnId);
  if (previous) {
    check(previous.signature === signature, 'Reenvio de devolução divergente');
    return o;
  }
  let preview;
  try {
    preview = returnPreview(o, p.lines);
  } catch (e) {
    throw new RuleError(e.message);
  }
  check(p.expectedAmount === preview.amount, 'Valor alterado; confira a devolução');
  const credit = o.creditAccountId && s.accounts.find((a) => a.id === o.creditAccountId && !a.cancelled);
  // Taxa de serviço ainda não paga pelo cliente é abatida do fiado, não devolvida em dinheiro.
  const serviceOffset = credit ? Math.min(unpaidService(credit), preview.serviceFee) : 0;
  const creditOffset = Math.min(preview.revenue + serviceOffset, credit ? balance(credit) : 0);
  const refund = preview.amount - creditOffset;
  const stock = [];
  for (const l of preview.lines.filter((x) => x.restock)) {
    const i = o.items.find((x) => x.id === l.itemId);
    const product = s.products.find((x) => x.code === i.code);
    check(
      product &&
        tracksOwn(s, product) &&
        !i.recipeKnown &&
        !(i.consumption || []).length &&
        !(i.components || []).length,
      'Somente mercadoria simples e revendável pode retornar ao estoque',
    );
    const current = stock.find((x) => x.product === product);
    if (current) current.qty += l.qtyMilli;
    else stock.push({ product, qty: l.qtyMilli });
  }
  for (const { product, qty } of stock)
    check(milli(product.stockQty) + qty <= MAX_MILLI, 'Saldo de produto fora do limite');
  const date = day(now);
  let refundAccountId = null;
  if (refund) {
    const account = {
      id: randomUUID(),
      kind: 'payable',
      category: 'sale_refund',
      name: ('Estorno • Comanda #' + o.number).slice(0, 120),
      amount: refund,
      due: date,
      competence: date,
      createdAt: now,
      settlements: [],
      cancelled: false,
      orderId: o.id,
      returnId: p.returnId,
    };
    s.accounts.push(account);
    refundAccountId = account.id;
    if (p.settleNow) finance(s, 'finance.settle', { id: account.id, method: p.method, amount: refund }, now);
  }
  if (creditOffset) {
    credit.amount -= creditOffset;
    credit.returnOffset = (credit.returnOffset || 0) + creditOffset;
    if (serviceOffset)
      credit.serviceDeferred -= Math.min(serviceOffset, Math.max(0, creditOffset - preview.revenue));
  }
  const priorService = sum(o.returns || [], (x) => x.serviceFee);
  const serviceAccounts = s.accounts.filter(
    (a) => a.category === 'service' && a.service?.orderId === o.id && !a.cancelled,
  );
  let serviceReduction = 0;
  let cumulative = 0;
  for (const a of serviceAccounts) {
    const original = a.amount + (a.returnOffset || 0);
    const before = cumulative;
    cumulative += original;
    const due =
      proportion(cumulative, priorService + preview.serviceFee, o.serviceFee || 0) -
      proportion(before, priorService + preview.serviceFee, o.serviceFee || 0);
    const already = a.returnOffset || 0;
    const reduce = Math.min(balance(a), Math.max(0, due - already));
    a.amount -= reduce;
    a.returnOffset = already + reduce;
    serviceReduction += reduce;
  }
  for (const { product, qty } of stock)
    moveProduct(s, product, 'return', qty, 'Devolução da comanda #' + o.number, now, {
      orderId: o.id,
      returnId: p.returnId,
    });
  const commissionReduction = reverseCommission(s, o, preview.revenue);
  const record = {
    commissionReduction,
    ...preview,
    id: p.returnId,
    orderId: o.id,
    orderNumber: o.number,
    channel: o.channel,
    method: p.method,
    at: now,
    creditOffset,
    refund,
    refundAccountId,
    serviceReduction,
    signature,
    reason: p.reason.trim(),
  };
  s.saleReturns.push(record);
  o.returns = [...(o.returns || []), record];
  return o;
}
