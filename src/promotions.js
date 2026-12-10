import { allocateCents } from './checkout-model.js';
const check = (v, m) => {
  if (!v) throw Error(m);
};
const int = (v, min, max) => Number.isSafeInteger(v) && v >= min && v <= max;
const sum = (a) => a.reduce((n, x) => n + x, 0);

// Otimização exata por componentes de kits que compartilham produtos; faixas nos itens restantes.
// Não há consumo duplo: um item participa de uma regra de cada vez.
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
          int(i.qty, r.kind === 'quantity' ? 2 : 1, 1000),
        'Promoções aceitam produtos unitários simples, sem adicionais',
      );
      return { code: p.code, qty: i.qty };
    });
    return { id: r.id, name: r.name.trim(), active: r.active, kind: r.kind, price: r.price, items };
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
  const best = groups.map((g) => g.qty * g.price - g.costs[g.qty]);
  const kits = active
    .filter((r) => r.kind === 'bundle')
    .map((kit) => ({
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
      for (let count = 0; count <= max; count++) {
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
      const shares = allocateCents(consumed, sum(consumed) - kit.price * count);
      kit.req.forEach((r, i) => {
        remaining[r.local] -= r.qty * count;
        best[r.index] += shares[i];
      });
    });
    ids.forEach((index, i) => {
      const g = groups[index];
      best[index] += remaining[i] * g.price - g.costs[remaining[i]];
    });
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
