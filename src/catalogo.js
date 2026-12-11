import { $, load, livePage, act, feedback, metric, button, locked, money, escape } from './ui.js';
import { queryProducts } from './api.js';
import { patchHTML, reconcileRows, setText, setFlag } from './dom-patch.js';
import { cents } from './ui-model.js';
import { installSpreadsheets } from './spreadsheets.js';
let fotoAtual = '';
let snapshot,
  editing = null;
const PAGE_SIZE = 100;
let page = 0,
  searchTimer,
  searchSequence = 0;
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

  const select = document.createElement('select');
  select.className = 'comp-code';
  select.required = true;
  select.setAttribute('aria-label', 'Produto do combo');
  select.add(new Option('Selecione um produto', ''));
  if (c.code) select.add(new Option(c.code, c.code));
  select.value = c.code;
  const picker = button(
    'Buscar produto',
    locked(async () => {
      const picked = await chooseCatalogReference('component', editing);
      if (picked) {
        select.replaceChildren(new Option(picked.name + ' (' + picked.code + ')', picked.code));
        select.value = picked.code;
      }
    }),
  );
  if (c.code)
    queryProducts({ codes: [c.code] })
      .then(({ products }) => {
        if (products[0] && select.value === c.code)
          select.selectedOptions[0].text = products[0].name + ' (' + c.code + ')';
      })
      .catch(() => {});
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
    picker,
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
  const base = form.elements.variantOf;
  base.replaceChildren(new Option('Sem produto base', ''));
  if (p?.variantOf) base.add(new Option(p.variantOf, p.variantOf));
  base.value = p?.variantOf || '';
  if (p?.variantOf)
    queryProducts({ codes: [p.variantOf] })
      .then(({ products }) => {
        if (products[0] && base.value === p.variantOf)
          base.options[1].text = products[0].name + ' (' + p.variantOf + ')';
      })
      .catch(() => {});
  form.elements.variantName.value = p?.variantName || '';
  updateQuantityStep();
  $('groups').replaceChildren();
  $('components').replaceChildren();
  p?.groups.forEach(addGroup);
  p?.components.forEach(addComponent);
  $('advanced').open = false;
  $('editor-title').textContent = p ? 'Editar ' + p.name : 'Novo produto';
  void render().catch((e) => feedback(e.message, true));
}
async function render() {
  if (!snapshot) return;
  const seq = ++searchSequence;
  const q = $('search').value.toLowerCase(),
    type = $('filter').value;
  const result = await queryProducts({ q, type, page });
  if (seq !== searchSequence) return;
  page = result.page;
  const pages = Math.max(1, Math.ceil(result.total / PAGE_SIZE));
  const start = page * PAGE_SIZE;
  const visible = result.products;
  const m = result.metrics;
  patchHTML(
    $('metrics'),
    metric('Produtos cadastrados', m.total) +
      metric('Ativos', m.active) +
      metric('Combos', m.combos, true) +
      metric('Com adicionais', m.groups),
  );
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
        p.variantBaseName,
        p.componentCount,
        p.groupCount,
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
          ? 'Variante: ' + escape(p.variantName) + ' · ' + escape(p.variantBaseName || p.variantOf)
          : p.componentCount
            ? 'Combo'
            : 'Produto') +
        ' · ' +
        p.groupCount +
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
      td.append(
        button(
          'Editar',
          locked(async () => edit((await queryProducts({ codes: [p.code] })).products[0])),
        ),
      );
      tr.append(td);
      return tr;
    },
  );
  setFlag($('empty'), 'hidden', !!result.total);
  setFlag($('catalog-pages'), 'hidden', pages <= 1);
  setFlag($('catalog-prev'), 'disabled', page === 0);
  setFlag($('catalog-next'), 'disabled', page === pages - 1);
  setText(
    $('catalog-range'),
    (result.total ? start + 1 : 0) + '–' + Math.min(start + PAGE_SIZE, result.total) + ' de ' + result.total,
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
  if (code && !editing && (await queryProducts({ codes: [code] })).products.length)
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
  $('search').value = saved.code;
  $('filter').value = 'all';
  page = 0;
  edit(saved);
  await render();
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
  searchTimer = setTimeout(() => render().catch((e) => feedback(e.message, true)), 80);
};
$('filter').onchange = () => {
  page = 0;
  void render().catch((e) => feedback(e.message, true));
};
$('catalog-prev').onclick = () => {
  page--;
  void render().catch((e) => feedback(e.message, true));
};
$('catalog-next').onclick = () => {
  page++;
  void render().catch((e) => feedback(e.message, true));
};
async function refresh(force = false) {
  snapshot = await load('catalog', force);
  $('spreadsheet-open').hidden = snapshot.actor?.role !== 'admin';
  await render();
}
livePage(refresh, () => true, ['products']);

installSpreadsheets('products', async () => {
  await refresh();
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

async function chooseCatalogReference(type, exclude) {
  const d = document.createElement('dialog');
  d.innerHTML =
    '<form method="dialog"><h2>Buscar produto</h2><label class="field">Código ou nome<input autofocus /></label><div data-results></div><div class="toolbar"><button type="button" data-prev>Anterior</button><span data-range></span><button type="button" data-next>Próxima</button></div><button value="cancel">Cancelar</button></form>';
  document.body.append(d);
  const input = d.querySelector('input'),
    root = d.querySelector('[data-results]');
  let page = 0,
    seq = 0,
    picked = null,
    products = [];
  const render = async () => {
    const id = ++seq;
    const result = await queryProducts({ q: input.value, type, exclude: exclude || '', page });
    if (id !== seq || !d.isConnected) return;
    products = result.products;
    page = result.page;
    patchHTML(
      root,
      products
        .map(
          (p) =>
            '<button type="button" class="btn" data-product="' +
            escape(p.code) +
            '">' +
            escape(p.name + ' (' + p.code + ')') +
            '</button>',
        )
        .join(''),
    );
    setText(
      d.querySelector('[data-range]'),
      page + 1 + ' / ' + Math.max(1, Math.ceil(result.total / PAGE_SIZE)),
    );
    setFlag(d.querySelector('[data-prev]'), 'disabled', page === 0);
    setFlag(d.querySelector('[data-next]'), 'disabled', (page + 1) * PAGE_SIZE >= result.total);
  };
  const update = () => render().catch((e) => feedback(e.message, true));
  input.oninput = () => {
    page = 0;
    update();
  };
  d.querySelector('[data-prev]').onclick = () => {
    page--;
    update();
  };
  d.querySelector('[data-next]').onclick = () => {
    page++;
    update();
  };
  root.onclick = (e) => {
    const node = e.target.closest('[data-product]');
    if (node) {
      picked = products.find((p) => p.code === node.dataset.product);
      d.close();
    }
  };
  d.querySelector('form').onsubmit = (e) => {
    if (e.submitter?.value !== 'cancel') e.preventDefault();
  };
  d.showModal();
  update();
  return new Promise((resolve) =>
    d.addEventListener(
      'close',
      () => {
        d.remove();
        resolve(picked);
      },
      { once: true },
    ),
  );
}
$('variant-search').onclick = locked(async () => {
  const picked = await chooseCatalogReference('base', editing);
  if (!picked) return;
  const base = form.elements.variantOf;
  base.replaceChildren(
    new Option('Sem produto base', ''),
    new Option(picked.name + ' (' + picked.code + ')', picked.code),
  );
  base.value = picked.code;
});
