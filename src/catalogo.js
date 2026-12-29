import { $, load, act, feedback, metric, button, locked, money, escape } from './ui.js';
import { cents } from './ui-model.js';
import { toast } from './toast.js';
import { costGaps, directCost } from './profit-model.js';
import { installSpreadsheets } from './spreadsheets.js';
let fotoAtual = '';
let snapshot,
  editing = null;
const form = $('form');
function updateQuantityStep() {
  form.elements.stockQty.step = form.elements.saleUnit.value === 'kg' ? '0.001' : '1';
}
form.elements.saleUnit.onchange = updateQuantityStep;
const unit = (p) => (p.saleUnit === 'kg' ? ' kg' : ' un');
const number = (n) => n.toLocaleString('pt-BR', { maximumFractionDigits: 3 });
const hasRecipe = (p) => !!p && snapshot.recipes?.some((r) => r.code === p.code && r.items.length);
// O saldo de um produto existente só muda por movimentação: salvar preço ou foto nunca mexe nele.
function stockFields() {
  const p = snapshot?.products.find((x) => x.code === editing);
  const mode = form.elements.stockMode;
  const derived = hasRecipe(p) || $('components').children.length > 0;
  if (derived) mode.value = 'none';
  mode.disabled = derived;
  const own = mode.value === 'own';
  const tracked = own && p?.stockQty != null;
  const input = form.elements.stockQty;
  $('stock-qty').hidden = !own || tracked;
  input.disabled = !own || tracked;
  $('stock-move').hidden = !tracked;
  const info = $('stock-info');
  info.hidden = own && !tracked;
  info.textContent = tracked
    ? 'Saldo atual: ' + number(p.stockQty) + unit(p)
    : derived
      ? hasRecipe(p)
        ? 'Baixa os ingredientes da ficha técnica a cada venda.'
        : 'Baixa os produtos do combo a cada venda.'
      : 'Vende sem limite de quantidade. Se cadastrar uma ficha técnica, os ingredientes serão baixados.';
}
form.elements.stockMode.onchange = stockFields;
const isAdmin = () => snapshot?.actor?.role === 'admin';
const optionalCents = (value) => (value.trim() ? cents(value) : null);
const componentRows = () =>
  [...$('components').children].map((c) => ({
    code: c.querySelector('.comp-code').value,
    qty: Number(c.querySelector('.comp-qty').value),
  }));
// O custo digitado vale para mercadoria pronta. Com ficha técnica ou combo ele vem de lá.
function costFields() {
  if (!isAdmin()) return;
  const info = $('cost-info');
  const input = form.elements.cost;
  const components = componentRows().filter((c) => c.code);
  const recipe = hasRecipe({ code: editing });
  const derived = recipe || components.length > 0;
  $('cost-field').hidden = false;
  input.disabled = derived;
  info.hidden = false;
  const price = cents(form.elements.price.value || '0');
  let cost = optionalCents(input.value);
  if (recipe) cost = snapshot.costs?.[editing] ?? null;
  else if (components.length) {
    const direct = directCost({ code: editing, name: '', components }, [], snapshot);
    const total = components.reduce((n, c) => n + (snapshot.costs?.[c.code] || 0) * c.qty, 0);
    cost = direct.known ? total : null;
    if (!direct.known) {
      info.textContent =
        'Falta o custo de: ' + direct.gaps.join(', ') + '. O lucro deste combo não será calculado.';
      return;
    }
  }
  const origin = recipe
    ? 'Custo pela ficha técnica: '
    : components.length
      ? 'Custo pela soma do combo: '
      : '';
  if (cost === null)
    info.textContent = 'Sem o preço de custo, o lucro das vendas deste produto não é calculado.';
  else
    info.textContent =
      (origin ? origin + money(cost) + '. ' : '') +
      'Lucro por ' +
      (form.elements.saleUnit.value === 'kg' ? 'kg' : 'unidade') +
      ': ' +
      money(price - cost) +
      (price ? ' (' + ((100 * (price - cost)) / price).toFixed(1).replace('.', ',') + '%)' : '') +
      ', antes de taxas e descontos.';
}
const refreshCost = () => {
  try {
    costFields();
  } catch {
    // Valor ainda incompleto durante a digitação.
    $('cost-info').textContent = 'Confira os valores de preço e custo.';
  }
};
form.addEventListener('input', refreshCost);
form.addEventListener('change', refreshCost);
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
    '"></label>' +
    (isAdmin()
      ? '<label class="field">Custo (R$)<input class="opt-cost" type="number" min="0" max="100000" step=".01" placeholder="0 se não tem" value="' +
        (a.cost == null ? '' : (a.cost / 100).toFixed(2)) +
        '"></label>'
      : '');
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
    button(
      'Remover',
      () => {
        row.remove();
        stockFields();
        costFields();
      },
      'danger',
    ),
  );
  $('components').append(row);
  stockFields();
}
function edit(p) {
  editing = p?.code || null;
  setFoto(p?.image || '');
  HTMLFormElement.prototype.reset.call(form);
  form.elements.code.readOnly = !!p;
  for (const k of ['code', 'name', 'station'])
    form.elements[k].value = p?.[k] ?? (k === 'station' ? 'Chapa' : '');
  form.elements.price.value = p ? (p.price / 100).toFixed(2) : '';
  form.elements.cost.value = p?.cost == null ? '' : (p.cost / 100).toFixed(2);
  form.elements.active.value = String(p?.active ?? true);
  form.elements.saleUnit.value = p?.saleUnit || 'un';
  form.elements.shelfLifeDays.value = p?.shelfLifeDays ?? 0;
  form.elements.stockQty.value = '';
  form.elements.stockMode.disabled = false;
  form.elements.stockMode.value = p && p.stockQty == null ? 'none' : 'own';
  form.elements.category.value = p?.category || '';
  for (const [id, values] of [
    ['categories', snapshot.products.map((x) => x.category)],
    ['stations', ['Chapa', 'Fritura', 'Bebidas', 'Nenhum', ...snapshot.products.map((x) => x.station)]],
  ])
    $(id).replaceChildren(...[...new Set(values.filter(Boolean))].map((x) => new Option(x, x)));
  form.elements.variantOf.replaceChildren(
    new Option('Sem produto base', ''),
    ...snapshot.products
      .filter((x) => x.code !== p?.code && !x.variantOf)
      .map((x) => new Option(x.name + ' (' + x.code + ')', x.code)),
  );
  form.elements.variantOf.value = p?.variantOf || '';
  form.elements.variantName.value = p?.variantName || '';
  updateQuantityStep();
  $('groups').replaceChildren();
  $('components').replaceChildren();
  p?.groups.forEach(addGroup);
  p?.components.forEach(addComponent);
  stockFields();
  costFields();
  $('advanced').open = false;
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
    metric('Com adicionais', ps.filter((p) => p.groups.length).length) +
    (isAdmin()
      ? metric('Sem custo informado', ps.filter((p) => p.active && costGaps(p, snapshot).length).length)
      : '');
  const q = $('search').value.toLowerCase(),
    type = $('filter').value;
  const filtered = ps.filter(
    (p) =>
      (p.name + ' ' + p.code + ' ' + (p.variantName || '') + ' ' + (p.variantOf || ''))
        .toLowerCase()
        .includes(q) &&
      (type === 'all' ||
        (type === 'simple' && !p.components.length) ||
        (type === 'combo' && p.components.length) ||
        (type === 'nocost' && p.active && costGaps(p, snapshot).length) ||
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
      (p.variantOf
        ? 'Variante: ' +
          escape(p.variantName) +
          ' · ' +
          escape(ps.find((x) => x.code === p.variantOf)?.name || p.variantOf)
        : p.components.length
          ? 'Combo'
          : 'Produto') +
      ' · ' +
      p.groups.length +
      ' grupo(s)' +
      (p.stockQty == null ? '' : ' · saldo ' + number(p.stockQty) + unit(p)) +
      '</span></td><td>' +
      escape(p.station) +
      (p.category ? '<br><span class="muted">' + escape(p.category) + '</span>' : '') +
      '</td><td>' +
      money(p.price) +
      (type === 'nocost'
        ? '<br><span class="muted">Falta: ' + escape(costGaps(p, snapshot).join(', ')) + '</span>'
        : p.cost != null && !hasRecipe(p) && !p.components.length && isAdmin()
          ? '<br><span class="muted">Custo ' + money(p.cost) + '</span>'
          : '') +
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
      ...(isAdmin() ? { cost: optionalCents(a.querySelector('.opt-cost').value) } : {}),
    })),
  }));
  const components = componentRows();
  const code = v.get('code').trim();
  if (!snapshot) throw Error('Aguarde o carregamento do catálogo');
  if (code && !editing && snapshot.products.some((p) => p.code === code))
    throw Error('Código já cadastrado. Use Editar.');
  const saved = await act('product.save', {
    code,
    create: !editing,
    ...(form.elements.stockMode.value === 'none'
      ? { stockMode: 'none' }
      : form.elements.stockQty.disabled
        ? {}
        : { stockQty: Number(v.get('stockQty')) }),
    category: v.get('category'),
    name: v.get('name'),
    price: cents(v.get('price')),
    ...(isAdmin() && !form.elements.cost.disabled ? { cost: optionalCents(form.elements.cost.value) } : {}),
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
  snapshot = await load();
  edit(snapshot.products.find((p) => p.code === saved.code));
  feedback(saved.active ? 'Produto disponível no cardápio.' : 'Produto salvo como inativo.');
});
const moveLabels = {
  opening: 'Saldo inicial',
  sale: 'Venda',
  cancel: 'Cancelamento',
  return: 'Devolução',
  purchase: 'Entrada',
  waste: 'Perda',
  adjust: 'Contagem',
  release: 'Fim do controle',
};
async function stockHistory() {
  const p = snapshot.products.find((x) => x.code === editing);
  $('stock-title').textContent = 'Estoque de ' + p.name;
  $('stock-balance').textContent = 'Saldo atual: ' + number(p.stockQty) + unit(p);
  $('stock-form').elements.qty.step = p.saleUnit === 'kg' ? '0.001' : '1';
  const r = await fetch('/api/products/movements?code=' + encodeURIComponent(p.code), { cache: 'no-store' });
  const value = await r.json();
  if (!r.ok) throw Error(value.error);
  $('stock-history').innerHTML = value.movements
    .map(
      (m) =>
        '<tr><td>' +
        new Date(m.at).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }) +
        '</td><td>' +
        escape(moveLabels[m.kind] || m.kind) +
        '</td><td>' +
        (m.delta > 0 ? '+' : '') +
        number(m.delta / 1000) +
        '</td><td>' +
        number(m.balance / 1000) +
        '</td><td>' +
        escape(m.reason) +
        (m.actor ? '<br><span class="muted">' + escape(m.actor) + '</span>' : '') +
        '</td></tr>',
    )
    .join('');
}
$('stock-move').onclick = locked(async () => {
  $('stock-form').reset();
  await stockHistory();
  $('stock-dialog').showModal();
});
$('stock-close').onclick = () => $('stock-dialog').close();
$('stock-form').onsubmit = locked(async (e) => {
  e.preventDefault();
  const v = new FormData($('stock-form'));
  await act('product.stock', {
    code: editing,
    kind: v.get('kind'),
    qty: Number(v.get('qty')),
    reason: v.get('reason'),
  });
  snapshot = await load();
  $('stock-form').reset();
  await stockHistory();
  stockFields();
  render();
  toast('Estoque atualizado.');
});
$('new').onclick = $('reset-product').onclick = () => edit(null);
$('add-group').onclick = () => addGroup();
$('add-component').onclick = () => {
  if (snapshot) addComponent();
};
$('search').oninput = $('filter').onchange = render;
load()
  .then((s) => {
    snapshot = s;
    $('spreadsheet-open').hidden = !isAdmin();
    const missing = $('filter').querySelector('[value=nocost]');
    missing.hidden = missing.disabled = !isAdmin();
    if (isAdmin() && new URLSearchParams(location.search).get('filtro') === 'sem-custo')
      $('filter').value = 'nocost';
    edit(null);
  })
  .catch((e) => feedback(e.message, true));

installSpreadsheets('products', async () => {
  snapshot = await load();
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
