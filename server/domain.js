import { randomUUID } from 'node:crypto';
import { upgrade, operation, consumption, useStock } from './operations.js';
import { finance, requireShift } from './finance.js';
import { allocateService } from './service.js';
import { deviceOperation } from './devices.js';
import { userOperation } from './auth.js';
import { enqueueTicket, enqueueReceipt, printOperation } from './peripherals/queue.js';
import { resolveWeightedLabel } from './peripherals/scale.js';
export class RuleError extends Error {}
const ok = (v, m) => {
  if (!v) throw new RuleError(m);
};
const int = (v, min = 0, max = 100000000) => Number.isSafeInteger(v) && v >= min && v <= max;
const txt = (v, max = 120) => typeof v === 'string' && v.trim().length > 0 && v.length <= max;
const id = () => randomUUID();
const find = (a, k, v) => {
  const x = a.find((i) => i[k] === v);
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
  ok(o.discount <= o.subtotal, 'Desconto superior ao subtotal');
  o.serviceFee =
    o.waiter && o.serviceEnabled ? Math.round(((o.subtotal - o.discount) * o.serviceBps) / 10000) : 0;
  o.total = o.subtotal - o.discount + (o.delivery?.fee || 0) + o.serviceFee;
  ok(int(o.total), 'Valor fora do limite');
};
function dispatch(s, o, now) {
  const totals = new Map();
  for (const item of o.items.filter((i) => !i.sent)) {
    const codes = [{ code: item.code, qty: item.qty }];
    for (const c of item.components || []) {
      if (c.code) codes.push({ code: c.code, qty: c.qty * item.qty });
    }
    for (const c of codes) {
      const p = s.products.find((x) => x.code === c.code);
      if (p?.stockQty != null) totals.set(p, (totals.get(p) || 0) + Math.round(c.qty * 1000));
    }
  }
  for (const [p, qty] of totals) {
    ok(Math.round(p.stockQty * 1000) >= qty, 'Quantidade insuficiente: ' + p.name);
  }
  useStock(s, o, now);
  for (const [p, qty] of totals) p.stockQty = (Math.round(p.stockQty * 1000) - qty) / 1000;
  const groups = new Map();
  for (const i of o.items.filter((i) => !i.sent)) {
    const lines = i.components.length
      ? i.components.map((c) => ({
          name: c.name,
          qty: c.qty * i.qty,
          station: c.station,
          options: i.options,
          notes: i.notes,
        }))
      : [{ name: i.name, qty: i.qty, station: i.station, options: i.options, notes: i.notes }];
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
export function execute(s, action, p = {}, now = Date.now()) {
  upgrade(s);
  let out;
  const paying = s.orders.find((o) => o.id === p.id && o.status === 'open' && o.payments.length);
  if (paying && action.startsWith('order.') && !['order.pay', 'order.requestClose', 'order.send'].includes(action))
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
      ok(p.stockQty !== null && (!p.create || p.stockQty !== undefined), 'Informe a quantidade disponível');
      const stockQty = p.stockQty === undefined ? (previous?.stockQty ?? null) : p.stockQty;
      ok(
        stockQty === null ||
          (Number.isFinite(stockQty) &&
            stockQty >= 0 &&
            stockQty <= 100000 &&
            Math.abs(stockQty * 1000 - Math.round(stockQty * 1000)) < 1e-7),
        'Quantidade inválida (de 0 a 100.000, até três casas decimais)',
      );
      ok(p.station == null || typeof p.station === 'string', 'Estação de preparo inválida');
      const station = p.station?.trim() || previous?.station || 'Chapa';
      ok(txt(station, 40), 'Setor inválido');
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
          (typeof image === 'string' &&
            image.length <= 400000 &&
            /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(image)),
        'Foto do produto inválida (PNG, JPEG ou WebP até ~300 KB)',
      );
      const v = {
        shelfLifeDays,
        image,
        code,
        stockQty,
        name: p.name.trim(),
        price: p.price,
        station,
        groups,
        components,
        saleUnit,
        active: p.active === undefined ? (previous?.active ?? true) : p.active !== false,
      };
      const i = s.products.findIndex((x) => x.code === v.code);
      if (i < 0) s.products.push(v);
      else s.products[i] = v;
      out = v;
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
      const components = product.components.map((c) => {
        const x = find(s.products, 'code', c.code);
        ok(x.active && !x.components.length, 'Componente indisponível');
        return { code: x.code, name: x.name, station: x.station, qty: c.qty };
      });
      o.closeRequested = false;
      o.items.push({
        id: id(),
        code: product.code,
        name: product.name,
        qty: p.qty,
        price,
        total: lineTotal,
        saleUnit: product.saleUnit || 'un',
        recipeKnown:
          (product.components.length
            ? product.components.every((c) => s.recipes.some((r) => r.code === c.code))
            : s.recipes.some((r) => r.code === product.code)) &&
          selected.every((a) => s.recipes.some((r) => r.code === product.code + '::' + a.id)),
        consumption: consumption(s, product, p.qty, selected),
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
      o.closeRequested = false;
      o.items = o.items.filter((x) => x !== i);
      total(o);
      out = o;
      break;
    }
    case 'order.transferItem': {
      const source = open(s, p.id),
        target = open(s, p.to),
        item = find(source.items, 'id', p.itemId);
      ok(source !== target, 'Selecione outra comanda');
      ok(!target.payments.length, 'Destino possui pagamento parcial');
      ok(!item.sent, 'Item já enviado à cozinha; transferência requer revisão da produção');
      ok(
        ['Mesa', 'Comanda'].includes(source.channel) && ['Mesa', 'Comanda'].includes(target.channel),
        'Transfira itens apenas entre mesas e comandas',
      );
      ok(!source.discount && !target.discount, 'Retire os descontos antes da transferência');
      ok(!target.items.some((i) => i.id === item.id), 'Item já existe no destino');
      const nextSource = { ...source, items: source.items.filter((i) => i.id !== item.id) };
      const nextTarget = { ...target, items: [...target.items, item] };
      total(nextSource);
      total(nextTarget);
      Object.assign(source, nextSource, { closeRequested: false });
      Object.assign(target, nextTarget, { closeRequested: false });
      out = target;
      break;
    }
    case 'order.customer': {
      const o = open(s, p.id);
      ok(typeof p.customer === 'string' && p.customer.length <= 120, 'Cliente inválido');
      o.customer = p.customer;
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
      ok(int(p.amount, 0, o.subtotal), 'Desconto inválido');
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
      const signature = JSON.stringify({ payments: p.payments, itemIds: p.itemIds || null, partial: p.partial === true });
      if (request != null) {
        ok(typeof request === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(request), 'Identificador inválido');
        const prior = existing.paymentRequests?.find((x) => x.id === request);
        if (prior) {
          ok(prior.signature === signature, 'Reenvio de pagamento divergente');
          return existing;
        }
      }
      const o = open(s, p.id);
      const paid = o.payments.reduce((n, x) => n + x.amount, 0);
      const remaining = o.total - paid;
      ok(
        o.items.length && Array.isArray(p.payments) && p.payments.length > 0 && p.payments.length <= 20,
        'Pagamento inválido',
      );
      ok(
        p.payments.every((x) => ['cash', 'pix', 'credit', 'debit', 'other'].includes(x.method) && int(x.amount)),
        'Pagamento inválido',
      );
      const incoming = p.payments.reduce((v, x) => v + x.amount, 0);
      const partial = incoming < remaining;
      ok(incoming <= remaining && (!partial || (p.partial === true && incoming > 0 && request)),
        'Pagamento deve corresponder ao saldo ou ser parcial autorizado');
      ok(!partial || ['Mesa', 'Comanda'].includes(o.channel), 'Pagamento parcial apenas em mesas e comandas');
      let itemIds = [];
      if (p.itemIds != null) {
        ok(Array.isArray(p.itemIds) && p.itemIds.length && new Set(p.itemIds).size === p.itemIds.length && request,
          'Seleção de itens inválida');
        ok(!paid || o.paymentMode === 'items', 'Não misture divisão por valor e por itens');
        const previous = new Set(o.paidItemIds || []);
        ok(p.itemIds.every((id) => !previous.has(id) && o.items.some((i) => i.id === id)), 'Item já pago ou inexistente');
        let accumulated = 0;
        let expected = 0;
        for (const i of o.items) {
          const before = accumulated;
          accumulated += i.total;
          if (p.itemIds.includes(i.id))
            expected += Math.round(accumulated * o.total / o.subtotal) - Math.round(before * o.total / o.subtotal);
        }
        ok(o.subtotal > 0 && expected === incoming, 'Valor dos itens selecionados mudou');
        itemIds = p.itemIds;
      } else ok(o.paymentMode !== 'items' || !partial, 'Selecione os itens ou liquide todo o saldo');
      const shift = requireShift(s);
      ok(!o.shiftId || o.shiftId === shift.id, 'Pagamento parcial pertence a outro turno');
      dispatch(s, o, now);
      o.shiftId = shift.id;
      o.payments = [...o.payments, ...p.payments.map((x) => ({ method: x.method, amount: x.amount }))];
      if (request) o.paymentRequests = [...(o.paymentRequests || []), { id: request, signature, at: now }];
      if (itemIds.length) {
        o.paymentMode = 'items';
        o.paidItemIds = [...(o.paidItemIds || []), ...itemIds];
      } else if (partial) o.paymentMode = 'value';
      if (!partial) {
        o.status = 'paid';
        o.paidAt = now;
        allocateService(s, o, now);
        enqueueReceipt(s, o, now);
      }
      out = o;
      break;
    }
    case 'order.cancel': {
      const o = open(s, p.id);
      ok(txt(p.reason, 500), 'Informe o motivo');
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
      b.items.push(...a.items);
      b.discount += a.discount;
      total(b);
      for (const t of s.tickets.filter((t) => t.orderId === a.id)) {
        t.orderId = b.id;
        t.number = b.number;
      }
      a.status = 'merged';
      a.mergedInto = b.id;
      out = b;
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
              ? finance(s, action, p, now)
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
