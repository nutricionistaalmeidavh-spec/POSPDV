import { directCost } from '../src/profit-model.js';
import { randomUUID } from 'node:crypto';
import { RuleError, total } from './domain.js';
import { stockLogistics } from './stock-logistics.js';
import { customerOperation, rememberAddress } from './customers.js';
import { purchasing } from './purchases.js';
import { planBatches, applyBatches, batchOperation } from './peripherals/batches.js';
import { canonicalLabel, phoneKey, stationsOf } from './canonical.js';
import { derivedStock, milli, releaseOwnStock } from './product-stock.js';
const check = (v, m) => {
  if (!v) throw new RuleError(m);
};
const int = (v, min = 0, max = 100000000) => Number.isSafeInteger(v) && v >= min && v <= max;
const text = (v, max = 120) => typeof v === 'string' && v.trim() && v.length <= max;
const find = (a, key, val) => {
  const x = a.findLast((i) => i[key] === val);
  check(x, 'Registro não encontrado');
  return x;
};
export const STATE_VERSION = 5;
// v5: uma única fonte de estoque por produto, histórico de saldo e grafias canônicas.
function canonicalize(s, now = Date.now()) {
  for (const p of s.products) {
    const station = canonicalLabel(stationsOf(s), p.station);
    if (station !== p.station) p.station = station;
    p.category ??= '';
    if (p.stockQty == null) continue;
    const balance = milli(p.stockQty);
    if (balance)
      s.productMovements.push({
        id: randomUUID(),
        code: p.code,
        kind: 'opening',
        delta: balance,
        balance,
        reason: 'Saldo na atualização do sistema',
        at: now,
      });
    if (derivedStock(s, p)) releaseOwnStock(s, p, 'Estoque controlado pela ficha técnica ou combo', now);
  }
  for (const p of s.printers) if (p.station) p.station = canonicalLabel(stationsOf(s), p.station);
  for (const i of s.ingredients) i.supplierId ??= supplierFor(s, i.supplier)?.id || null;
}
const supplierFor = (s, name) => {
  const label = canonicalLabel(
    s.suppliers.map((x) => x.name),
    name,
  );
  return label ? s.suppliers.find((x) => x.name === label) : undefined;
};
export function upgrade(s) {
  s.ingredients ??= [];
  s.stockLocations ??= [{ id: 'main', name: 'Estoque principal', active: true }];
  s.stockBins ??= [];
  s.stockReservations ??= [];
  s.stockTransfers ??= [];
  s.suppliers ??= [];
  s.purchases ??= [];
  s.undoItems ??= [];
  s.recipes ??= [];
  s.recipeVersions ??= [];
  s.movements ??= [];
  s.productMovements ??= [];
  s.drivers ??= [];
  s.zones ??= [];
  s.customers ??= [];
  s.shifts ??= [];
  s.cashMoves ??= [];
  s.accounts ??= [];
  s.saleReturns ??= [];
  s.bankAccounts ??= [];
  s.bankEntries ??= [];
  s.recurringRules ??= [];
  s.costCenters ??= [];
  s.devices ??= [];
  s.settings ??= {};
  s.users ??= [];
  if (!s.printers) {
    s.printers = [];
    if (s.settings.printerIp)
      s.printers.push({
        id: 'legacy-printer',
        name: 'Impressora de caixa (configuração anterior)',
        transport: 'tcp',
        host: s.settings.printerIp,
        port: s.settings.printerPort || 9100,
        paper: '80mm',
        purpose: 'receipt',
        active: true,
        auto: false,
        drawer: false,
      });
  }
  s.printJobs ??= [];
  s.batches ??= [];
  if (s.version !== STATE_VERSION) {
    canonicalize(s);
    s.version = STATE_VERSION;
  }
  return s;
}
function movement(s, i, kind, delta, reason, now, extra = {}) {
  check(int(i.qty + delta), 'Estoque insuficiente ou fora do limite: ' + i.name);
  i.qty += delta;
  s.movements.push({
    id: randomUUID(),
    code: i.code,
    kind,
    delta,
    reason,
    at: now,
    balance: i.qty,
    ...extra,
  });
}
function recipeLines(s, code, quantity) {
  const recipe = s.recipes.find((r) => r.code === code);
  if (!recipe) return [];
  return recipe.items.map((i) => ({ code: i.code, qty: Math.ceil((i.qty * quantity) / recipe.yield) }));
}
export function consumption(s, product, qty, selected = []) {
  const lines = product.components.length
    ? product.components.flatMap((c) => recipeLines(s, c.code, c.qty * qty))
    : recipeLines(s, product.code, qty);
  for (const a of selected) lines.push(...recipeLines(s, product.code + '::' + a.id, qty));
  const map = new Map();
  for (const l of lines) map.set(l.code, (map.get(l.code) || 0) + l.qty);
  return [...map].map(([code, qty]) => ({ code, qty }));
}
export function useStock(s, o, now) {
  const pending = o.items.filter((i) => !i.sent),
    totals = new Map();
  for (const i of pending)
    for (const l of i.consumption || []) totals.set(l.code, (totals.get(l.code) || 0) + l.qty);
  for (const [code, qty] of totals) {
    const ing = find(s.ingredients, 'code', code);
    check(int(qty, 1) && ing.qty >= qty, 'Estoque insuficiente: ' + ing.name);
    planBatches(s, code, qty, now);
  }
  for (const i of pending) {
    let cost = 0;
    for (const l of i.consumption || []) {
      const ing = find(s.ingredients, 'code', l.code);
      const allocations = planBatches(s, l.code, l.qty, now);
      const lineCost = Math.round(allocations.reduce((n, a) => n + a.cost * a.qty, 0) / 1000);
      cost += lineCost;
      applyBatches(s, allocations);
      movement(s, ing, 'sale', -l.qty, 'Produção da comanda #' + o.number, now, {
        orderId: o.id,
        itemId: i.id,
        cost: lineCost,
        allocations,
      });
    }
    i.cost = cost + (i.directCost || 0);
    // Itens lançados antes do preço de custo existir só têm custo pela ficha técnica.
    i.costKnown = i.costReady ?? !!i.recipeKnown;
  }
}
export function estimateCost(s, code) {
  const p = s.products.find((p) => p.code === code);
  if (!p) return 0;
  return consumption(s, p, 1).reduce(
    (sum, l) => sum + Math.round(((s.ingredients.find((i) => i.code === l.code)?.cost || 0) * l.qty) / 1000),
    directCost(p, [], s).cost,
  );
}
export function operation(s, a, p, now) {
  if (a.startsWith('customer.')) return customerOperation(s, a, p);
  if (a.startsWith('location.') || a.startsWith('reservation.')) return stockLogistics(s, a, p, now);
  if (a.startsWith('supplier.') || a.startsWith('purchase.'))
    return purchasing(s, a, p, now, (action, data) => operation(s, action, data, now));
  switch (a) {
    case 'ingredient.save': {
      check(
        text(p.code, 50) && text(p.name) && ['kg', 'L', 'un'].includes(p.unit) && int(p.min) && int(p.cost),
        'Ingrediente inválido',
      );
      const old = s.ingredients.find((i) => i.code === p.code);
      if (old) check(old.unit === p.unit, 'Unidade não pode ser alterada; cadastre outro código');
      const v = {
        code: p.code,
        name: p.name,
        unit: p.unit,
        min: p.min,
        cost: old?.cost ?? p.cost,
        qty: old?.qty ?? 0,
        category: text(p.category) ? p.category : 'Geral',
        supplier: typeof p.supplier === 'string' ? p.supplier.trim().slice(0, 120) : '',
        supplierId: null,
      };
      const supplier = supplierFor(s, v.supplier);
      if (supplier) Object.assign(v, { supplier: supplier.name, supplierId: supplier.id });
      if (old) Object.assign(old, v);
      else s.ingredients.push(v);
      return old || v;
    }
    case 'stock.move': {
      const i = find(s.ingredients, 'code', p.code);
      check(
        ['purchase', 'waste', 'adjust', 'out'].includes(p.kind) &&
          int(p.qty, p.kind === 'adjust' ? 0 : 1) &&
          text(p.reason, 500),
        'Movimentação inválida',
      );
      let delta = p.kind === 'adjust' ? p.qty - i.qty : p.kind === 'purchase' ? p.qty : -p.qty;
      check(int(i.qty + delta), 'Estoque insuficiente ou fora do limite');
      if (p.kind === 'purchase') {
        check(int(p.cost), 'Custo inválido');
        i.cost = Math.round((i.qty * i.cost + p.qty * p.cost) / (i.qty + p.qty));
      }
      const allocations =
        delta < 0 ? planBatches(s, i.code, -delta, now, p.kind === 'waste' || p.kind === 'adjust') : [];
      applyBatches(s, allocations);
      movement(s, i, p.kind, delta, p.reason, now, {
        unitCost: allocations.length
          ? Math.round(allocations.reduce((n, a) => n + a.cost * a.qty, 0) / -delta)
          : i.cost,
        allocations,
      });
      return i;
    }
    case 'recipe.restore': {
      const previous = s.recipeVersions.find((r) => r.code === p.code && r.version === p.version);
      check(previous, 'Versão não encontrada');
      return operation(
        s,
        'recipe.save',
        { code: previous.code, yield: previous.yield, items: previous.items },
        now,
      );
    }
    case 'recipe.save': {
      check(typeof p.code === 'string' && p.code.split('::').length <= 2, 'Código de ficha inválido');
      const [productCode, optionId] = p.code.split('::');
      const prod = find(s.products, 'code', productCode);
      check(!prod.components.length || optionId, 'Combos usam fichas dos componentes');
      if (optionId)
        check(
          prod.groups.some((g) => g.options.some((o) => o.id === optionId)),
          'Adicional inexistente',
        );
      check(
        typeof p.yield === 'number' &&
          Number.isFinite(p.yield) &&
          p.yield >= 0.001 &&
          p.yield <= 10000 &&
          Array.isArray(p.items) &&
          p.items.length <= 100,
        'Ficha inválida',
      );
      const seen = new Set();
      for (const l of p.items) {
        find(s.ingredients, 'code', l.code);
        check(!seen.has(l.code) && int(l.qty, 1), 'Ingrediente duplicado ou quantidade inválida');
        seen.add(l.code);
      }
      const old = s.recipes.find((x) => x.code === p.code);
      if (old)
        s.recipeVersions.push(
          JSON.parse(JSON.stringify({ ...old, version: old.version || 1, archivedAt: now })),
        );
      const v = {
        code: p.code,
        yield: p.yield,
        items: JSON.parse(JSON.stringify(p.items)),
        version: old ? (old.version || 1) + 1 : 1,
        updatedAt: now,
      };
      if (old) Object.assign(old, v);
      else s.recipes.push(v);
      if (!optionId && v.items.length)
        releaseOwnStock(s, prod, 'Estoque passou a ser controlado pela ficha técnica', now);
      return old || v;
    }
    case 'order.requestClose': {
      const o = find(s.orders, 'id', p.id);
      check(o.status === 'open' && o.items.length, 'Comanda indisponível ou vazia');
      o.closeRequested = true;
      return o;
    }
    case 'delivery.driver': {
      check(
        text(p.id, 50) && text(p.name) && typeof p.phone === 'string' && p.phone.length <= 40,
        'Entregador inválido',
      );
      const v = { id: p.id, name: p.name, phone: p.phone, active: p.active !== false };
      const old = s.drivers.find((d) => d.id === p.id);
      if (old) Object.assign(old, v);
      else s.drivers.push(v);
      return old || v;
    }
    case 'delivery.zone': {
      check(text(p.id, 50) && text(p.name) && int(p.fee, 0, 1000000), 'Região inválida');
      const v = { id: p.id, name: p.name, fee: p.fee };
      const old = s.zones.find((d) => d.id === p.id);
      if (old) Object.assign(old, v);
      else s.zones.push(v);
      return old || v;
    }
    case 'delivery.create': {
      check(['Delivery', 'Retirada'].includes(p.channel), 'Canal inválido');
      const o = {
        id: randomUUID(),
        number: s.nextOrder++,
        table: null,
        channel: p.channel,
        status: 'open',
        items: [],
        subtotal: 0,
        discount: 0,
        total: 0,
        payments: [],
        customer: '',
        createdAt: now,
      };
      s.orders.push(o);
      return operation(s, 'delivery.details', { ...p, id: o.id }, now);
    }
    case 'delivery.details': {
      const o = find(s.orders, 'id', p.id);
      check(o.status === 'open' && ['Delivery', 'Retirada'].includes(o.channel), 'Pedido não editável');
      check(
        !o.delivery || ['received', 'preparing', 'ready'].includes(o.delivery.status),
        'Entrega em andamento',
      );
      check(text(p.customer) && typeof p.phone === 'string' && p.phone.length <= 40, 'Cliente inválido');
      const isDelivery = o.channel === 'Delivery';
      if (isDelivery) check(text(p.address, 300) && text(p.phone, 40), 'Informe endereço e telefone');
      const phone = phoneKey(p.phone);
      check(!p.phone.trim() || phone, 'Telefone inválido: informe DDD e número ou deixe em branco');
      const zone = isDelivery && p.zone ? find(s.zones, 'id', p.zone) : null;
      const driver = isDelivery && p.driver ? find(s.drivers, 'id', p.driver) : null;
      check(!driver || driver.active, 'Entregador inativo');
      const fee = isDelivery ? (zone?.fee ?? p.fee ?? 0) : 0;
      check(int(fee, 0, 1000000) && int(o.subtotal - o.discount + fee), 'Taxa inválida');
      o.customer = p.customer;
      o.delivery = {
        customer: p.customer,
        phone: p.phone,
        address: isDelivery ? p.address : '',
        zone: zone?.id || null,
        driver: driver?.id || null,
        fee,
        status: o.delivery?.status || 'received',
        updatedAt: now,
      };
      total(o);
      o.customerId = null;
      // O telefone identifica o cliente. O nome digitado vale para o pedido e não renomeia o cadastro.
      if (phone) {
        let customer = s.customers.find((c) => phoneKey(c.phone) === phone);
        if (!customer) {
          customer = { id: randomUUID(), name: p.customer, phone: p.phone, address: '' };
          rememberAddress(customer, isDelivery ? p.address : '');
          s.customers.push(customer);
        } else if (isDelivery) rememberAddress(customer, p.address);
        o.customerId = customer.id;
      }
      return o;
    }
    case 'delivery.advance': {
      const o = find(s.orders, 'id', p.id);
      check(
        ['open', 'paid'].includes(o.status) && o.delivery && o.delivery.status === p.expected,
        'Status mudou ou pedido indisponível',
      );
      const next = {
        received: 'preparing',
        preparing: 'ready',
        ready: o.channel === 'Delivery' ? 'out' : 'delivered',
        out: 'delivered',
      };
      check(next[p.expected] === p.next, 'Transição inválida');
      if (p.next === 'preparing')
        check(o.items.length && o.items.every((i) => i.sent), 'Envie os itens à cozinha antes de iniciar');
      if (p.next === 'out') check(o.delivery.driver, 'Vincule um entregador antes da saída');
      if (p.next === 'delivered') check(o.status === 'paid', 'Registre o pagamento antes de concluir');
      o.delivery.status = p.next;
      o.delivery.updatedAt = now;
      return o;
    }
    case 'delivery.assign': {
      const o = find(s.orders, 'id', p.id);
      check(
        o.channel === 'Delivery' &&
          o.delivery &&
          ['open', 'paid'].includes(o.status) &&
          ['received', 'preparing', 'ready'].includes(o.delivery.status),
        'Entrega indisponível',
      );
      const d = find(s.drivers, 'id', p.driver);
      check(d.active, 'Entregador inativo');
      o.delivery.driver = d.id;
      return o;
    }
    default:
      if (a.startsWith('batch.'))
        return batchOperation(s, a, p, now, (act, data) => operation(s, act, data, now));
      throw new RuleError('Operação desconhecida');
  }
}
