// Saldo próprio de produto (mercadoria de revenda). Cada produto tem uma única fonte de estoque:
// combo baixa os componentes, produto com ficha técnica baixa ingredientes e os demais usam `stockQty`.
// Toda alteração de `stockQty` passa por `moveProduct`, portanto a soma das movimentações é o saldo.
import { randomUUID } from 'node:crypto';
import { RuleError } from './domain.js';
const check = (v, m) => {
  if (!v) throw new RuleError(m);
};
export const MAX_MILLI = 100000000;
export const milli = (qty) => Math.round(qty * 1000);

export const hasRecipe = (s, code) => s.recipes.some((r) => r.code === code && r.items.length > 0);
export const derivedStock = (s, p) => p.components.length > 0 || hasRecipe(s, p.code);
export const tracksOwn = (s, p) => p.stockQty != null && !derivedStock(s, p);

export function moveProduct(s, product, kind, delta, reason, now, extra = {}) {
  const balance = milli(product.stockQty || 0) + delta;
  check(balance >= 0, 'Quantidade insuficiente: ' + product.name);
  check(balance <= MAX_MILLI, 'Saldo de produto fora do limite: ' + product.name);
  product.stockQty = balance / 1000;
  const m = { id: randomUUID(), code: product.code, kind, delta, balance, reason, at: now, ...extra };
  s.productMovements.push(m);
  return m;
}

// Deixa de controlar quantidade própria, encerrando o histórico com saldo zero.
export function releaseOwnStock(s, product, reason, now) {
  if (product.stockQty == null) return;
  const left = milli(product.stockQty);
  if (left) moveProduct(s, product, 'release', -left, reason, now);
  product.stockQty = null;
}

// Entrada, perda ou contagem feita pelo operador. Não depende do saldo que a tela mostrava.
export function productStock(s, p, now) {
  const product = s.products.find((x) => x.code === p.code);
  check(product, 'Produto não encontrado');
  check(
    !derivedStock(s, product),
    'Este produto usa a ficha técnica ou os itens do combo. Movimente os ingredientes ou componentes.',
  );
  check(product.stockQty != null, 'Produto sem controle de quantidade. Ative o controle no cadastro.');
  check(['purchase', 'waste', 'adjust'].includes(p.kind), 'Movimentação inválida');
  check(
    Number.isFinite(p.qty) &&
      p.qty >= 0 &&
      p.qty <= 100000 &&
      Math.abs(p.qty * 1000 - milli(p.qty)) < 1e-6 &&
      (product.saleUnit === 'kg' || Number.isInteger(p.qty)) &&
      (p.kind === 'adjust' || p.qty > 0),
    'Quantidade inválida',
  );
  check(typeof p.reason === 'string' && p.reason.trim() && p.reason.length <= 500, 'Informe o motivo');
  const qty = milli(p.qty);
  const delta = p.kind === 'adjust' ? qty - milli(product.stockQty) : p.kind === 'purchase' ? qty : -qty;
  if (delta) moveProduct(s, product, p.kind, delta, p.reason.trim(), now);
  return product;
}

// Cancelamento de pedido enviado: o que a cozinha ainda não começou volta ao saldo; o que já foi
// iniciado fica registrado como perda. Deve rodar antes de os tickets serem cancelados.
export function cancelProductStock(s, o, now) {
  const result = { returned: [], lost: [] };
  for (const item of o.items) {
    if (!item.stock?.length && !item.directCost) continue;
    const started = s.tickets.some(
      (t) =>
        t.orderId === o.id &&
        !['received', 'cancelled'].includes(t.status) &&
        t.items.some((x) => x.itemId === item.id),
    );
    // Mercadoria que nem começou a ser preparada não foi gasta: sai do custo do cancelamento.
    if (item.sent && !started && item.directCost) {
      item.cost -= item.directCost;
      item.directCost = 0;
    }
    for (const l of item.stock || []) {
      const product = s.products.find((x) => x.code === l.code);
      if (!product || !tracksOwn(s, product)) continue;
      const extra = { orderId: o.id, itemId: item.id };
      moveProduct(s, product, 'cancel', l.qty, 'Cancelamento da comanda #' + o.number, now, extra);
      if (started)
        moveProduct(s, product, 'waste', -l.qty, 'Preparo iniciado • comanda #' + o.number, now, extra);
      result[started ? 'lost' : 'returned'].push({ code: l.code, name: product.name, qty: l.qty / 1000 });
    }
    item.stock = [];
  }
  return result;
}
