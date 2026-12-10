import { $, load, act, feedback, metric, button, locked, money, escape } from './ui.js';
let snapshot;
async function refresh(code) {
  snapshot = await load();
  const s = $('recipe-code');
  s.replaceChildren(new Option('Selecione', ''));
  for (const p of snapshot.products) {
    if (!p.components.length) s.add(new Option(p.name, p.code));
    for (const g of p.groups)
      for (const o of g.options) s.add(new Option(p.name + ' / ' + o.name, p.code + '::' + o.id));
  }
  if (code) s.value = code;
  render();
  edit();
}
function render() {
  const p = snapshot.products;
  $('metrics').innerHTML =
    metric('Produtos', p.length) +
    metric('Fichas cadastradas', snapshot.recipes.length, true) +
    metric(
      'Sem ficha base',
      p.filter((x) => !x.components.length && !snapshot.recipes.some((r) => r.code === x.code)).length,
    ) +
    metric('Ingredientes', snapshot.ingredients.length);
  $('products').replaceChildren();
  for (const x of p) {
    const tr = document.createElement('tr'),
      cost = snapshot.costs[x.code] || 0,
      known = x.components.length
        ? x.components.every((c) => snapshot.recipes.some((r) => r.code === c.code))
        : snapshot.recipes.some((r) => r.code === x.code);
    tr.innerHTML =
      '<td>' +
      escape(x.name) +
      '</td><td>' +
      money(x.price) +
      '</td><td>' +
      (known ? money(cost) : 'Não configurado') +
      '</td><td>' +
      (known && x.price ? ((cost / x.price) * 100).toFixed(1) + '%' : '—') +
      '</td>';
    const td = document.createElement('td');
    if (!x.components.length)
      td.append(
        button('Editar', () => {
          $('recipe-code').value = x.code;
          edit();
        }),
      );
    else td.textContent = 'Componentes';
    tr.append(td);
    $('products').append(tr);
  }
}
function add(l = { code: '', qty: 1000 }) {
  const row = document.createElement('div');
  row.className = 'componentline';
  const select = document.createElement('select');
  select.required = true;
  select.setAttribute('aria-label', 'Ingrediente');
  select.add(new Option('Selecione', ''));
  snapshot.ingredients.forEach((i) => select.add(new Option(i.name + ' (' + i.unit + ')', i.code)));
  select.value = l.code;
  const qty = document.createElement('input');
  qty.type = 'number';
  qty.min = '.001';
  qty.step = '.001';
  qty.required = true;
  qty.value = l.qty / 1000;
  qty.setAttribute('aria-label', 'Quantidade');
  select.onchange = qty.oninput = estimate;
  row.append(
    select,
    qty,
    button(
      'Remover',
      () => {
        row.remove();
        estimate();
      },
      'danger',
    ),
  );
  $('ingredients').append(row);
  estimate();
}
function estimate() {
  const y = Number($('recipe-form').elements.yield.value);
  const cost = [...$('ingredients').children].reduce(
    (s, r) =>
      s +
      (snapshot.ingredients.find((i) => i.code === r.querySelector('select').value)?.cost || 0) *
        Number(r.querySelector('input').value),
    0,
  );
  $('estimate').textContent = y > 0 ? money(Math.round(cost / y)) : '—';
}
function edit() {
  const rec = snapshot.recipes.find((r) => r.code === $('recipe-code').value);
  $('ingredients').replaceChildren();
  $('recipe-form').elements.yield.value = rec?.yield || 1;
  rec?.items.forEach(add);
  estimate();
  let history = document.getElementById('recipe-history');
  if (!history) {
    history = document.createElement('section');
    history.id = 'recipe-history';
    history.className = 'panel';
    $('recipe-form').after(history);
  }
  history.replaceChildren();
  const heading = document.createElement('h3');
  heading.textContent = 'Histórico de versões · atual ' + (rec?.version || (rec ? 1 : '—'));
  history.append(heading);
  for (const r of (snapshot.recipeVersions || [])
    .filter((x) => x.code === $('recipe-code').value)
    .reverse()) {
    const row = document.createElement('div');
    row.className = 'detail-line';
    const label = document.createElement('span');
    label.textContent =
      'Versão ' +
      r.version +
      ' · ' +
      new Date(r.archivedAt).toLocaleString('pt-BR') +
      ' · rendimento ' +
      r.yield;
    row.append(
      label,
      button(
        'Restaurar como nova versão',
        locked(async () => {
          if (!confirm('Restaurar esta ficha sem apagar o histórico?')) return;
          await act('recipe.restore', { code: r.code, version: r.version });
          await refresh(r.code);
        }),
      ),
    );
    history.append(row);
  }
}
$('recipe-code').onchange = edit;
$('add').onclick = () => {
  if (snapshot) add();
};
$('recipe-form').elements.yield.oninput = estimate;
$('recipe-form').onsubmit = locked(async (e) => {
  const v = new FormData(e.target),
    items = [...$('ingredients').children].map((r) => ({
      code: r.querySelector('select').value,
      qty: Math.round(Number(r.querySelector('input').value) * 1000),
    }));
  await act('recipe.save', { code: v.get('code'), yield: Number(v.get('yield')), items });
  await refresh(v.get('code'));
  feedback('Ficha técnica salva.');
});
refresh().catch((e) => feedback(e.message, true));
