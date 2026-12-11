import { renderLogistics } from './stock-logistics-ui.js';
import { livePage, $, load, act, feedback, metric, button, locked, money, escape } from './ui.js';
import { cents } from './ui-model.js';
import { installSpreadsheets } from './spreadsheets.js';
let snapshot,
  selected = null,
  editCode = null,
  moveCode = null,
  tab = 'stock';
const qty = (n) => (n / 1000).toLocaleString('pt-BR', { maximumFractionDigits: 3 });
const milli = (v) => {
  const n = Number(v) * 1000;
  if (!Number.isFinite(n) || Math.abs(n - Math.round(n)) > 1e-7 || n < 0) throw Error('Quantidade inválida');
  return Math.round(n);
};
const kinds = { purchase: 'Compra', out: 'Saída', waste: 'Perda', adjust: 'Ajuste', sale: 'Produção' };
async function refresh(force = false) {
  snapshot = await load('stock', force);
  const value = $('category').value;
  const categories = [...new Set(snapshot.ingredients.map((i) => i.category))];
  $('category').replaceChildren(
    new Option('Todas as categorias', ''),
    ...categories.map((c) => new Option(c, c)),
  );
  $('category').value = categories.includes(value) ? value : '';
  render();
}
function render() {
  if (!snapshot) return;
  const ing = snapshot.ingredients,
    q = $('search').value.toLowerCase(),
    cat = $('category').value,
    filtered = ing.filter(
      (i) =>
        (i.code + ' ' + i.name + ' ' + i.supplier).toLowerCase().includes(q) && (!cat || i.category === cat),
    );
  const low = ing.filter((i) => i.qty < i.min);
  $('metrics').innerHTML =
    metric('Ingredientes', ing.length) +
    metric('Baixo estoque', low.length, true) +
    metric(
      'Reposição estimada',
      money(low.reduce((s, i) => s + Math.round(((i.min - i.qty) * i.cost) / 1000), 0)),
    ) +
    metric('Valor em estoque', money(ing.reduce((s, i) => s + Math.round((i.qty * i.cost) / 1000), 0)));
  $('stock-table').hidden = tab !== 'stock';
  $('moves-table').hidden = tab !== 'moves';
  $('tab-stock').classList.toggle('active', tab === 'stock');
  $('tab-moves').classList.toggle('active', tab === 'moves');
  $('stock').replaceChildren();
  for (const i of filtered) {
    const tr = document.createElement('tr');
    tr.classList.toggle('selected', selected === i.code);
    tr.innerHTML =
      '<td><b>' +
      escape(i.name) +
      '</b><br><small>' +
      escape(i.code) +
      '</small></td><td>' +
      escape(i.category) +
      '</td><td>' +
      qty(i.qty) +
      ' ' +
      escape(i.unit) +
      '</td><td>' +
      qty(i.min) +
      '</td><td><span class="tag ' +
      (i.qty < i.min ? 'occupied' : 'free') +
      '">' +
      (i.qty < i.min ? 'Baixo estoque' : 'OK') +
      '</span></td>';
    const td = document.createElement('td');
    td.append(
      button('Ver', () => {
        selected = i.code;
        render();
      }),
    );
    tr.append(td);
    $('stock').append(tr);
  }
  const codes = new Set(filtered.map((i) => i.code)),
    ms = snapshot.movements
      .filter((m) => codes.has(m.code))
      .slice()
      .reverse();
  $('moves').innerHTML = ms
    .map(
      (m) =>
        '<tr><td>' +
        new Date(m.at).toLocaleString('pt-BR') +
        '</td><td>' +
        escape(ing.find((i) => i.code === m.code)?.name || m.code) +
        '</td><td>' +
        escape(kinds[m.kind] || m.kind) +
        '</td><td>' +
        qty(m.delta) +
        '</td><td>' +
        escape(m.reason) +
        '</td></tr>',
    )
    .join('');
  $('empty').hidden = !!(tab === 'stock' ? filtered.length : ms.length);
  detail(ing.find((i) => i.code === selected));
  renderLogistics($('stock-logistics'), snapshot, refresh);
}
function detail(i) {
  const d = $('details');
  if (!i) {
    d.innerHTML = '<p class="empty">Selecione um ingrediente.</p>';
    return;
  }
  d.innerHTML =
    '<h2>' +
    escape(i.name) +
    '</h2><p class="muted">' +
    escape(i.code) +
    ' · ' +
    escape(i.category) +
    '</p><div class="summary-total">Saldo <strong>' +
    qty(i.qty) +
    ' ' +
    escape(i.unit) +
    '</strong></div><div class="detail-line">Estoque mínimo <b>' +
    qty(i.min) +
    '</b></div><div class="detail-line">Reposição sugerida <b>' +
    qty(Math.max(0, i.min - i.qty)) +
    '</b></div><div class="detail-line">Custo médio <b>' +
    money(i.cost) +
    '/' +
    escape(i.unit) +
    '</b></div><div class="detail-line">Fornecedor <b>' +
    escape(i.supplier || 'Não informado') +
    '</b></div>';
  const a = document.createElement('div');
  a.className = 'actions';
  a.style.marginTop = '14px';
  a.append(
    button('Registrar entrada', () => move(i, 'purchase'), 'primary'),
    button('Movimentar', () => move(i, 'out')),
    button('Registrar perda', () => move(i, 'waste'), 'danger'),
    button('Ajustar saldo', () => move(i, 'adjust')),
    button('Editar', () => editor(i)),
  );
  d.append(a);
}
function editor(i) {
  editCode = i?.code || null;
  const f = $('ingredient-form');
  f.reset();
  for (const k of ['code', 'name', 'category', 'supplier', 'unit']) if (i) f.elements[k].value = i[k];
  f.elements.code.readOnly = !!i;
  f.elements.unit.disabled = !!i;
  f.elements.cost.readOnly = !!i;
  if (i) {
    f.elements.min.value = i.min / 1000;
    f.elements.cost.value = i.cost / 100;
  }
  $('ingredient-dialog').showModal();
}
function move(i, kind) {
  moveCode = i.code;
  const f = $('move-form');
  f.reset();
  f.elements.kind.value = kind;
  f.elements.qty.value = kind === 'adjust' ? i.qty / 1000 : '';
  f.elements.cost.value = i.cost / 100;
  $('move-title').textContent = 'Movimentar ' + i.name;
  costField();
  $('move-dialog').showModal();
}
function costField() {
  const f = $('move-form');
  $('cost-field').hidden = f.elements.kind.value !== 'purchase';
  f.elements.cost.disabled = f.elements.kind.value !== 'purchase';
}
$('ingredient-form').onsubmit = locked(async (e) => {
  const v = new FormData(e.target),
    code = v.get('code').trim();
  if (!editCode && snapshot.ingredients.some((i) => i.code === code)) throw Error('Código já cadastrado');
  await act('ingredient.save', {
    code,
    name: v.get('name'),
    category: v.get('category'),
    supplier: v.get('supplier'),
    unit: editCode ? snapshot.ingredients.find((i) => i.code === editCode).unit : v.get('unit'),
    min: milli(v.get('min')),
    cost: cents(v.get('cost')),
  });
  selected = code;
  $('ingredient-dialog').close();
  await refresh();
  feedback('Ingrediente salvo.');
});
$('move-form').onsubmit = locked(async (e) => {
  const v = new FormData(e.target);
  await act('stock.move', {
    code: moveCode,
    kind: v.get('kind'),
    qty: milli(v.get('qty')),
    cost: v.has('cost') ? cents(v.get('cost')) : 0,
    reason: v.get('reason'),
  });
  $('move-dialog').close();
  await refresh();
  feedback('Movimentação registrada.');
});
$('move-form').elements.kind.onchange = costField;
$('ingredient-close').onclick = () => $('ingredient-dialog').close();
$('move-close').onclick = () => $('move-dialog').close();
$('new').onclick = () => editor(null);
$('search').oninput = $('category').onchange = render;
$('tab-stock').onclick = () => {
  tab = 'stock';
  render();
};
$('tab-moves').onclick = () => {
  tab = 'moves';
  render();
};
installSpreadsheets('ingredients', refresh);
livePage(refresh, () => true, [
  'ingredients',
  'movements',
  'stockLocations',
  'stockBins',
  'stockReservations',
  'stockTransfers',
  'suppliers',
  'purchases',
]);
