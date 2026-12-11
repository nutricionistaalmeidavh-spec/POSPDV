import { $, load, act, feedback, metric, button, locked, money, escape } from './ui.js';
import { patchHTML, reconcileRows, setText, setFlag, syncOptions } from './dom-patch.js';
import { cents } from './ui-model.js';
import { installSpreadsheets } from './spreadsheets.js';
let fotoAtual = '';
let snapshot,
  editing = null;
const PAGE_SIZE = 100;
let page = 0,
  indexedProducts = null,
  productIndex = [],
  byCode = new Map(),
  searchTimer;
function indexProducts() {
  if (indexedProducts === snapshot.products) return;
  indexedProducts = snapshot.products;
  byCode = new Map(indexedProducts.map((p) => [p.code, p]));
  productIndex = indexedProducts.map((p) => ({
    p,
    text: (p.name + ' ' + p.code + ' ' + (p.variantName || '') + ' ' + (p.variantOf || '')).toLowerCase(),
  }));
  patchHTML(
    $('metrics'),
    metric('Produtos cadastrados', indexedProducts.length) +
      metric('Ativos', indexedProducts.filter((p) => p.active).length) +
      metric('Combos', indexedProducts.filter((p) => p.components.length).length, true) +
      metric('Com adicionais', indexedProducts.filter((p) => p.groups.length).length),
  );
}
const form = $('form');
function updateQuantityStep() {
  form.elements.stockQty.step = form.elements.saleUnit.value === 'kg' ? '0.001' : '1';
}
form.elements.saleUnit.onchange = updateQuantityStep;
form.addEventListener(
  'invalid',
  (e) => {
    const details = e.target.closest('details');
    if (details) details.open = true;
  },
  true,
);
function addOption(parent, a = { id: crypto.randomUUID(), name: '', price: 0 }) {
  const row = document.createElement('div');
  row.className = 'optionline';
  row.dataset.id = a.id;
  row.innerHTML =
    '<label class="field">Opção<input class="opt-name" required maxlength="120" value="' +
    escape(a.name) +
    '"></label><label class="field">Adicional (R$)<input class="opt-price" type="number" min="0" max="100000" step=".01" required value="' +
    (a.price / 100).toFixed(2) +
    '"></label>';
  row.append(button('Remover', () => row.remove(), 'danger'));
  parent.append(row);
}
function addGroup(g = { name: '', min: 0, max: 1, options: [] }) {
  const el = document.createElement('section');
  el.className = 'group';
  el.innerHTML =
    '<div class="formrow"><label class="field">Nome do grupo<input class="group-name" required maxlength="120" value="' +
    escape(g.name) +
    '"></label><label class="field">Mín.<input class="group-min" type="number" min="0" max="20" required value="' +
    g.min +
    '"></label><label class="field">Máx.<input class="group-max" type="number" min="0" max="20" required value="' +
    g.max +
    '"></label></div><div class="options"></div><div class="actions"></div>';
  const opts = el.querySelector('.options'),
    actions = el.querySelector('.actions');
  g.options.forEach((a) => addOption(opts, a));
  if (!g.options.length) addOption(opts);
  actions.append(
    button('+ Opção', () => addOption(opts)),
    button('Excluir grupo', () => el.remove(), 'danger'),
  );
  $('groups').append(el);
}
function addComponent(c = { code: '', qty: 1 }) {
  const row = document.createElement('div');
  row.className = 'componentline';
  const items = snapshot.products.filter((p) => p.active && !p.components.length && p.code !== editing);
  const select = document.createElement('select');
  select.className = 'comp-code';
  select.required = true;
  select.setAttribute('aria-label', 'Produto do combo');
  select.add(new Option('Selecione um produto', ''));
  items.forEach((p) => select.add(new Option(p.name + ' (' + p.code + ')', p.code)));
  if (c.code && !items.some((p) => p.code === c.code))
    select.add(new Option(c.code + ' (indisponível)', c.code));
  select.value = c.code;
  const qty = document.createElement('input');
  qty.className = 'comp-qty';
  qty.type = 'number';
  qty.min = 1;
  qty.max = 100;
  qty.required = true;
  qty.value = c.qty;
  qty.setAttribute('aria-label', 'Quantidade do componente');
  row.append(
    select,
    qty,
    button('Remover', () => row.remove(), 'danger'),
  );
  $('components').append(row);
}
function edit(p) {
  editing = p?.code || null;
  setFoto(p?.image || '');
  HTMLFormElement.prototype.reset.call(form);
  form.elements.code.readOnly = !!p;
  for (const k of ['code', 'name', 'station'])
    form.elements[k].value = p?.[k] ?? (k === 'station' ? 'Chapa' : '');
  form.elements.price.value = p ? (p.price / 100).toFixed(2) : '';
  form.elements.active.value = String(p?.active ?? true);
  form.elements.saleUnit.value = p?.saleUnit || 'un';
  form.elements.shelfLifeDays.value = p?.shelfLifeDays ?? 0;
  form.elements.stockQty.value = p?.stockQty ?? '';
  syncOptions(
    form.elements.variantOf,
    [
      ['', 'Sem produto base'],
      ...snapshot.products
        .filter((x) => x.code !== p?.code && !x.variantOf)
        .map((x) => [x.code, x.name + ' (' + x.code + ')']),
    ],
    p?.variantOf || '',
  );
  form.elements.variantName.value = p?.variantName || '';
  updateQuantityStep();
  $('groups').replaceChildren();
  $('components').replaceChildren();
  p?.groups.forEach(addGroup);
  p?.components.forEach(addComponent);
  $('advanced').open = false;
  $('editor-title').textContent = p ? 'Editar ' + p.name : 'Novo produto';
  render();
}
function render() {
  if (!snapshot) return;
  indexProducts();
  const q = $('search').value.toLowerCase(),
    type = $('filter').value;
  const filtered = productIndex.filter(
    ({ p, text }) =>
      text.includes(q) &&
      (type === 'all' ||
        (type === 'simple' && !p.components.length) ||
        (type === 'combo' && p.components.length) ||
        (type === 'inactive' && !p.active)),
  );
  const pages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  page = Math.min(Math.max(0, page), pages - 1);
  const start = page * PAGE_SIZE;
  const visible = filtered.slice(start, start + PAGE_SIZE).map(({ p }) => p);
  reconcileRows(
    $('products'),
    visible,
    (p) => p.code,
    (p) =>
      JSON.stringify([
        p.code,
        p.name,
        p.variantOf,
        p.variantName,
        byCode.get(p.variantOf)?.name,
        p.components.length,
        p.groups.length,
        p.station,
        p.price,
        p.active,
        p.code === editing,
      ]),
    (p) => {
      const tr = document.createElement('tr');
      tr.classList.toggle('selected', p.code === editing);
      tr.innerHTML =
        '<td>' +
        escape(p.code) +
        '</td><td><b>' +
        escape(p.name) +
        '</b><br><span class="muted">' +
        (p.variantOf
          ? 'Variante: ' +
            escape(p.variantName) +
            ' · ' +
            escape(byCode.get(p.variantOf)?.name || p.variantOf)
          : p.components.length
            ? 'Combo'
            : 'Produto') +
        ' · ' +
        p.groups.length +
        ' grupo(s)</span></td><td>' +
        escape(p.station) +
        '</td><td>' +
        money(p.price) +
        '</td><td><span class="tag ' +
        (p.active ? 'free' : 'cancelled') +
        '">' +
        (p.active ? 'Ativo' : 'Inativo') +
        '</span></td>';
      const td = document.createElement('td');
      td.append(button('Editar', () => edit(byCode.get(p.code))));
      tr.append(td);
      return tr;
    },
  );
  setFlag($('empty'), 'hidden', !!filtered.length);
  setFlag($('catalog-pages'), 'hidden', pages <= 1);
  setFlag($('catalog-prev'), 'disabled', page === 0);
  setFlag($('catalog-next'), 'disabled', page === pages - 1);
  setText(
    $('catalog-range'),
    (filtered.length ? start + 1 : 0) +
      '–' +
      Math.min(start + PAGE_SIZE, filtered.length) +
      ' de ' +
      filtered.length,
  );
}
form.onsubmit = locked(async (e) => {
  e.preventDefault();
  const v = new FormData(form);
  const groups = [...$('groups').children].map((g) => ({
    name: g.querySelector('.group-name').value,
    min: Number(g.querySelector('.group-min').value),
    max: Number(g.querySelector('.group-max').value),
    options: [...g.querySelectorAll('.optionline')].map((a) => ({
      id: a.dataset.id,
      name: a.querySelector('.opt-name').value,
      price: cents(a.querySelector('.opt-price').value),
    })),
  }));
  const components = [...$('components').children].map((c) => ({
    code: c.querySelector('.comp-code').value,
    qty: Number(c.querySelector('.comp-qty').value),
  }));
  const code = v.get('code').trim();
  if (!snapshot) throw Error('Aguarde o carregamento do catálogo');
  if (code && !editing && snapshot.products.some((p) => p.code === code))
    throw Error('Código já cadastrado. Use Editar.');
  const saved = await act('product.save', {
    code,
    create: !editing,
    stockQty: Number(v.get('stockQty')),
    name: v.get('name'),
    price: cents(v.get('price')),
    station: v.get('station'),
    saleUnit: v.get('saleUnit'),
    variantOf: v.get('variantOf'),
    variantName: v.get('variantName'),
    shelfLifeDays: Number(v.get('shelfLifeDays')),
    image: fotoAtual,
    active: v.get('active') === 'true',
    groups,
    components,
  });
  snapshot = await load('catalog');
  indexProducts();
  const savedIndex = productIndex.findIndex(
    ({ p, text }) => p.code === saved.code && text.includes($('search').value.toLowerCase()),
  );
  if (savedIndex >= 0 && $('filter').value === 'all') page = Math.floor(savedIndex / PAGE_SIZE);
  edit(byCode.get(saved.code));
  feedback(saved.active ? 'Produto disponível no cardápio.' : 'Produto salvo como inativo.');
});
$('new').onclick = $('reset-product').onclick = () => edit(null);
$('add-group').onclick = () => addGroup();
$('add-component').onclick = () => {
  if (snapshot) addComponent();
};
$('search').oninput = () => {
  clearTimeout(searchTimer);
  page = 0;
  searchTimer = setTimeout(render, 80);
};
$('filter').onchange = () => {
  page = 0;
  render();
};
$('catalog-prev').onclick = () => {
  page--;
  render();
};
$('catalog-next').onclick = () => {
  page++;
  render();
};
load('catalog')
  .then((s) => {
    snapshot = s;
    $('spreadsheet-open').hidden = s.actor?.role !== 'admin';
    render();
  })
  .catch((e) => feedback(e.message, true));

installSpreadsheets('products', async () => {
  snapshot = await load('catalog');
  edit(null);
});

function setFoto(src) {
  fotoAtual = src || '';
  const el = document.getElementById('foto-prev');
  if (!el) return;
  el.style.backgroundImage = fotoAtual ? 'url(' + fotoAtual + ')' : '';
  el.textContent = fotoAtual ? '' : 'Sem foto';
}
document.getElementById('foto-input')?.addEventListener('change', async (e) => {
  const f = e.target.files[0];
  e.target.value = '';
  if (!f) return;
  try {
    const img = await createImageBitmap(f);
    const k = Math.min(1, 640 / Math.max(img.width, img.height));
    const c = document.createElement('canvas');
    c.width = Math.round(img.width * k);
    c.height = Math.round(img.height * k);
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    let q = 0.85,
      url = c.toDataURL('image/jpeg', q);
    while (url.length > 380000 && q > 0.4) {
      q -= 0.1;
      url = c.toDataURL('image/jpeg', q);
    }
    while (url.length > 380000 && c.width > 1 && c.height > 1) {
      const copy = document.createElement('canvas');
      copy.width = Math.max(1, Math.floor(c.width * 0.75));
      copy.height = Math.max(1, Math.floor(c.height * 0.75));
      copy.getContext('2d').drawImage(c, 0, 0, copy.width, copy.height);
      c.width = copy.width;
      c.height = copy.height;
      c.getContext('2d').drawImage(copy, 0, 0);
      url = c.toDataURL('image/jpeg', 0.7);
    }
    img.close();
    if (url.length > 380000) throw Error('Foto muito grande');
    setFoto(url);
  } catch {
    feedback('Não foi possível ler a imagem.', true);
  }
});
document.getElementById('foto-remover')?.addEventListener('click', () => setFoto(''));
