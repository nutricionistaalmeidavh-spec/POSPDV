import { cardSchedule } from './card-forecast.js';
import { randomUUID } from 'node:crypto';
import { upgrade, operation, consumption, useStock } from './operations.js';
import { directCost } from '../src/profit-model.js';
import { finance, requireShift } from './finance.js';
import { allocateCommission } from './commissions.js';
import { allocateService } from './service.js';
import { returnSale } from './sales-returns.js';
import { checkout, itemBalances } from '../src/checkout-model.js';
import { promotionDiscounts, activePromotions } from '../src/promotions.js';
import { deviceOperation } from './devices.js';
import { userOperation } from './auth.js';
import { enqueueDrawer, enqueueTicket, enqueueReceipt, printOperation } from './peripherals/queue.js';
import { resolveWeightedLabel } from './peripherals/scale.js';
import { canonicalLabel, categoriesOf, phoneKey, stationsOf } from './canonical.js';
import {
  cancelProductStock,
  derivedStock,
  milli,
  moveProduct,
  productStock,
  releaseOwnStock,
  tracksOwn,
} from './product-stock.js';
export class RuleError extends Error {}
const ok = (v, m) => {
  if (!v) throw new RuleError(m);
};
const int = (v, min = 0, max = 100000000) => Number.isSafeInteger(v) && v >= min && v <= max;
const txt = (v, max = 120) => typeof v === 'string' && v.trim().length > 0 && v.length <= max;
const id = () => randomUUID();
const find = (a, k, v) => {
  // Identificadores são únicos e quase sempre se procura algo recente, que fica no fim da lista.
  const x = a.findLast((i) => i[k] === v);
  ok(x, 'Registro não encontrado');
  return x;
};
export const initial = () =>
  upgrade({ version: 1, products: [], tables: [], orders: [], tickets: [], nextOrder: 1, events: [] });
const open = (s, id) => {
  const o = find(s.orders, 'id', id);
  ok(o.status === 'open', 'Pedido não está aberto');
  return o;
};
const active = (s, table) => s.orders.find((o) => o.table === table && o.status === 'open');
// Comanda/cartão físico: identificador livre (até 20 caracteres), único entre os pedidos abertos.
export const cardOf = (v) => {
  if (v === undefined || v === null || v === '') return null;
  const c = String(v).trim().toUpperCase();
  ok(/^[0-9A-Z-]{1,20}$/.test(c), 'Número de comanda inválido');
  return c;
};
const openCard = (s, card) => s.orders.find((o) => o.card === card && o.status === 'open');
export const total = (o) => {
  o.subtotal = o.items.reduce((v, i) => v + i.total, 0);
  ok(int(o.subtotal), 'Valor fora do limite');
  const applied = [];
  const discounts = promotionDiscounts(o.items, o.promotionRules || [], applied);
  o.promotionApplied = applied;
  o.promotionDiscount = discounts.reduce((n, x) => n + x, 0);
  o.items.forEach((item, i) => {
    item.promotionDiscount = discounts[i];
  });
  const net = o.subtotal - o.promotionDiscount - o.discount;
  ok(net >= 0, 'Desconto superior ao subtotal após promoções');
  o.serviceFee = o.waiter && o.serviceEnabled ? Math.round((net * o.serviceBps) / 10000) : 0;
  o.total = net + (o.delivery?.fee || 0) + o.serviceFee;
  ok(int(o.total), 'Valor fora do limite');
};
function clearUndo(s, o) {
  if (!o.lastRemovedId) return;
  s.undoItems = s.undoItems.filter((v) => v.orderId !== o.id);
  o.lastRemovedId = null;
}
function dispatch(s, o, now) {
  clearUndo(s, o);
  const totals = new Map();
  const lines = [];
  for (const item of o.items.filter((i) => !i.sent)) {
    const codes = [{ code: item.code, qty: item.qty }];
    for (const c of item.components || []) {
      if (c.code) codes.push({ code: c.code, qty: c.qty * item.qty });
    }
    item.stock = [];
    for (const c of codes) {
      const p = s.products.find((x) => x.code === c.code);
      if (!p || !tracksOwn(s, p)) continue;
      const qty = milli(c.qty);
      totals.set(p, (totals.get(p) || 0) + qty);
      item.stock.push({ code: p.code, qty });
      lines.push({ p, qty, itemId: item.id });
    }
  }
  for (const [p, qty] of totals) ok(milli(p.stockQty) >= qty, 'Quantidade insuficiente: ' + p.name);
  useStock(s, o, now);
  for (const { p, qty, itemId } of lines)
    moveProduct(s, p, 'sale', -qty, 'Comanda #' + o.number, now, { orderId: o.id, itemId });
  const groups = new Map();
  for (const i of o.items.filter((i) => !i.sent)) {
    const lines = i.components.length
      ? i.components.map((c) => ({
          itemId: i.id,
          name: c.name,
          qty: c.qty * i.qty,
          station: c.station,
          options: i.options,
          notes: i.notes,
        }))
      : [{ itemId: i.id, name: i.name, qty: i.qty, station: i.station, options: i.options, notes: i.notes }];
    for (const l of lines) {
      if (l.station === 'Nenhum') continue;
      const a = groups.get(l.station) || [];
      a.push(l);
      groups.set(l.station, a);
    }
    i.sent = true;
  }
  for (const [station, items] of groups) {
    const ticket = {
      id: id(),
      orderId: o.id,
      number: o.number,
      station,
      items,
      status: 'received',
      createdAt: now,
      statusAt: now,
      priority: false,
    };
    s.tickets.push(ticket);
    enqueueTicket(s, ticket, now);
  }
}
// Sangria e suprimento mexem no dinheiro: a gaveta abre junto, se a abertura automática estiver ligada.
function cashDrawer(s, action, out, now) {
  if (action === 'cash.move')
    enqueueDrawer(s, now, out.kind === 'withdrawal' ? 'Sangria' : 'Suprimento', { cashMoveId: out.id });
  return out;
}
export function board(s, now = Date.now(), limit = 360000) {
  const orders = new Map(
    s.orders.filter((o) => o.status === 'open' || o.status === 'paid').map((o) => [o.id, o]),
  );
  const tables = new Map(s.tables.map((t) => [t.id, t.name]));
  return s.tickets
    .filter((t) => !['delivered', 'cancelled'].includes(t.status))
    .map((t) => {
      const o = orders.get(t.orderId) || s.orders.find((x) => x.id === t.orderId);
      return {
        ...t,
        local: o?.table
          ? tables.get(o.table) || 'Mesa'
          : o?.card
            ? 'Comanda ' + o.card
            : o?.channel || 'Balcão',
        column: t.status === 'preparing' && now - t.statusAt >= limit ? 'overdue' : t.status,
        elapsed: Math.max(0, Math.floor((now - t.statusAt) / 1000)),
      };
    })
    .sort((a, b) => Number(b.priority) - Number(a.priority) || a.createdAt - b.createdAt);
}
function mergeOrders(s, a, b) {
  ok(!a.payments.length && !b.payments.length, 'Comanda com pagamento parcial');
  ok(int(a.subtotal + b.subtotal), 'Valor fora do limite');
  ok(
    !a.waiter || !b.waiter || (a.waiter === b.waiter && a.waiterId === b.waiterId),
    'Transfira o responsável para o mesmo garçom antes de unir mesas',
  );
  if (!b.waiter && a.waiter) {
    b.waiter = a.waiter;
    b.waiterId = a.waiterId;
    b.serviceBps = a.serviceBps;
    b.serviceEnabled = a.serviceEnabled;
    b.serviceMode = a.serviceMode;
  } else if (a.waiter && b.waiter) {
    ok(
      a.serviceBps === b.serviceBps &&
        a.serviceEnabled === b.serviceEnabled &&
        (a.serviceMode || 'individual') === (b.serviceMode || 'individual'),
      'Iguale as opções de taxa de serviço antes de unir mesas',
    );
  }
  if (a.items.length && b.items.length)
    ok(
      JSON.stringify(a.promotionRules || []) === JSON.stringify(b.promotionRules || []),
      'Comandas com tabelas promocionais diferentes',
    );
  if (!b.items.length) b.promotionRules = a.promotionRules || [];
  clearUndo(s, a);
  clearUndo(s, b);
  b.items.push(...a.items);
  b.discount += a.discount;
  total(b);
  for (const t of s.tickets.filter((t) => t.orderId === a.id)) {
    t.orderId = b.id;
    t.number = b.number;
  }
  a.status = 'merged';
  a.mergedInto = b.id;
  return b;
}
export function execute(s, action, p = {}, now = Date.now()) {
  upgrade(s);
  let out;
  const target = p.id ? s.orders.findLast((o) => o.id === p.id) : null;
  const paying = target?.status === 'open' && target.payments.length;
  if (
    paying &&
    action.startsWith('order.') &&
    !['order.pay', 'order.requestClose', 'order.send'].includes(action)
  )
    throw new RuleError('Finalize o pagamento parcial antes de alterar a comanda');
  switch (action) {
    case 'product.save': {
      ok(txt(p.name), 'Informe o nome do produto (até 120 caracteres)');
      ok(int(p.price, 0, 10000000), 'Informe um preço válido entre R$ 0 e R$ 100.000');
      ok(p.code == null || typeof p.code === 'string', 'Código inválido');
      const code = p.code?.trim() || id();
      ok(txt(code, 50) && !code.includes('::'), 'Código inválido (até 50 caracteres, sem ::)');
      const previous = s.products.find((x) => x.code === code);
      ok(!p.create || !previous, 'Código já cadastrado. Use Editar.');
      // 'none' = sem quantidade própria (ficha técnica, combo ou item que não precisa de controle).
      const untracked = p.stockMode === 'none' || (p.components ?? previous?.components ?? []).length > 0;
      ok(
        untracked || (p.stockQty !== null && (!p.create || p.stockQty !== undefined)),
        'Informe a quantidade disponível',
      );
      const stockQty = untracked
        ? null
        : p.stockQty === undefined
          ? (previous?.stockQty ?? null)
          : p.stockQty;
      ok(
        stockQty === null ||
          (Number.isFinite(stockQty) &&
            stockQty >= 0 &&
            stockQty <= 100000 &&
            Math.abs(stockQty * 1000 - Math.round(stockQty * 1000)) < 1e-7),
        'Quantidade inválida (de 0 a 100.000, até três casas decimais)',
      );
      ok(p.station == null || typeof p.station === 'string', 'Estação de preparo inválida');
      const station = canonicalLabel(stationsOf(s), p.station?.trim() || previous?.station || 'Chapa');
      ok(txt(station, 40), 'Setor inválido');
      ok(p.category == null || typeof p.category === 'string', 'Categoria inválida');
      const category = canonicalLabel(categoriesOf(s), p.category ?? previous?.category ?? '');
      ok(category.length <= 40, 'Categoria inválida (até 40 caracteres)');
      const cost = p.cost === undefined ? (previous?.cost ?? null) : p.cost;
      ok(cost === null || int(cost, 0, 10000000), 'Informe um preço de custo válido entre R$ 0 e R$ 100.000');
      const groups = p.groups ?? previous?.groups ?? [],
        components = p.components ?? previous?.components ?? [];
      const saleUnit = p.saleUnit || previous?.saleUnit || 'un';
      ok(['un', 'kg'].includes(saleUnit), 'Unidade de venda inválida');
      ok(
        Array.isArray(groups) && groups.length <= 20 && Array.isArray(components) && components.length <= 30,
        'Grupos ou combo inválidos',
      );
      const keys = new Set();
      for (const g of groups) {
        ok(
          txt(g.name) &&
            int(g.min, 0, 20) &&
            int(g.max, g.min, 20) &&
            Array.isArray(g.options) &&
            g.options.length >= g.max &&
            g.options.length <= 50,
          'Adicionais: informe o nome e configure mínimo/máximo dentro do número de opções',
        );
        for (const a of g.options) {
          ok(
            txt(a.id, 50) && txt(a.name) && int(a.price, 0, 10000000) && !keys.has(a.id),
            'Adicional: informe um nome e preço válido, sem repetir opções',
          );
          keys.add(a.id);
          // Quem não vê custos (caixa) não envia o campo; o valor cadastrado é mantido.
          if (a.cost === undefined) {
            const old = previous?.groups.flatMap((x) => x.options).find((x) => x.id === a.id);
            if (old?.cost != null) a.cost = old.cost;
          }
          if (a.cost === null) delete a.cost;
          ok(a.cost === undefined || int(a.cost, 0, 10000000), 'Adicional: informe um custo válido');
        }
      }
      const seen = new Set();
      for (const c of components) {
        ok(c.code !== code && int(c.qty, 1, 100) && !seen.has(c.code), 'Componente inválido');
        const child = find(s.products, 'code', c.code);
        ok(child.active && !child.components.length, 'Componente deve ser produto simples ativo');
        seen.add(c.code);
      }
      if (saleUnit === 'un' && stockQty !== null) {
        ok(Number.isInteger(stockQty), 'Quantidade de unidades deve ser inteira');
      }
      if (components.length) ok(saleUnit === 'un', 'Combo não pode ser vendido por peso');
      if (components.length)
        ok(
          !s.products.some((x) => x.code !== code && x.components.some((c) => c.code === code)),
          'Produto usado em outro combo',
        );
      const shelfLifeDays = p.shelfLifeDays ?? previous?.shelfLifeDays ?? 0;
      ok(int(shelfLifeDays, 0, 999), 'Validade de etiqueta inválida');
      const image = p.image === undefined ? previous?.image || '' : p.image;
      ok(
        image === '' ||
          image === previous?.image ||
          (typeof image === 'string' &&
            image.length <= 400000 &&
            /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(image)),
        'Foto do produto inválida (PNG, JPEG ou WebP até ~300 KB)',
      );
      const variantOf = p.variantOf === undefined ? previous?.variantOf || null : p.variantOf || null;
      const variantName = p.variantName === undefined ? previous?.variantName || '' : p.variantName;
      ok(typeof variantName === 'string' && variantName.length <= 80, 'Nome da variante inválido');
      if (variantOf) {
        const parent = s.products.find((x) => x.code === variantOf);
        ok(
          parent &&
            parent.code !== code &&
            !parent.variantOf &&
            !s.products.some((x) => x.variantOf === code) &&
            txt(variantName, 80),
          'Produto base inválido',
        );
        ok(
          !s.products.some(
            (x) =>
              x.code !== code &&
              x.variantOf === variantOf &&
              x.variantName.toLowerCase() === variantName.trim().toLowerCase(),
          ),
          'Variante já cadastrada',
        );
      }
      const v = {
        variantOf,
        variantName: variantOf ? variantName.trim() : '',
        shelfLifeDays,
        image,
        code,
        stockQty: previous?.stockQty ?? null,
        name: p.name.trim(),
        price: p.price,
        ...(cost === null ? {} : { cost }),
        station,
        category,
        groups,
        components,
        saleUnit,
        active: p.active === undefined ? (previous?.active ?? true) : p.active !== false,
      };
      const i = s.products.findIndex((x) => x.code === v.code);
      if (i < 0) s.products.push(v);
      else s.products[i] = v;
      out = s.products.find((x) => x.code === code);
      if (stockQty === null || derivedStock(s, out))
        releaseOwnStock(s, out, 'Deixou de usar quantidade própria', now);
      else {
        const delta = milli(stockQty) - milli(out.stockQty || 0);
        const first = out.stockQty == null;
        if (first) out.stockQty = 0;
        if (delta)
          moveProduct(s, out, first ? 'opening' : 'adjust', delta, first ? 'Saldo inicial' : 'Cadastro', now);
      }
      break;
    }
    case 'product.stock': {
      out = productStock(s, p, now);
      break;
    }
    case 'table.save': {
      ok(txt(p.id, 50) && txt(p.name) && int(p.x, 0, 10000) && int(p.y, 0, 10000), 'Mesa inválida');
      const t = s.tables.find((x) => x.id === p.id);
      const v = {
        id: p.id,
        name: p.name,
        x: p.x,
        y: p.y,
        area: txt(p.area) ? p.area : 'Salão',
        reserved: t?.reserved || false,
      };
      if (t) Object.assign(t, v);
      else s.tables.push(v);
      out = t || v;
      break;
    }
    case 'table.reserve': {
      const t = find(s.tables, 'id', p.id);
      ok(!active(s, t.id), 'Mesa ocupada');
      ok(typeof p.reserved === 'boolean', 'Reserva inválida');
      t.reserved = p.reserved;
      out = t;
      break;
    }
    case 'order.open': {
      if (p.table) {
        const t = find(s.tables, 'id', p.table);
        ok(!active(s, t.id), 'Mesa ocupada');
        t.reserved = false;
      }
      const card = cardOf(p.card);
      if (card) ok(!openCard(s, card), 'Comanda ' + card + ' já está aberta');
      const channel = p.table ? 'Mesa' : card && !p.channel ? 'Comanda' : p.channel || 'Balcão';
      ok(
        ['Mesa', 'Comanda', 'Balcão', 'Delivery', 'Retirada'].includes(channel) &&
          (channel !== 'Mesa' || p.table) &&
          (channel !== 'Comanda' || card),
        'Canal inválido',
      );
      out = {
        id: id(),
        number: s.nextOrder++,
        table: p.table || null,
        card,
        channel,
        status: 'open',
        items: [],
        subtotal: 0,
        discount: 0,
        total: 0,
        payments: [],
        customer: typeof p.customer === 'string' ? p.customer.trim().slice(0, 120) : '',
        createdAt: now,
      };
      s.orders.push(out);
      break;
    }
    case 'order.add': {
      if (p.label) {
        try {
          const v = resolveWeightedLabel(s.products, p.label, s.settings.labelMode || 'weight');
          p = { ...p, ...v };
        } catch (e) {
          throw new RuleError(e.message);
        }
      }
      const o = open(s, p.id),
        product = find(s.products, 'code', p.code);
      const weighted = product.saleUnit === 'kg';
      ok(
        product.active &&
          (weighted
            ? Number.isFinite(p.qty) &&
              p.qty >= 0.001 &&
              p.qty <= 1000 &&
              Math.abs(p.qty * 1000 - Math.round(p.qty * 1000)) < 1e-7
            : int(p.qty, 1, 1000)),
        'Produto ou quantidade inválida',
      );
      const options = p.options || [];
      ok(Array.isArray(options) && new Set(options).size === options.length, 'Adicionais inválidos');
      const selected = [];
      for (const g of product.groups) {
        const a = g.options.filter((x) => options.includes(x.id));
        ok(a.length >= g.min && a.length <= g.max, 'Seleção inválida: ' + g.name);
        selected.push(...a);
      }
      ok(selected.length === options.length, 'Adicional desconhecido');
      const price = product.price + selected.reduce((v, x) => v + x.price, 0);
      const lineTotal = Math.round(price * p.qty);
      ok(int(lineTotal), 'Valor inválido');
      const direct = directCost(product, selected, s);
      const components = product.components.map((c) => {
        const x = find(s.products, 'code', c.code);
        ok(x.active && !x.components.length, 'Componente indisponível');
        return { code: x.code, name: x.name, station: x.station, qty: c.qty };
      });
      clearUndo(s, o);
      o.promotionRules ??= JSON.parse(JSON.stringify(activePromotions(s.settings.promotions || [], now)));
      o.closeRequested = false;
      o.items.push({
        id: id(),
        code: product.code,
        name: product.name,
        qty: p.qty,
        price,
        basePrice: product.price,
        total: lineTotal,
        saleUnit: product.saleUnit || 'un',
        recipeKnown:
          (product.components.length
            ? product.components.every((c) => s.recipes.some((r) => r.code === c.code))
            : s.recipes.some((r) => r.code === product.code)) &&
          selected.every((a) => s.recipes.some((r) => r.code === product.code + '::' + a.id)),
        consumption: consumption(s, product, p.qty, selected),
        directCost: Math.round(direct.cost * p.qty),
        costReady: direct.known,
        station: product.station,
        options: selected.map((x) => x.name),
        notes: typeof p.notes === 'string' ? p.notes.slice(0, 500) : '',
        ...(p.label ? { barcode: p.label } : {}),
        components,
        sent: false,
      });
      total(o);
      out = o;
      break;
    }
    case 'order.remove': {
      const o = open(s, p.id);
      const i = find(o.items, 'id', p.itemId);
      ok(!i.sent, 'Item já enviado à cozinha');
      ok(o.subtotal - i.total >= o.discount, 'Remova o desconto primeiro');
      clearUndo(s, o);
      s.undoItems.push({
        id: i.id,
        orderId: o.id,
        index: o.items.findIndex((x) => x.id === i.id),
        item: JSON.parse(JSON.stringify(i)),
      });
      o.lastRemovedId = i.id;
      o.closeRequested = false;
      o.items = o.items.filter((x) => x.id !== i.id);
      total(o);
      out = o;
      break;
    }
    case 'order.undoRemove': {
      const o = open(s, p.id);
      const removed = s.undoItems.find((v) => v.orderId === o.id && v.id === p.itemId);
      ok(removed && o.lastRemovedId === p.itemId, 'Remoção não pode mais ser desfeita');
      ok(!removed.item.sent && !o.items.some((v) => v.id === p.itemId), 'Item indisponível');
      ok(
        s.products.some((v) => v.code === removed.item.code && v.active),
        'Produto inativo',
      );
      o.items.splice(removed.index, 0, JSON.parse(JSON.stringify(removed.item)));
      clearUndo(s, o);
      o.closeRequested = false;
      total(o);
      out = o;
      break;
    }
    case 'order.transferItem': {
      const a = open(s, p.id),
        b = open(s, p.to);
      const item = find(a.items, 'id', p.itemId);
      ok(
        a !== b && ['Mesa', 'Comanda'].includes(a.channel) && ['Mesa', 'Comanda'].includes(b.channel),
        'Destino inválido',
      );
      ok(
        !a.payments.length && !b.payments.length && !a.discount && !b.discount,
        'Retire os descontos e finalize pagamentos antes de transferir',
      );
      ok(!b.items.some((x) => x.id === item.id), 'Item já transferido');
      const rules = a.promotionRules || [];
      ok(
        !b.items.length || JSON.stringify(rules) === JSON.stringify(b.promotionRules || []),
        'Promoções incompatíveis',
      );
      const affected = item.sent
        ? s.tickets.filter((t) => t.orderId === a.id && t.items.some((x) => x.itemId === item.id))
        : [];
      if (item.sent) {
        ok(
          item.station === 'Nenhum' ||
            affected.length ||
            (item.components.length && item.components.every((x) => x.station === 'Nenhum')),
          'Item de cozinha legado sem rastreio; transfira a comanda inteira',
        );
        ok(
          !affected.some((t) => s.printJobs.some((j) => j.ticketId === t.id && j.status === 'sending')),
          'Aguarde a impressão',
        );
      }
      const nextA = { ...a, items: a.items.filter((x) => x.id !== item.id).map((x) => ({ ...x })) };
      const nextB = {
        ...b,
        promotionRules: b.items.length ? b.promotionRules : rules,
        items: [...b.items, item].map((x) => ({ ...x })),
      };
      total(nextA);
      total(nextB);
      clearUndo(s, a);
      clearUndo(s, b);
      Object.assign(a, nextA, { lastRemovedId: null, closeRequested: false });
      Object.assign(b, nextB, { lastRemovedId: null, closeRequested: false });
      for (const t of affected) {
        const moved = t.items.filter((x) => x.itemId === item.id);
        const remaining = t.items.filter((x) => x.itemId !== item.id);
        const target = {
          ...t,
          id: id(),
          orderId: b.id,
          number: b.number,
          items: moved,
          transferredFrom: t.id,
        };
        if (remaining.length) t.items = remaining;
        else {
          t.status = 'cancelled';
          t.statusAt = now;
        }
        s.tickets.push(target);
        for (const j of s.printJobs.filter((j) => j.ticketId === t.id && j.status === 'pending')) {
          j.status = 'resolved';
          j.resolution = 'Transferência de item';
        }
        if (!['delivered', 'cancelled'].includes(target.status)) {
          if (remaining.length && !['delivered', 'cancelled'].includes(t.status))
            enqueueTicket(s, { ...t, id: id(), items: remaining }, now);
          enqueueTicket(s, target, now);
        }
      }
      out = b;
      break;
    }
    case 'order.customer': {
      const o = open(s, p.id);
      if (p.customerId) {
        ok(!o.delivery, 'Altere o cliente do delivery na tela de entregas');
        const customer = find(s.customers, 'id', p.customerId);
        o.customer = customer.name;
        o.customerId = customer.id;
      } else {
        ok(typeof p.customer === 'string' && p.customer.length <= 120, 'Cliente inválido');
        const name = p.customer.trim();
        let customerId = null;
        if (p.phone != null && p.phone !== '') {
          ok(!o.delivery && txt(name), 'Informe o nome do cliente');
          ok(typeof p.phone === 'string' && /^[+0-9 ().-]{8,40}$/.test(p.phone), 'Telefone inválido');
          const phone = phoneKey(p.phone);
          ok(phone, 'Telefone inválido');
          const previous = s.customers.find((v) => phoneKey(v.phone) === phone);
          ok(!previous || previous.name === name, 'Telefone já cadastrado; selecione o cliente existente');
          const customer = previous || { id: id(), name, phone, address: '' };
          if (!previous) s.customers.push(customer);
          customerId = customer.id;
        }
        o.customer = name;
        o.customerId = customerId;
      }
      out = o;
      break;
    }
    case 'order.card': {
      const o = open(s, p.id);
      const card = cardOf(p.card);
      if (card) {
        const other = openCard(s, card);
        ok(!other || other.id === o.id, 'Comanda ' + card + ' já está aberta');
      }
      ok(card || o.channel !== 'Comanda', 'Pedido de comanda exige o número do cartão');
      o.card = card;
      out = o;
      break;
    }
    case 'order.waiter': {
      const o = open(s, p.id);
      ok(
        ['Mesa', 'Comanda'].includes(o.channel) || (o.channel === 'Balcão' && o.card),
        'Vincule apenas mesas ou comandas',
      );
      const d = p.waiterId == null ? null : find(s.devices, 'id', p.waiterId);
      ok(!d || (d.active && d.role === 'waiter'), 'Garçom indisponível');
      const previous = o.waiter || null;
      o.waiter = d?.name || null;
      o.waiterId = d?.id || null;
      if (!previous || !d) {
        o.serviceBps = d ? (s.settings.serviceBps ?? 0) : 0;
        o.serviceEnabled = o.serviceBps > 0;
        o.serviceMode = s.settings.serviceMode || 'individual';
      }
      total(o);
      out = o;
      break;
    }
    case 'order.service': {
      const o = open(s, p.id);
      ok(o.waiter && typeof p.enabled === 'boolean', 'Vincule um garçom e informe a opção');
      ok(!p.enabled || o.serviceBps > 0, 'Configure a taxa de serviço');
      o.serviceEnabled = p.enabled;
      total(o);
      out = o;
      break;
    }
    case 'order.discount': {
      const o = open(s, p.id);
      ok(int(p.amount, 0, o.subtotal - (o.promotionDiscount || 0)), 'Desconto inválido');
      ok(p.amount === 0 || txt(p.reason, 500), 'Informe o motivo do desconto');
      o.discount = p.amount;
      o.discountReason = p.amount ? p.reason.trim() : null;
      total(o);
      out = o;
      break;
    }
    case 'order.send': {
      const o = open(s, p.id);
      ok(o.items.length, 'Pedido vazio');
      dispatch(s, o, now);
      out = o;
      break;
    }
    case 'order.pay': {
      const existing = find(s.orders, 'id', p.id);
      const request = p.requestId;
      const signature = JSON.stringify({
        payments: p.payments,
        itemIds: p.itemIds || null,
        partial: p.partial === true,
        ...(p.checkout ? { checkout: p.checkout } : {}),
      });
      if (request != null) {
        ok(
          typeof request === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(request),
          'Identificador inválido',
        );
        const prior = existing.paymentRequests?.find((x) => x.id === request);
        if (prior) {
          ok(prior.signature === signature, 'Reenvio divergente');
          s.events.push({ action: 'order.pay.replay', at: now, entity: existing.id });
          return existing;
        }
      }
      const o = open(s, p.id);
      ok(o.items.length, 'Pedido vazio');
      if (p.partial === true || o.payments.length || p.itemIds) {
        ok(
          !p.checkout && ['Mesa', 'Comanda'].includes(o.channel),
          'Use pagamento por saldo para comandas parcialmente pagas',
        );
        ok(
          Array.isArray(p.payments) &&
            p.payments.length &&
            p.payments.length <= 20 &&
            p.payments.every(
              (x) => x && ['cash', 'pix', 'credit', 'debit', 'other'].includes(x.method) && int(x.amount),
            ),
          'Pagamento inválido',
        );
        const paid = o.payments.reduce((n, x) => n + x.amount, 0);
        const incoming = p.payments.reduce((n, x) => n + x.amount, 0);
        const balance = o.total - paid;
        ok(
          incoming > 0 && incoming <= balance && (incoming === balance || (p.partial === true && request)),
          'Valor não corresponde ao saldo',
        );
        const previousItems = o.paidItemIds || [];
        if (p.itemIds) {
          ok(
            request &&
              Array.isArray(p.itemIds) &&
              p.itemIds.length &&
              new Set(p.itemIds).size === p.itemIds.length &&
              (!paid || o.paymentMode === 'items'),
            'Rateio por itens inválido',
          );
          const items = itemBalances(o);
          ok(
            p.itemIds.every((id) => !previousItems.includes(id) && items.some((i) => i.id === id)),
            'Item já pago ou inexistente',
          );
          ok(
            items.filter((i) => p.itemIds.includes(i.id)).reduce((n, i) => n + i.amount, 0) === incoming,
            'Valor dos itens mudou',
          );
        } else ok(o.paymentMode !== 'items' || incoming === balance, 'Selecione os itens ou quite o saldo');
        const shift = requireShift(s);
        ok(!o.shiftId || o.shiftId === shift.id, 'Pagamento parcial de outro turno');
        dispatch(s, o, now);
        o.shiftId = shift.id;
        o.payments.push(...p.payments.map(({ method, amount }) => ({ method, amount })));
        if (request) o.paymentRequests = [...(o.paymentRequests || []), { id: request, signature, at: now }];
        if (p.itemIds) {
          o.paymentMode = 'items';
          o.paidItemIds = [...previousItems, ...p.itemIds];
        } else if (incoming < balance) o.paymentMode = 'value';
        if (incoming === balance) {
          o.status = 'paid';
          o.paidAt = now;
          allocateService(s, o, now);
          allocateCommission(s, o, now);
          enqueueReceipt(s, o, now);
        }
        out = o;
        break;
      }
      const advanced = p.checkout;
      let result;
      try {
        result = checkout(o, s.settings.paymentFees || {}, advanced || { rows: p.payments });
      } catch (e) {
        throw new RuleError(e.message);
      }
      if (advanced) {
        ok(
          advanced.expectedTotal === result.total &&
            advanced.expectedFeeTotal === result.feeTotal &&
            advanced.expectedBase === o.total,
          'Valores alterados; confira novamente o pagamento',
        );
      } else {
        ok(!result.deferred && p.payments.length <= 20, 'Use o pagamento avançado para venda fiado');
      }
      const shift = requireShift(s);
      let customer,
        due,
        serviceDeferred = 0;
      if (result.deferred) {
        customer = find(s.customers, 'id', advanced.customerId || o.customerId);
        ok(!o.delivery || o.customerId === customer.id, 'Cliente deve corresponder ao delivery');
        due = advanced.creditDue;
        const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(now);
        ok(
          typeof due === 'string' &&
            /^\d{4}-\d{2}-\d{2}$/.test(due) &&
            !isNaN(Date.parse(due)) &&
            new Date(due + 'T00:00:00Z').toISOString().slice(0, 10) === due &&
            due >= day,
          'Informe um vencimento válido para o fiado',
        );
        // O que foi pago na hora cobre a taxa primeiro; só o restante dela vai para o fiado.
        serviceDeferred = Math.max(0, (o.serviceFee || 0) - (o.total - result.deferred));
      }
      dispatch(s, o, now);
      o.shiftId = shift.id;
      o.total = result.total;
      o.payments = result.payments.map(({ method, amount }) => ({ method, amount }));
      o.itemPayments = result.itemPayments;
      o.paymentFees = result.fees;
      if (result.cardPlan) {
        o.cardPlan = result.cardPlan;
        o.cardSchedule = cardSchedule(
          result.cardPlan,
          new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(now),
        );
      }
      o.feeTotal = result.feeTotal;
      o.passedFees = result.passedFees;
      o.deferredAmount = result.deferred;
      if (serviceDeferred) o.serviceDeferred = serviceDeferred;
      o.status = 'paid';
      o.paidAt = now;
      if (request) o.paymentRequests = [...(o.paymentRequests || []), { id: request, signature, at: now }];
      if (result.deferred) {
        o.customer = customer.name;
        o.customerId = customer.id;
        const account = {
          id: id(),
          kind: 'receivable',
          category: 'sale_credit',
          name: 'Fiado • Comanda #' + o.number + ' • ' + customer.name.slice(0, 70),
          amount: result.deferred,
          due,
          competence: new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(now),
          createdAt: now,
          settlements: [],
          cancelled: false,
          orderId: o.id,
          customerId: customer.id,
          // A regra fica gravada na venda: mudar a opção depois não altera repasses antigos.
          ...(serviceDeferred
            ? { serviceDeferred, serviceAdvance: s.settings.serviceCreditPayout === 'sale' }
            : {}),
        };
        s.accounts.push(account);
        o.creditAccountId = account.id;
      }
      allocateService(s, o, now);
      allocateCommission(s, o, now);
      enqueueReceipt(s, o, now);
      out = o;
      break;
    }
    case 'order.return': {
      out = returnSale(s, p, now, finance);
      break;
    }
    case 'order.cancel': {
      const o = open(s, p.id);
      ok(txt(p.reason, 500), 'Informe o motivo');
      clearUndo(s, o);
      const stock = cancelProductStock(s, o, now);
      if (stock.returned.length || stock.lost.length) o.cancelStock = stock;
      o.status = 'cancelled';
      o.cancelledAt = now;
      o.reason = p.reason;
      for (const j of s.printJobs.filter((j) => j.orderId === o.id && j.status === 'pending')) {
        j.status = 'resolved';
        j.resolution = 'Pedido cancelado antes do envio';
      }
      if (o.delivery) o.delivery.status = 'cancelled';
      for (const t of s.tickets.filter(
        (x) => x.orderId === o.id && !['delivered', 'cancelled'].includes(x.status),
      )) {
        t.status = 'cancelled';
        t.statusAt = now;
      }
      out = o;
      break;
    }
    case 'table.transfer': {
      const o = active(s, p.from);
      ok(o && p.from !== p.to && !active(s, p.to), 'Transferência inválida');
      const t = find(s.tables, 'id', p.to);
      ok(!t.reserved, 'Mesa reservada');
      o.table = t.id;
      out = o;
      break;
    }
    case 'table.merge': {
      const a = active(s, p.from),
        b = active(s, p.to);
      ok(a && b && a !== b, 'União inválida');
      out = mergeOrders(s, a, b);
      break;
    }
    // Cupons da balança pagos juntos (família, mesa): o segundo entra na conta aberta no caixa.
    case 'order.join': {
      const a = open(s, p.from),
        b = open(s, p.to);
      ok(a !== b && a.scaleKey && !a.table && !a.delivery, 'União inválida');
      out = mergeOrders(s, a, b);
      break;
    }
    // Prato na balança: abre a comanda já com o peso. A chave evita lançar duas vezes se a rede cair no meio.
    case 'scale.order': {
      ok(typeof p.key === 'string' && /^[0-9a-f-]{36}$/.test(p.key), 'Pesagem inválida');
      out = s.orders.findLast((o) => o.scaleKey === p.key);
      if (out) break;
      const product = find(s.products, 'code', p.code);
      ok(product.saleUnit === 'kg', 'Escolha um produto vendido por quilo');
      const o = execute(s, 'order.open', { channel: 'Balcão' }, now);
      out = execute(s, 'order.add', { id: o.id, code: product.code, qty: p.qty }, now);
      out.scaleKey = p.key;
      break;
    }
    case 'kds.advance': {
      const t = find(s.tickets, 'id', p.id);
      const next = { received: 'preparing', preparing: 'ready', ready: 'delivered' };
      ok(t.status === p.expected && next[t.status], 'Estado do pedido mudou');
      if (t.status === 'preparing') t.prepMs = Math.max(0, now - t.statusAt);
      t.status = next[t.status];
      t.statusAt = now;
      out = t;
      break;
    }
    case 'kds.prioritize': {
      const t = find(s.tickets, 'id', p.id);
      ok(t.status === 'preparing' || t.status === 'received', 'Pedido não está em preparo/recebido');
      t.priority = true;
      out = t;
      break;
    }
    default:
      out =
        action.startsWith('printer.') || action.startsWith('print.')
          ? printOperation(s, action, p, now)
          : action.startsWith('user.')
            ? userOperation(s, action, p, now)
            : action.startsWith('cash.') || action.startsWith('finance.')
              ? cashDrawer(s, action, finance(s, action, p, now), now)
              : action.startsWith('device.') || action.startsWith('settings.')
                ? deviceOperation(s, action, p, now)
                : operation(s, action, p, now);
  }
  s.events.push({
    action,
    at: now,
    entity: out.id || out.code,
    ...(action === 'order.transferItem' ? { from: p.id, to: p.to, itemId: p.itemId } : {}),
    ...(action === 'order.waiter' ? { waiter: out.waiter, waiterId: out.waiterId } : {}),
    ...(action === 'order.service' ? { enabled: out.serviceEnabled, serviceFee: out.serviceFee } : {}),
  });
  return out;
}
