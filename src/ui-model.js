export function cents(value) {
  if (typeof value !== 'string' || !/^\d+(?:[.,]\d{1,2})?$/.test(value.trim()))
    throw Error('Informe um valor monetário válido');
  const [a, b = ''] = value.trim().replace(',', '.').split('.');
  const n = Number(a) * 100 + Number(b.padEnd(2, '0'));
  if (!Number.isSafeInteger(n) || n > 100000000) throw Error('Valor fora do limite');
  return n;
}
export function tableView(t, orders) {
  const order = orders.find((o) => o.table === t.id && o.status === 'open');
  return { ...t, order, status: order ? 'occupied' : t.reserved ? 'reserved' : 'free' };
}
export function tableTargets(t, views, mode) {
  return views.filter(
    (v) => v.id !== t.id && (mode === 'merge' ? v.status === 'occupied' : v.status === 'free'),
  );
}
export function floorPosition(x, y, width, height, cardWidth = 106, cardHeight = 85) {
  const w = Math.max(1, width - cardWidth),
    h = Math.max(1, height - cardHeight);
  return {
    left: Math.round((Math.max(0, Math.min(10000, x)) / 10000) * w),
    top: Math.round((Math.max(0, Math.min(10000, y)) / 10000) * h),
  };
}
export function floorCoordinates(left, top, width, height, cardWidth = 106, cardHeight = 85) {
  return {
    x: Math.round(Math.max(0, Math.min(1, left / Math.max(1, width - cardWidth))) * 10000),
    y: Math.round(Math.max(0, Math.min(1, top / Math.max(1, height - cardHeight))) * 10000),
  };
}
export function filterOrders(orders, filter, query, tables = []) {
  const q = query.trim().toLocaleLowerCase('pt-BR');
  return orders
    .filter(
      (o) =>
        (filter === 'all' || o.status === filter) &&
        (!q ||
          [String(o.number), o.card, o.customer, o.channel, tables.find((t) => t.id === o.table)?.name].some(
            (v) =>
              String(v || '')
                .toLocaleLowerCase('pt-BR')
                .includes(q),
          )),
    )
    .sort((a, b) => b.number - a.number);
}
// Data ISO (aaaa-mm-dd) para exibição em pt-BR (dd/mm/aaaa); valores fora do formato voltam como vieram.
export function brDate(value) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(value ?? ''));
  return m ? m[3] + '/' + m[2] + '/' + m[1] : String(value ?? '');
}
