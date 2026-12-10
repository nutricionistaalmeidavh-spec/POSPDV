import { allocateCents } from './checkout-model.js';
const check = (v, m) => {
  if (!v) throw Error(m);
};
const int = (v, min, max) => Number.isSafeInteger(v) && v >= min && v <= max;
const sum = (a) => a.reduce((n, x) => n + x, 0);

// A melhor combinação de faixas de um SKU ou de um kit repetível mais as faixas dos itens restantes.
// Não há consumo duplo: um item participa de uma regra de cada vez.
export function activePromotions(rules, now) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Sao_Paulo',
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date(now));
  const get = (key) => parts.find((p) => p.type === key)?.value;
  const day = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(get('weekday'));
  const time = get('hour') + ':' + get('minute');
  return rules.filter((r) => {
    if (!r.active) return false;
    if (!r.schedule) return true;
    const { days, start, end } = r.schedule;
    return start < end
      ? days.includes(day) && time >= start && time < end
      : (days.includes(day) && time >= start) || (days.includes((day + 6) % 7) && time < end);
  });
}
export function normalizePromotions(rules, products) {
  check(Array.isArray(rules) && rules.length <= 50, 'Cadastre até 50 promoções');
  const ids = new Set();
  return rules.map((r) => {
    check(
      r &&
        typeof r.id === 'string' &&
        /^[a-zA-Z0-9_-]{1,64}$/.test(r.id) &&
        !ids.has(r.id) &&
        typeof r.name === 'string' &&
        r.name.trim() &&
        r.name.length <= 120 &&
        typeof r.active === 'boolean' &&
        ['quantity', 'bundle'].includes(r.kind) &&
        int(r.price, 1, 100000000),
      'Promoção inválida',
    );
    ids.add(r.id);
    check(
      Array.isArray(r.items) &&
        (r.kind === 'quantity' ? r.items.length === 1 : r.items.length >= 2 && r.items.length <= 10) &&
        new Set(r.items.map((i) => i.code)).size === r.items.length,
      'Informe os produtos da promoção sem repetir códigos',
    );
    const items = r.items.map((i) => {
      const p = products.find((p) => p.code === i.code);
      check(
        p &&
          (!r.active || p.active) &&
          (p.saleUnit || 'un') === 'un' &&
          !p.components?.length &&
          !p.groups?.length &&
          int(i.qty, r.kind === 'quantity' && !r.schedule ? 2 : 1, 1000),
        'Promoções aceitam produtos unitários simples, sem adicionais',
      );
      return { code: p.code, qty: i.qty };
    });
    let schedule;
    if (r.schedule != null) {
      const { days, start, end } = r.schedule;
      const clock = (v) => typeof v === 'string' && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(v);
      check(
        Array.isArray(days) &&
          days.length > 0 &&
          days.length <= 7 &&
          new Set(days).size === days.length &&
          days.every((d) => int(d, 0, 6)) &&
          clock(start) &&
          clock(end) &&
          start !== end,
        'Horário promocional inválido',
      );
      schedule = { days: [...days].sort(), start, end };
    }
    return {
      id: r.id,
      name: r.name.trim(),
      active: r.active,
      kind: r.kind,
      price: r.price,
      items,
      ...(schedule ? { schedule } : {}),
    };
  });
}

function skuCosts(qty, price, rules) {
  const cost = [0];
  for (let q = 1; q <= qty; q++) {
    let best = cost[q - 1] + price;
    for (const r of rules) {
      const size = r.items[0].qty;
      if (size <= q) best = Math.min(best, cost[q - size] + r.price);
    }
    cost.push(best);
  }
  return cost;
}

export function promotionDiscounts(items, rules = []) {
  const discounts = items.map(() => 0);
  const eligible = new Map();
  for (let i = 0; i < items.length; i++) {
    const row = items[i];
    if ((row.saleUnit || 'un') !== 'un' || row.options?.length || row.components?.length || row.barcode)
      continue;
    if (!int(row.qty, 1, 1000) || !int(row.price, 0, 100000000) || row.total !== row.qty * row.price)
      continue;
    const group = eligible.get(row.code) || { code: row.code, qty: 0, price: row.price, indices: [] };
    if (group.price !== row.price) group.inconsistent = true;
    group.qty += row.qty;
    group.indices.push(i);
    eligible.set(row.code, group);
  }
  const groups = [...eligible.values()].filter((g) => !g.inconsistent && g.qty <= 10000);
  const active = rules.filter((r) => r.active);
  for (const g of groups) {
    g.costs = skuCosts(
      g.qty,
      g.price,
      active.filter((r) => r.kind === 'quantity' && r.items[0].code === g.code),
    );
  }
  let best = groups.map((g) => g.qty * g.price - g.costs[g.qty]);
  let savings = sum(best);
  for (const kit of active.filter((r) => r.kind === 'bundle')) {
    const req = kit.items.map((r) => ({ ...r, index: groups.findIndex((g) => g.code === r.code) }));
    if (req.some((r) => r.index < 0)) continue;
    const max = Math.min(...req.map((r) => Math.floor(groups[r.index].qty / r.qty)));
    for (let copies = 1; copies <= max; copies++) {
      const values = groups.map((g) => g.qty * g.price - g.costs[g.qty]);
      const consumed = req.map((r) => r.qty * copies * groups[r.index].price);
      const saving = sum(consumed) - kit.price * copies;
      if (saving <= 0 || saving > 100000000) continue;
      const shares = allocateCents(consumed, saving);
      req.forEach((r, i) => {
        const g = groups[r.index];
        const left = g.qty - r.qty * copies;
        values[r.index] = shares[i] + left * g.price - g.costs[left];
      });
      if (sum(values) > savings) {
        best = values;
        savings = sum(values);
      }
    }
  }
  groups.forEach((g, i) => {
    const shares = allocateCents(
      g.indices.map((k) => items[k].total),
      best[i],
    );
    g.indices.forEach((k, j) => (discounts[k] = shares[j]));
  });
  return discounts;
}
