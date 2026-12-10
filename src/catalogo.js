import { $, load, act, feedback, metric, button, locked, money, escape } from './ui.js';
import { cents } from './ui-model.js';
let fotoAtual = '';
let snapshot,
  editing = null;
const form = $('form');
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
  form.reset();
  form.elements.code.readOnly = !!p;
  for (const k of ['code', 'name', 'station'])
    form.elements[k].value = p?.[k] ?? (k === 'station' ? 'Chapa' : '');
  form.elements.price.value = p ? (p.price / 100).toFixed(2) : '';
  form.elements.active.value = String(p?.active ?? true);
  form.elements.saleUnit.value = p?.saleUnit || 'un';
  form.elements.shelfLifeDays.value = p?.shelfLifeDays ?? 0;
  $('groups').replaceChildren();
  $('components').replaceChildren();
  p?.groups.forEach(addGroup);
  p?.components.forEach(addComponent);
  $('editor-title').textContent = p ? 'Editar ' + p.name : 'Novo produto';
  render();
}
function render() {
  if (!snapshot) return;
  const ps = snapshot.products;
  $('metrics').innerHTML =
    metric('Produtos cadastrados', ps.length) +
    metric('Ativos', ps.filter((p) => p.active).length) +
    metric('Combos', ps.filter((p) => p.components.length).length, true) +
    metric('Com adicionais', ps.filter((p) => p.groups.length).length);
  const q = $('search').value.toLowerCase(),
    type = $('filter').value;
  const filtered = ps.filter(
    (p) =>
      (p.name + ' ' + p.code).toLowerCase().includes(q) &&
      (type === 'all' ||
        (type === 'simple' && !p.components.length) ||
        (type === 'combo' && p.components.length) ||
        (type === 'inactive' && !p.active)),
  );
  $('products').replaceChildren();
  for (const p of filtered) {
    const tr = document.createElement('tr');
    tr.classList.toggle('selected', p.code === editing);
    tr.innerHTML =
      '<td>' +
      escape(p.code) +
      '</td><td><b>' +
      escape(p.name) +
      '</b><br><span class="muted">' +
      (p.components.length ? 'Combo' : 'Produto') +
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
    td.append(button('Editar', () => edit(p)));
    tr.append(td);
    $('products').append(tr);
  }
  $('empty').hidden = !!filtered.length;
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
  if (!editing && snapshot.products.some((p) => p.code === code))
    throw Error('Código já cadastrado. Use Editar.');
  await act('product.save', {
    code,
    name: v.get('name'),
    price: cents(v.get('price')),
    station: v.get('station'),
    saleUnit: v.get('saleUnit'),
    shelfLifeDays: Number(v.get('shelfLifeDays')),
    image: fotoAtual,
    active: v.get('active') === 'true',
    groups,
    components,
  });
  snapshot = await load();
  edit(snapshot.products.find((p) => p.code === code));
  feedback('Produto salvo com sucesso.');
});
$('new').onclick = $('reset').onclick = () => edit(null);
$('add-group').onclick = () => addGroup();
$('add-component').onclick = () => {
  if (snapshot) addComponent();
};
$('search').oninput = $('filter').onchange = render;
load()
  .then((s) => {
    snapshot = s;
    render();
  })
  .catch((e) => feedback(e.message, true));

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
    const k = Math.min(1, 480 / Math.max(img.width, img.height));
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
    setFoto(url);
  } catch {
    feedback('Não foi possível ler a imagem.', true);
  }
});
document.getElementById('foto-remover')?.addEventListener('click', () => setFoto(''));
