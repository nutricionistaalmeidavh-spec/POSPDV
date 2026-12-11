import { offerPairing } from './pairing.js';
import { startLive } from './realtime.js';
import { money, escape, responseRevision, queryProducts } from './api.js';
import { snapshotClient } from './entity-sync.js';
import { patchHTML, setText, setFlag } from './dom-patch.js';
const $ = (id) => document.getElementById(id);
let token = sessionStorage.getItem('pospdv-waiter') || '',
  snapshot,
  selected = null, // mesa selecionada
  selectedOrder = null, // comanda (cartão) selecionada sem mesa
  product = null,
  busy = false,
  live = null;
let snapshotRevision = null;
const client = snapshotClient();
let productSequence = 0;
let productPage = 0,
  searchTimer;
const PAGE_SIZE = 100;
function msg(s, error = false) {
  const d = $('feedback');
  d.hidden = false;
  d.textContent = s;
  d.classList.toggle('error', error);
}
async function request(path, data) {
  const r = await fetch('/api/waiter/' + path, {
    method: data ? 'POST' : 'GET',
    headers: { Authorization: 'Bearer ' + token, ...(data ? { 'Content-Type': 'application/json' } : {}) },
    ...(data ? { body: JSON.stringify(data) } : {}),
  });
  const j = await r.json();
  if (!r.ok) {
    if (r.status === 401) logout();
    throw Error(j.error);
  }
  if (path === 'state') snapshotRevision = responseRevision(r);
  return j;
}
const act = (action, data) => request('command', { action, data });
function logout() {
  live?.stop();
  live = null;
  token = '';
  snapshot = null;
  client.reset();
  productSequence++;
  productPage = 0;
  snapshotRevision = null;
  sessionStorage.removeItem('pospdv-waiter');
  setFlag($('login'), 'hidden', false);
  setFlag($('work'), 'hidden', true);
  setFlag($('logout'), 'hidden', true);
  setText($('actor'), '');
  setText($('live-status'), '');
}
async function refresh(force = false) {
  const current = token;
  const { response, value: next } = await client.read(
    '/api/waiter/state',
    { Authorization: 'Bearer ' + current },
    force,
  );
  if (current !== token) return;
  if (!response.ok) {
    if (response.status === 401) logout();
    throw Error(next.error);
  }
  snapshotRevision = responseRevision(response);
  if (current !== token) return;
  snapshot = next;

  setFlag($('login'), 'hidden', true);
  setFlag($('work'), 'hidden', false);
  setFlag($('logout'), 'hidden', false);
  setText($('actor'), snapshot.actor);
  render();
}
function run(fn) {
  return async (e) => {
    if (e?.type === 'submit') e.preventDefault();
    if (busy) return;
    busy = true;
    try {
      await fn(e);
      await refresh();
    } catch (err) {
      msg(err.message, true);
      if ($('item-dialog').open) alert(err.message);
    } finally {
      busy = false;
    }
  };
}
const order = () =>
  selectedOrder
    ? snapshot?.orders.find((o) => o.id === selectedOrder)
    : selected
      ? snapshot?.orders.find((o) => o.table === selected)
      : null;
function render() {
  if (!snapshot) return;
  const byTable = new Map(snapshot.orders.filter((o) => o.table).map((o) => [o.table, o]));
  patchHTML(
    $('tables'),
    snapshot.tables
      .map((t) => {
        const o = byTable.get(t.id);
        return (
          '<button class="table-card ' +
          (o ? 'occupied' : t.reserved ? 'reserved' : 'free') +
          '" data-table="' +
          escape(t.id) +
          '" aria-pressed="' +
          (selected === t.id) +
          '"><strong>' +
          escape(t.name) +
          '</strong><span class="tag">' +
          (o ? 'Ocupada' : t.reserved ? 'Reservada' : 'Livre') +
          '</span></button>'
        );
      })
      .join(''),
  );
  patchHTML(
    $('cards'),
    snapshot.orders
      .filter((o) => o.card && !o.table)
      .sort((a, b) => a.card.localeCompare(b.card, 'pt-BR', { numeric: true }))
      .map(
        (o) =>
          '<button class="table-card occupied" data-order="' +
          escape(o.id) +
          '" aria-pressed="' +
          (selectedOrder === o.id) +
          '"><strong>Comanda ' +
          escape(o.card) +
          '</strong><span class="tag">' +
          (o.customer ? escape(o.customer) : money(o.total)) +
          '</span></button>',
      )
      .join(''),
  );
  const o = order();
  setFlag($('order-panel'), 'hidden', !o);
  setFlag($('catalog'), 'hidden', !o);
  if (!o) return;
  $('order-title').textContent =
    (o.card ? 'Comanda ' + o.card + ' · #' : 'Comanda #') +
    o.number +
    (o.closeRequested ? ' · Fechamento solicitado' : '');
  patchHTML(
    $('items'),
    o.items
      .map(
        (i) =>
          '<div class="detail-line"><span>' +
          i.qty +
          '× ' +
          escape(i.name) +
          ' <small>' +
          (i.sent ? 'Enviado' : 'Pendente') +
          '</small></span><b>' +
          money(i.total) +
          '</b>' +
          (!i.sent ? '<button class="btn danger" data-remove="' + escape(i.id) + '">Remover</button>' : '') +
          '</div>',
      )
      .join(''),
  );
  setFlag($('service-line'), 'hidden', !o.serviceFee);
  setText($('service-amount'), money(o.serviceFee || 0));
  setText($('total'), money(o.total));
  setFlag($('send'), 'disabled', !o.items.some((i) => !i.sent));
  setFlag($('close'), 'disabled', o.closeRequested || !o.items.length);
  void products().catch((e) => msg(e.message, true));
}
async function products() {
  if (!snapshot) return;
  const q = $('search').value.toLowerCase();
  const seq = ++productSequence,
    current = token;
  const result = await queryProducts({ q, page: productPage }, current);
  if (seq !== productSequence || current !== token) return;
  const filtered = result.products;
  const pages = Math.max(1, Math.ceil(result.total / PAGE_SIZE));
  productPage = result.page;
  const start = productPage * PAGE_SIZE;
  setFlag($('waiter-pages'), 'hidden', pages <= 1);
  setFlag($('waiter-prev'), 'disabled', productPage === 0);
  setFlag($('waiter-next'), 'disabled', productPage === pages - 1);
  setText(
    $('waiter-range'),
    (result.total ? start + 1 : 0) + '–' + Math.min(start + PAGE_SIZE, result.total) + ' de ' + result.total,
  );
  patchHTML(
    $('products'),
    filtered
      .map(
        (p) =>
          '<button class="btn product-button touch" data-product="' +
          escape(p.code) +
          '"><b>' +
          escape(p.name) +
          '</b><small>' +
          money(p.price) +
          (p.saleUnit === 'kg' ? '/kg' : '') +
          '</small></button>',
      )
      .join(''),
  );
}
$('login-form').onsubmit = run(async (e) => {
  token = new FormData(e.target).get('token').trim();
  await refresh();
  sessionStorage.setItem('pospdv-waiter', token);
  connectLive();
  e.target.reset();
  msg('Conectado.');
});
$('logout').onclick = logout;
$('tables').onclick = run(async (e) => {
  const t = e.target.closest('[data-table]');
  if (!t) return;
  selected = t.dataset.table;
  selectedOrder = null;
  if (!order()) {
    if (!confirm('Abrir comanda nesta mesa?')) return;
    await act('order.open', { table: selected });
  }
});
$('cards').onclick = (e) => {
  const b = e.target.closest('[data-order]');
  if (!b) return;
  selectedOrder = b.dataset.order;
  selected = null;
  render();
};
$('card-form').onsubmit = run(async (e) => {
  e.preventDefault();
  const card = new FormData(e.target).get('card').trim().toUpperCase();
  const found = snapshot.orders.find((o) => o.card === card);
  if (found) {
    selectedOrder = found.id;
    selected = null;
  } else {
    if (!confirm('Abrir a comanda ' + card + '?')) return;
    const r = await act('order.open', { card });
    selectedOrder = r?.id || null;
    selected = null;
  }
  e.target.reset();
});
$('products').onclick = async (e) => {
  const b = e.target.closest('[data-product]');
  if (!b) return;
  try {
    product = (await queryProducts({ codes: [b.dataset.product], active: true }, token)).products[0];
  } catch (err) {
    msg(err.message, true);
    return;
  }
  if (!product) {
    msg('Produto indisponível', true);
    return;
  }
  const form = $('item-form');
  form.reset();
  form.elements.qty.min = product.saleUnit === 'kg' ? '.001' : '1';
  form.elements.qty.step = product.saleUnit === 'kg' ? '.001' : '1';
  setText($('item-name'), product.name);
  $('options').innerHTML = product.groups
    .map(
      (g) =>
        '<fieldset style="margin:12px 0"><legend>' +
        escape(g.name) +
        ' (' +
        g.min +
        '–' +
        g.max +
        ')</legend>' +
        g.options
          .map(
            (a) =>
              '<label style="display:block;padding:8px"><input type="checkbox" name="option" value="' +
              escape(a.id) +
              '"> ' +
              escape(a.name) +
              ' + ' +
              money(a.price) +
              '</label>',
          )
          .join('') +
        '</fieldset>',
    )
    .join('');
  $('item-dialog').showModal();
};
$('item-form').onsubmit = run(async (e) => {
  const f = new FormData(e.target);
  await act('order.add', {
    id: order().id,
    code: product.code,
    qty: Number(f.get('qty')),
    options: f.getAll('option'),
    notes: f.get('notes'),
  });
  $('item-dialog').close();
  msg('Item adicionado.');
});
$('cancel-item').onclick = () => $('item-dialog').close();
$('items').onclick = run(async (e) => {
  const b = e.target.closest('[data-remove]');
  if (b) await act('order.remove', { id: order().id, itemId: b.dataset.remove });
});
$('send').onclick = run(async () => {
  await act('order.send', { id: order().id });
  msg('Pedido enviado à cozinha.');
});
$('close').onclick = run(async () => {
  await act('order.requestClose', { id: order().id });
  msg('Fechamento solicitado ao caixa.');
});
$('search').oninput = () => {
  clearTimeout(searchTimer);
  productPage = 0;
  searchTimer = setTimeout(() => products().catch((e) => msg(e.message, true)), 80);
};
$('waiter-prev').onclick = () => {
  productPage--;
  void products().catch((e) => msg(e.message, true));
};
$('waiter-next').onclick = () => {
  productPage++;
  void products().catch((e) => msg(e.message, true));
};
function connectLive() {
  live?.stop();
  live = startLive({
    token,
    refresh,
    interests: ['orders', 'products', 'tables'],
    snapshotRevision: () => snapshotRevision,
    canRefresh: () => !!token && !busy && !$('item-dialog').open,
    status: (s) => {
      if (s === 'unauthorized') {
        logout();
        msg('Credencial inválida.', true);
        return;
      }
      setText($('live-status'), s === 'live' ? 'Tempo real' : 'Reconectando • HTTP');
    },
  });
}
if (token) connectLive();

offerPairing('waiter');
