import { $, load, act, feedback, metric, button, locked, money, escape } from './ui.js';
import { queryProducts } from './api.js';
import { productSelect } from './product-select.js';
import { patchHTML, setText, setFlag } from './dom-patch.js';
let snapshot,
  page = 0,
  seq = 0,
  timer,
  selectionSeq = 0,
  picker;
async function target(code, desired = '') {
  const id = ++selectionSeq;
  const p = code ? (await queryProducts({ codes: [code] })).products[0] : null;
  if (id !== selectionSeq) return;
  const select = $('recipe-code');
  select.replaceChildren(new Option('Selecione', ''));
  if (p) {
    if (!p.components.length) select.add(new Option(p.name, p.code));
    for (const g of p.groups)
      for (const o of g.options) select.add(new Option(p.name + ' / ' + o.name, p.code + '::' + o.id));
  }
  if (desired && [...select.options].some((o) => o.value === desired)) select.value = desired;
  else if (select.options.length > 1) select.selectedIndex = 1;
  edit();
}
async function refresh(code) {
  snapshot = await load('recipes');
  picker ??= productSelect($('recipe-target'), {
    onChange: (_, code) => {
      if ($('recipe-code').value.split('::')[0] !== code)
        target(code).catch((e) => feedback(e.message, true));
    },
    error: (e) => feedback(e.message, true),
  });
  if (code) {
    await picker.select(code.split('::')[0]);
    await target(code.split('::')[0], code);
  } else {
    await picker.refresh();
    edit();
  }
  await render();
}
async function render() {
  const id = ++seq;
  const result = await queryProducts({ q: $('recipe-search').value, page, cost: true });
  if (id !== seq) return;
  page = result.page;
  const m = result.metrics;
  patchHTML(
    $('metrics'),
    metric('Produtos', m.total) +
      metric('Fichas cadastradas', snapshot.recipes.length, true) +
      metric('Sem ficha base', m.withoutRecipe) +
      metric('Ingredientes', snapshot.ingredients.length),
  );
  patchHTML(
    $('products'),
    result.products
      .map(
        (x) =>
          '<tr data-product="' +
          escape(x.code) +
          '"><td>' +
          escape(x.name) +
          '</td><td>' +
          money(x.price) +
          '</td><td>' +
          (x.costKnown ? money(x.cost) : 'Não configurado') +
          '</td><td>' +
          (x.costKnown && x.price ? ((x.cost / x.price) * 100).toFixed(1) + '%' : '—') +
          '</td><td>' +
          (!x.componentCount
            ? '<button class="btn" data-edit="' + escape(x.code) + '">Editar</button>'
            : 'Componentes') +
          '</td></tr>',
      )
      .join(''),
  );
  setText($('recipe-range'), page + 1 + ' / ' + Math.max(1, Math.ceil(result.total / 100)));
  setFlag($('recipe-prev'), 'disabled', page === 0);
  setFlag($('recipe-next'), 'disabled', (page + 1) * 100 >= result.total);
}
const redraw = () => render().catch((e) => feedback(e.message, true));
$('recipe-search').oninput = () => {
  clearTimeout(timer);
  page = 0;
  timer = setTimeout(redraw, 80);
};
$('recipe-prev').onclick = () => {
  page--;
  redraw();
};
$('recipe-next').onclick = () => {
  page++;
  redraw();
};
$('products').onclick = locked(async (e) => {
  const b = e.target.closest('[data-edit]');
  if (!b) return;
  await picker.select(b.dataset.edit);
  await target(b.dataset.edit, b.dataset.edit);
});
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
