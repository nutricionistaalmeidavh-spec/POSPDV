import { $, load, act, feedback, metric, button, locked, escape, livePage, money } from './ui.js';
import { cents } from './ui-model.js';
import { printLabels } from './labels.js';
let snapshot,
  selected = null;
const qty = (n) => (n / 1000).toLocaleString('pt-BR', { maximumFractionDigits: 3 }),
  date = (v) => v.split('-').reverse().join('/'),
  today = () =>
    new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Sao_Paulo',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date()),
  track = (b) => b.tracking || 'L' + b.id.replaceAll('-', '').slice(0, 12).toUpperCase();
const ing = (code) => snapshot.ingredients.find((i) => i.code === code);
const status = (b) =>
  b.qty === 0
    ? 'empty'
    : b.expires < today()
      ? 'expired'
      : (Date.parse(b.expires) - Date.parse(today())) / 86400000 <= 7
        ? 'soon'
        : 'valid';
const labels = { empty: 'Esgotado', expired: 'Vencido', soon: 'Vence em breve', valid: 'Válido' };
async function refresh(force = false) {
  snapshot = await load('lots', force);
  render();
}
function render() {
  const bs = snapshot.batches || [],
    q = $('search').value.trim().toLowerCase(),
    filter = $('status-filter').value;
  $('metrics').innerHTML =
    metric('Lotes ativos', bs.filter((b) => b.qty > 0).length) +
    metric('Vencidos', bs.filter((b) => status(b) === 'expired').length, true) +
    metric('Vencem em 7 dias', bs.filter((b) => status(b) === 'soon').length) +
    metric('Valor rastreado', money(bs.reduce((n, b) => n + Math.round((b.qty * b.cost) / 1000), 0)));
  const rows = bs
    .filter(
      (b) =>
        (b.lot + ' ' + b.code + ' ' + track(b) + ' ' + (ing(b.code)?.name || '')).toLowerCase().includes(q) &&
        (!filter || status(b) === filter),
    )
    .sort((a, b) => a.expires.localeCompare(b.expires));
  $('lots').replaceChildren();
  for (const b of rows) {
    const tr = document.createElement('tr');
    tr.classList.toggle('selected', b.id === selected);
    tr.innerHTML =
      '<td><b>' +
      escape(ing(b.code)?.name || b.code) +
      '</b><br><small>' +
      escape(b.lot) +
      '</small></td><td>' +
      date(b.manufactured) +
      '</td><td>' +
      date(b.expires) +
      '</td><td>' +
      qty(b.qty) +
      ' ' +
      escape(ing(b.code)?.unit || '') +
      '</td><td><span class="tag ' +
      (status(b) === 'expired' ? 'occupied' : 'free') +
      '">' +
      labels[status(b)] +
      '</span></td>';
    const td = document.createElement('td');
    td.append(
      button('Ver', () => {
        selected = b.id;
        render();
      }),
    );
    tr.append(td);
    $('lots').append(tr);
  }
  $('empty').hidden = !!rows.length;
  detail(bs.find((b) => b.id === selected));
}
function detail(b) {
  const d = $('detail');
  if (!b) {
    d.innerHTML = '<p class="empty">Selecione um lote.</p>';
    return;
  }
  d.innerHTML =
    '<h2>' +
    escape(ing(b.code)?.name || b.code) +
    '</h2><p>' +
    escape(b.lot) +
    ' · ' +
    escape(track(b)) +
    '</p><div class="summary-total">Saldo <strong>' +
    qty(b.qty) +
    ' ' +
    escape(ing(b.code)?.unit || '') +
    '</strong></div><div class="detail-line">Fabricação <b>' +
    date(b.manufactured) +
    '</b></div><div class="detail-line">Validade <b>' +
    date(b.expires) +
    '</b></div><div class="detail-line">Status <b>' +
    labels[status(b)] +
    '</b></div><div class="detail-line">Custo unitário <b>' +
    money(b.cost) +
    '</b></div>';
  const a = document.createElement('div');
  a.className = 'actions';
  a.append(button('Imprimir etiqueta', () => $('label-dialog').showModal(), 'primary'));
  if (b.qty)
    a.append(
      button(
        'Descartar',
        () => {
          $('discard-form').reset();
          $('discard-form').elements.qty.max = b.qty / 1000;
          $('discard-form').elements.qty.value = b.qty / 1000;
          $('discard-dialog').showModal();
        },
        'danger',
      ),
    );
  d.append(a);
  const history = document.createElement('div');
  history.innerHTML =
    '<h3>Consumo rastreado</h3>' +
    snapshot.movements
      .filter((m) => m.allocations?.some((x) => x.id === b.id) || m.batchId === b.id)
      .slice(-20)
      .reverse()
      .map(
        (m) =>
          '<div class="detail-line"><span>' +
          escape(m.reason) +
          '</span><b>' +
          new Date(m.at).toLocaleDateString('pt-BR') +
          '</b></div>',
      )
      .join('');
  d.append(history);
}
$('new').onclick = () => {
  const f = $('receive-form');
  f.reset();
  f.elements.code.replaceChildren(
    new Option('Selecione', ''),
    ...snapshot.ingredients.map((i) => new Option(i.name + ' (' + i.unit + ')', i.code)),
  );
  f.elements.manufactured.value = today();
  $('receive-dialog').showModal();
};
$('receive-form').elements.code.onchange = (e) => {
  const i = ing(e.target.value);
  if (i) $('receive-form').elements.cost.value = (i.cost / 100).toFixed(2);
};
$('receive-form').onsubmit = locked(async (e) => {
  const v = Object.fromEntries(new FormData(e.target));
  const b = await act('batch.receive', { ...v, qty: Math.round(Number(v.qty) * 1000), cost: cents(v.cost) });
  selected = b.id;
  $('receive-dialog').close();
  await refresh();
  feedback('Entrada de lote registrada.');
});
$('discard-form').onsubmit = locked(async (e) => {
  const v = new FormData(e.target);
  await act('batch.discard', {
    id: selected,
    qty: Math.round(Number(v.get('qty')) * 1000),
    reason: v.get('reason'),
  });
  $('discard-dialog').close();
  await refresh();
  feedback('Descarte registrado.');
});
$('label-form').onsubmit = (e) => {
  e.preventDefault();
  try {
    const b = snapshot.batches.find((x) => x.id === selected),
      i = ing(b.code),
      v = new FormData(e.target);
    printLabels({
      name: i?.name || b.code,
      code: track(b),
      lines: [
        'Lote: ' + b.lot,
        'Fabricado: ' + date(b.manufactured),
        'Validade: ' + date(b.expires),
        'Saldo: ' + qty(b.qty) + ' ' + (i?.unit || ''),
      ],
      width: Number(v.get('width')),
      height: Number(v.get('height')),
      copies: Number(v.get('copies')),
    });
    $('label-dialog').close();
  } catch (err) {
    feedback(err.message, true);
  }
};
for (const k of ['receive', 'discard', 'label']) $('close-' + k).onclick = () => $(k + '-dialog').close();
$('search').oninput = $('status-filter').onchange = render;
livePage(refresh, () => true, ['ingredients', 'movements', 'batches']);
