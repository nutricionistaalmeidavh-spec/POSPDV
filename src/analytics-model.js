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
