import { allocateCents } from './checkout-model.js';
const check = (v, m) => {
  if (!v) throw Error(m);
};
const int = (v, min, max) => Number.isSafeInteger(v) && v >= min && v <= max;
const sum = (a) => a.reduce((n, x) => n + x, 0);

// Otimização exata por componentes de kits que compartilham produtos; faixas nos itens restantes.
// Não há consumo duplo: um item participa de uma regra de cada vez.
const clock = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/Sao_Paulo',
  weekday: 'short',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});
export function activePromotions(rules, now) {
  if (!rules.length) return [];
  const parts = clock.formatToParts(new Date(now));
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
        ['quantity', 'bundle', 'weight', 'custom'].includes(r.kind) &&
        int(r.price, 1, 100000000),
      'Promoção inválida',
    );
    ids.add(r.id);
    check(
      Array.isArray(r.items) &&
        (r.kind !== 'bundle' ? r.items.length === 1 : r.items.length >= 2 && r.items.length <= 10) &&
        new Set(r.items.map((i) => i.code)).size === r.items.length,
      'Informe os produtos da promoção sem repetir códigos',
    );
    const items = r.items.map((i) => {
      const p = products.find((p) => p.code === i.code);
      check(
        p &&
          (!r.active || p.active) &&
          !p.components?.length &&
          (r.kind === 'weight'
            ? p.saleUnit === 'kg' &&
              Number.isFinite(i.qty) &&
              i.qty >= 0.001 &&
              i.qty <= 1000 &&
              Math.abs(i.qty * 1000 - Math.round(i.qty * 1000)) < 1e-7
            : (p.saleUnit || 'un') === 'un' &&
              (r.kind === 'custom' ? !!p.groups?.length : !p.groups?.length) &&
              int(i.qty, (r.kind === 'quantity' || r.kind === 'custom') && !r.schedule ? 2 : 1, 1000)),
        'Produto ou quantidade incompatível com a promoção',
      );
      return { code: p.code, qty: i.qty };
    });
    const priority = r.priority ?? 0;
    check(int(priority, 0, 100), 'Prioridade inválida');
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
      ...(priority ? { priority } : {}),
      ...(schedule ? { schedule } : {}),
    };
  });
}

function skuCosts(qty, price, rules) {
  const cost = [0],
    choices = [null];
  for (let q = 1; q <= qty; q++) {
    let best = cost[q - 1] + price,
      choice = null;
    for (const r of rules) {
      const size = r.items[0].qty;
      if (size <= q && cost[q - size] + r.price < best) {
        best = cost[q - size] + r.price;
        choice = r;
      }
    }
    cost.push(best);
    choices.push(choice);
  }
  return { cost, choices };
}

export function promotionDiscounts(items, rules = [], applied = []) {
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
  const active = rules
    .filter((r) => r.active)
    .sort(
      (a, b) => (b.priority || 0) - (a.priority || 0) || String(a.id || '').localeCompare(String(b.id || '')),
    );
  const record = (rule, count, discount) => {
    if (!rule.id || !discount) return;
    const old = applied.find((v) => v.id === rule.id);
    if (old) {
      old.count += count;
      old.discount += discount;
    } else applied.push({ id: rule.id, name: rule.name, count, discount });
  };
  function recordQuantity(g, q) {
    while (q > 0) {
      const rule = g.choices[q];
      if (!rule) {
        q--;
        continue;
      }
      const n = rule.items[0].qty;
      record(rule, 1, n * g.price - rule.price);
      q -= n;
    }
  }
  for (const g of groups) {
    const result = skuCosts(
      g.qty,
      g.price,
      active.filter((r) => r.kind === 'quantity' && r.items[0].code === g.code),
    );
    g.costs = result.cost;
    g.choices = result.choices;
  }
  const best = groups.map((g) => g.qty * g.price - g.costs[g.qty]);
  const remainingQuantities = groups.map((g) => g.qty);
  const kits = active
    .filter((r) => r.kind === 'bundle')
    .map((kit) => ({
      rule: kit,
      price: kit.price,
      req: kit.items.map((r) => ({ ...r, index: groups.findIndex((g) => g.code === r.code) })),
    }))
    .filter((kit) => kit.req.every((r) => r.index >= 0 && groups[r.index].qty >= r.qty))
    .map((kit) => ({
      ...kit,
      gross: kit.req.map((r) => r.qty * groups[r.index].price),
    }))
    .filter((kit) => sum(kit.gross) > kit.price);
  const pending = [...kits];
  while (pending.length) {
    const component = [pending.shift()];
    const indices = new Set(component[0].req.map((r) => r.index));
    for (let changed = true; changed; ) {
      changed = false;
      for (let i = pending.length - 1; i >= 0; i--) {
        if (!pending[i].req.some((r) => indices.has(r.index))) continue;
        const kit = pending.splice(i, 1)[0];
        component.push(kit);
        kit.req.forEach((r) => indices.add(r.index));
        changed = true;
      }
    }
    const ids = [...indices].sort((a, b) => a - b);
    const local = component.map((kit) => ({
      ...kit,
      req: kit.req.map((r) => ({ ...r, local: ids.indexOf(r.index) })),
    }));
    const initial = ids.map((i) => groups[i].qty);
    const memo = new Map();
    let work = 0;
    function solve(k, left) {
      if (k === local.length) return { cost: sum(left.map((q, i) => groups[ids[i]].costs[q])), copies: [] };
      const key = k + ':' + left.join(',');
      const prior = memo.get(key);
      if (prior) return prior;
      const kit = local[k];
      const max = Math.min(...kit.req.map((r) => Math.floor(left[r.local] / r.qty)));
      let answer;
      for (let count = max; count >= 0; count--) {
        if (++work > 200000)
          throw Error('Combinação promocional excede o limite de cálculo; revise as regras.');
        const remaining = left.slice();
        kit.req.forEach((r) => (remaining[r.local] -= r.qty * count));
        const next = solve(k + 1, remaining);
        const cost = kit.price * count + next.cost;
        if (!answer || cost < answer.cost) answer = { cost, copies: [count, ...next.copies] };
      }
      memo.set(key, answer);
      return answer;
    }
    const result = solve(0, initial);
    const remaining = initial.slice();
    ids.forEach((i) => (best[i] = 0));
    local.forEach((kit, k) => {
      const count = result.copies[k];
      if (!count) return;
      const consumed = kit.gross.map((v) => v * count);
      const saving = sum(consumed) - kit.price * count;
      record(kit.rule, count, saving);
      const shares = allocateCents(consumed, saving);
      kit.req.forEach((r, i) => {
        remaining[r.local] -= r.qty * count;
        best[r.index] += shares[i];
      });
    });
    ids.forEach((index, i) => {
      const g = groups[index];
      best[index] += remaining[i] * g.price - g.costs[remaining[i]];
      remainingQuantities[index] = remaining[i];
    });
  }
  groups.forEach((g, i) => {
    recordQuantity(g, remainingQuantities[i]);
    const shares = allocateCents(
      g.indices.map((k) => items[k].total),
      best[i],
    );
    g.indices.forEach((k, j) => (discounts[k] = shares[j]));
  });
  const special = new Map();
  for (let k = 0; k < items.length; k++) {
    const row = items[k];
    if (row.components?.length || row.barcode) continue;
    const kind = row.saleUnit === 'kg' ? 'weight' : row.options?.length ? 'custom' : null;
    if (!kind || !int(row.basePrice, 0, 100000000)) continue;
    const key = kind + ':' + row.code + ':' + row.basePrice;
    const g = special.get(key) || { kind, code: row.code, price: row.basePrice, indices: [] };
    g.indices.push(k);
    special.set(key, g);
  }
  for (const g of special.values()) {
    const candidates = active.filter((r) => r.kind === g.kind && r.items[0].code === g.code);
    const weights = g.indices.map((k) => Math.round(items[k].qty * g.price));
    const base = sum(weights);
    const qty = g.indices.reduce((n, k) => n + Math.round(items[k].qty * 1000), 0);
    let saving = 0;
    if (g.kind === 'weight') {
      let chosen;
      for (const r of candidates) {
        if (qty < Math.round(r.items[0].qty * 1000)) continue;
        const discount = Math.max(0, base - Math.round((qty * r.price) / 1000));
        if (discount > saving) {
          saving = discount;
          chosen = r;
        }
      }
      if (chosen) record(chosen, 1, saving);
    } else if (qty % 1000 === 0 && qty / 1000 <= 10000) {
      const result = skuCosts(qty / 1000, g.price, candidates);
      saving = base - result.cost[qty / 1000];
      recordQuantity({ ...g, choices: result.choices }, qty / 1000);
    }
    if (saving > 0 && saving <= base) {
      const shares = allocateCents(weights, saving);
      g.indices.forEach((k, i) => {
        discounts[k] = shares[i];
      });
    }
  }
  return discounts;
}
