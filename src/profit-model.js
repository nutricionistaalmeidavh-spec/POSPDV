// Lucro por venda. Fonte única para relatório, fiado, caixa e cadastro.
// Custo desconhecido nunca vira zero: o lucro fica `null` até o lojista informar.
import { unpaidService } from './customer-account.js';

const milli = (qty) => Math.round(qty * 1000);
const share = (amount, part, total) => (total ? Math.round((amount * part) / total) : 0);

const recipeFor = (recipes, code) => (recipes || []).some((r) => r.code === code && r.items.length > 0);
const informed = (cost) => Number.isSafeInteger(cost) && cost >= 0;

// Custo digitado no cadastro, por unidade de venda. A ficha técnica tem prioridade: o que ela cobre
// não entra aqui, para não contar duas vezes. `gaps` lista o que ainda está sem custo.
export function directCost(product, options, { products, recipes }) {
  const parts = product.components.length ? product.components : [{ code: product.code, qty: 1 }];
  let cost = 0;
  const gaps = [];
  for (const part of parts) {
    if (recipeFor(recipes, part.code)) continue;
    const unit = part.code === product.code ? product : products.find((p) => p.code === part.code);
    if (informed(unit?.cost)) cost += unit.cost * part.qty;
    else gaps.push(unit?.name || part.code);
  }
  for (const option of options) {
    if (recipeFor(recipes, product.code + '::' + option.id)) continue;
    if (informed(option.cost)) cost += option.cost;
    else gaps.push('Adicional ' + option.name);
  }
  return { cost, gaps, known: gaps.length === 0 };
}

export const costGaps = (product, catalog) =>
  directCost(
    product,
    product.groups.flatMap((g) => g.options),
    catalog,
  ).gaps;

// Mercadoria devolvida ao estoque recupera o custo; a que se perdeu continua custando.
export function returnLineCost(order, record, line) {
  const item = order?.items.find((i) => i.id === line.itemId);
  if (!item || !line.restock) return 0;
  let before = 0;
  for (const r of order.returns || []) {
    if (r.id === record.id) break;
    for (const l of r.lines) if (l.itemId === line.itemId && l.restock) before += l.qtyMilli;
  }
  const total = milli(item.qty);
  return share(item.cost || 0, before + line.qtyMilli, total) - share(item.cost || 0, before, total);
}
export const returnCost = (order, record) =>
  record.lines.reduce((n, l) => n + returnLineCost(order, record, l), 0);

export const costIsKnown = (order) => order.items.every((i) => i.costKnown === true);

// Receita sem taxa de serviço nem taxa repassada, menos taxas de cartão absorvidas e custo dos itens.
export function saleProfit(order, returns = order.returns || []) {
  const returned = returns.reduce((n, r) => n + r.revenue, 0);
  const revenue = order.total - (order.serviceFee || 0) - (order.passedFees || 0) - returned;
  const fees = (order.feeTotal || 0) - (order.passedFees || 0);
  const cost =
    order.items.reduce((n, i) => n + (i.cost || 0), 0) -
    returns.reduce((n, r) => n + returnCost(order, r), 0);
  const known = costIsKnown(order);
  return { revenue, returned, fees, cost, known, profit: known ? revenue - fees - cost : null };
}

// Lucro do fiado: acompanha a parte da venda que o cliente já pagou. A taxa de serviço é paga primeiro
// e não é lucro da loja, então sai do saldo antes do rateio.
export function creditProfit(order, account) {
  const sale = saleProfit(order);
  if (sale.profit === null) return { expected: null, received: null, pending: null };
  const balance = account.amount - account.settlements.reduce((n, x) => n + x.amount, 0);
  const open = Math.max(0, balance - unpaidService(account));
  const pending =
    Math.min(open, sale.revenue) > 0 ? share(sale.profit, Math.min(open, sale.revenue), sale.revenue) : 0;
  return { expected: sale.profit, received: sale.profit - pending, pending };
}

export function sumProfits(rows) {
  const out = { expected: 0, received: 0, pending: 0, unknown: 0 };
  for (const r of rows) {
    if (r.expected === null) out.unknown++;
    else for (const k of ['expected', 'received', 'pending']) out[k] += r[k];
  }
  return out;
}
