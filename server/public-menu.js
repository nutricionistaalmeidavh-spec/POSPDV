const esc = (v) =>
  String(v ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  );
const money = (v) => (v / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
export function publicMenu(s, tableId) {
  const table = tableId ? s.tables.find((t) => t.id === tableId) : null;
  const name = s.settings.business?.name || 'Cardápio';
  const rows = s.products
    .filter((p) => p.active)
    .map(
      (p) =>
        '<article><h2>' +
        esc(p.name) +
        '</h2><p>' +
        esc(p.variantName || '') +
        '</p><strong>' +
        esc(money(p.price)) +
        (p.saleUnit === 'kg' ? '/kg' : '') +
        '</strong>' +
        (p.groups || [])
          .map(
            (g) =>
              '<p>' +
              esc(g.name) +
              ': ' +
              g.options.map((o) => esc(o.name) + ' (+' + esc(money(o.price)) + ')').join(', ') +
              '</p>',
          )
          .join('') +
        '</article>',
    )
    .join('');
  return (
    '<!doctype html><html lang="pt-BR"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>' +
    esc(name) +
    '</title><style>body{font:16px system-ui;max-width:800px;margin:auto;padding:20px;background:#f7f7f8;color:#202124}article{padding:16px;background:white;border:1px solid #ddd;border-radius:12px;margin:12px 0}h2{font-size:19px;margin:0}strong{color:#9b3414}p{margin:8px 0}</style><h1>' +
    esc(name) +
    '</h1><p>' +
    (table ? esc(table.name) + ' · ' : '') +
    'Cardápio para consulta. Faça seu pedido com o garçom.</p>' +
    rows +
    '</html>'
  );
}
