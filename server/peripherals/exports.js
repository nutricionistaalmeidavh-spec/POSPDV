// Fixed-width catalog exports adapted from PDVNexus balanca module (Toledo MGV / Urano Integra).
const numeric = (v, len) => {
  const s = String(v);
  if (!/^\d+$/.test(s) || s.length > len) throw Error('Campo numérico excede ' + len + ' dígitos: ' + s);
  return s.padStart(len, '0');
};
const name = (v, len) =>
  String(v)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^\x20-\x7e]/g, ' ')
    .slice(0, len)
    .padEnd(len, ' ');
export function scaleExport(products, brand) {
  const records = products.filter((p) => p.active && p.saleUnit === 'kg');
  if (!records.length) throw Error('Nenhum produto pesável ativo');
  return (
    records
      .map((p) =>
        brand === 'toledo'
          ? [
              p.saleUnit === 'kg' ? '0' : '1',
              numeric(p.code, 6),
              numeric(p.price, 6),
              numeric(p.shelfLifeDays || 0, 3),
              name(p.name, 25),
            ].join('')
          : [numeric(p.code, 6), p.saleUnit === 'kg' ? '0' : '1', name(p.name, 30), numeric(p.price, 9)].join(
              '',
            ),
      )
      .join('\r\n') + '\r\n'
  );
}
