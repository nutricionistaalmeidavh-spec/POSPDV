const dayMs = 86400000;
const iso = (n) => new Date(n).toISOString().slice(0, 10);
export function previousPeriod(from, to) {
  const a = Date.parse(from + 'T00:00:00Z'),
    b = Date.parse(to + 'T00:00:00Z');
  if (!Number.isFinite(a) || !Number.isFinite(b) || b < a) throw Error('Período inválido');
  return { from: iso(a - (b - a + dayMs)), to: iso(a - dayMs) };
}

export function commercialBreakdown(report) {
  const format = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Sao_Paulo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    hourCycle: 'h23',
  });
  const daily = new Map(),
    heat = Array.from({ length: 7 }, () => Array(24).fill(0));
  for (const sale of report.sales || []) {
    const parts = Object.fromEntries(format.formatToParts(new Date(sale.at)).map((p) => [p.type, p.value]));
    const key = parts.year + '-' + parts.month + '-' + parts.day;
    const value = daily.get(key) || { date: key, revenue: 0, count: 0, cost: 0 };
    value.revenue += sale.total;
    value.count++;
    value.cost += sale.cost || 0;
    daily.set(key, value);
    heat[new Date(key + 'T12:00:00Z').getUTCDay()][Number(parts.hour)] += sale.total;
  }
  // A devolução reduz o faturamento do dia em que aconteceu; o mapa de calor mostra só o movimento.
  for (const r of report.saleReturns || []) {
    const parts = Object.fromEntries(format.formatToParts(new Date(r.at)).map((p) => [p.type, p.value]));
    const key = parts.year + '-' + parts.month + '-' + parts.day;
    const value = daily.get(key) || { date: key, revenue: 0, count: 0, cost: 0 };
    value.revenue -= r.revenue;
    value.cost -= r.returnedCost || 0;
    daily.set(key, value);
  }
  const sorted = [...(report.products || [])].sort((a, b) => b.revenue - a.revenue);
  const total = sorted.reduce((n, p) => n + p.revenue, 0);
  let cumulative = 0;
  const products = sorted.map((p) => {
    const before = total ? cumulative / total : 0;
    cumulative += p.revenue;
    return {
      ...p,
      abc: before < 0.8 ? 'A' : before < 0.95 ? 'B' : 'C',
      share: total ? (100 * p.revenue) / total : 0,
      margin: p.missingCost === 0 ? p.revenue - p.cost : null,
    };
  });
  return { days: [...daily.values()].sort((a, b) => a.date.localeCompare(b.date)), heat, products };
}

export function menuEngineering(products, variableBps = null) {
  const groups = new Map();
  const rows = products
    .filter((p) => p.qty > 0)
    .map((p) => {
      const net = p.netRevenue ?? p.revenue;
      const variable = variableBps === null ? 0 : Math.round((net * variableBps) / 10000);
      const unitMargin = p.missingCost === 0 ? (net - p.cost - variable) / p.qty : null;
      const row = {
        ...p,
        net,
        variable,
        unitMargin,
        saleUnit: p.saleUnit || 'un',
        category: 'Sem custo confiável',
      };
      const group = groups.get(row.saleUnit) || [];
      group.push(row);
      groups.set(row.saleUnit, group);
      return row;
    });
  const thresholds = [];
  for (const [unit, group] of groups) {
    const totalQty = group.reduce((sum, p) => sum + p.qty, 0);
    const known = group.filter((p) => p.unitMargin !== null);
    const knownQty = known.reduce((sum, p) => sum + p.qty, 0);
    const popularity = (0.7 * totalQty) / group.length;
    const margin = knownQty ? known.reduce((sum, p) => sum + p.unitMargin * p.qty, 0) / knownQty : null;
    thresholds.push({ unit, popularity, margin });
    for (const p of group) {
      p.popularity = totalQty ? p.qty / totalQty : 0;
      if (p.unitMargin === null) continue;
      const popular = p.qty >= popularity,
        profitable = p.unitMargin >= margin;
      p.category = popular
        ? profitable
          ? 'Estrela'
          : 'Cavalo de batalha'
        : profitable
          ? 'Quebra-cabeça'
          : 'Abacaxi';
    }
  }
  return { rows, thresholds, estimated: variableBps !== null };
}

// Nomes exibidos das formas de pagamento (relatórios na tela, PDF e Excel).
export const PAYMENT_LABELS = {
  cash: 'Dinheiro',
  pix: 'Pix',
  credit: 'Crédito',
  debit: 'Débito',
  other: 'Outros',
  fiado: 'Fiado',
};
export const paymentLabel = (key) => PAYMENT_LABELS[key] || String(key ?? 'Outros');
