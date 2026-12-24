import { offerPairing } from './pairing.js';
import { toast } from './toast.js';
import { startLive } from './realtime.js';
import { money, escape } from './api.js';
const $ = (id) => document.getElementById(id);
let token = sessionStorage.getItem('pospdv-waiter') || '',
  snapshot,
  selected = null, // mesa selecionada
  selectedOrder = null, // comanda (cartão) selecionada sem mesa
  product = null,
  busy = false,
  live = null;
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
  return j;
}
const act = (action, data) => request('command', { action, data });
function logout() {
  live?.stop();
  live = null;
  token = '';
  snapshot = null;
  sessionStorage.removeItem('pospdv-waiter');
  $('login').hidden = false;
  $('work').hidden = true;
  $('logout').hidden = true;
  $('actor').textContent = '';
  $('live-status').textContent = '';
}
async function refresh() {
  const current = token;
  const next = await request('state');
  if (current !== token) return;
  snapshot = next;
  $('login').hidden = true;
  $('work').hidden = false;
  $('logout').hidden = false;
  $('actor').textContent = snapshot.actor;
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
      if ($('item-dialog').open) toast(err.message, { error: true });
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
  $('tables').innerHTML = snapshot.tables
    .map((t) => {
      const o = snapshot.orders.find((o) => o.table === t.id);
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
    .join('');
  $('cards').innerHTML = snapshot.orders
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
    .join('');
  const o = order();
  $('order-panel').hidden = !o;
  $('catalog').hidden = !o;
  if (!o) return;
  $('order-title').textContent =
    (o.card ? 'Comanda ' + o.card + ' · #' : 'Comanda #') +
    o.number +
    (o.closeRequested ? ' · Fechamento solicitado' : '');
  $('items').innerHTML = o.items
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
    .join('');
  $('service-line').hidden = !o.serviceFee;
  $('service-amount').textContent = money(o.serviceFee || 0);
  $('total').textContent = money(o.total);
  $('send').disabled = !o.items.some((i) => !i.sent);
  $('close').disabled = o.closeRequested || !o.items.length;
  products();
}
function products() {
  const q = $('search').value.toLowerCase();
  $('products').innerHTML = snapshot.products
    .filter((p) => (p.code + ' ' + p.name).toLowerCase().includes(q))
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
    .join('');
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
$('products').onclick = (e) => {
  const b = e.target.closest('[data-product]');
  if (!b) return;
  product = snapshot.products.find((p) => p.code === b.dataset.product);
  const form = $('item-form');
  form.reset();
  form.elements.qty.min = product.saleUnit === 'kg' ? '.001' : '1';
  form.elements.qty.step = product.saleUnit === 'kg' ? '.001' : '1';
  $('item-name').textContent = product.name;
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
$('search').oninput = products;
function connectLive() {
  live?.stop();
  live = startLive({
    token,
    refresh,
    canRefresh: () => !!token && !busy && !$('item-dialog').open,
    status: (s) => {
      if (s === 'unauthorized') {
        logout();
        msg('Credencial inválida.', true);
        return;
      }
      $('live-status').textContent = s === 'live' ? 'Tempo real' : 'Reconectando • HTTP';
    },
  });
}
if (token) connectLive();

offerPairing('waiter');
