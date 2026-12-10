import { confirmPix } from './pix-dialog.js';
import { advancedPayment } from './checkout-ui.js';
import { livePage, $, load, act, feedback, metric, button, locked, money, escape, openCash } from './ui.js';
import { searchOrders } from './api.js';
import { filterOrders, tableView, cents } from './ui-model.js';
let snapshot,
  selected = null,
  payOrder = null,
  cancelOrder = null,
  // Resultado da busca no servidor (histórico paginado); null = lista operacional do estado atual.
  remote = null,
  searchSeq = 0;
const statuses = { open: 'Em aberto', paid: 'Paga', cancelled: 'Cancelada', merged: 'Unida' },
  methods = {
    cash: 'Dinheiro',
    pix: 'Pix',
    credit: 'Crédito',
    debit: 'Débito',
    other: 'Outro',
    fiado: 'Fiado',
  };
const order = () =>
  snapshot.orders.find((o) => o.id === selected) || remote?.orders.find((o) => o.id === selected);
const local = (o) =>
  [
    o.card ? 'Comanda ' + o.card : '',
    snapshot.tables.find((t) => t.id === o.table)?.name || (o.card ? '' : o.channel),
  ]
    .filter(Boolean)
    .join(' · ');
// Sem texto e no filtro "Em aberto" a lista vem do estado em tempo real; qualquer busca ou outro
// filtro consulta o banco no servidor, paginado.
async function search(more = false) {
  const q = $('search').value.trim(),
    status = $('filter').value;
  if (!q && status === 'open') {
    remote = null;
    return render();
  }
  const my = ++searchSeq;
  const r = await searchOrders({ q, status, limit: 50, before: more ? remote?.next : null });
  if (my !== searchSeq) return;
  remote = more && remote ? { orders: [...remote.orders, ...r.orders], next: r.next } : r;
  render();
}
async function refresh() {
  snapshot = await load();
  if (remote) await search().catch(() => {});
  render();
}
function detail(o) {
  const d = $('details');
  d.replaceChildren();
  if (!o) {
    d.innerHTML = '<p class="empty">Selecione uma comanda.</p>';
    return;
  }
  d.innerHTML =
    '<h2>Comanda #' +
    o.number +
    '</h2><span class="tag ' +
    (o.status === 'open' ? 'occupied' : o.status) +
    '">' +
    statuses[o.status] +
    '</span> ' +
    (o.closeRequested && o.status === 'open'
      ? '<span class="tag occupied">Fechamento solicitado</span>'
      : '') +
    ' <span class="muted">' +
    escape(local(o)) +
    '</span><p>' +
    escape(o.customer || 'Consumidor final') +
    '</p><p>Garçom: ' +
    escape(o.waiter || 'Não vinculado') +
    '</p><div class="order-items">' +
    (o.items.length
      ? o.items
          .map(
            (i) =>
              '<div class="order-item"><div class="actions"><b>' +
              i.qty +
              '× ' +
              escape(i.name) +
              '</b><strong>' +
              money(i.total) +
              '</strong></div><p class="muted">' +
              (i.options.length ? escape(i.options.join(', ')) + ' · ' : '') +
              (i.sent ? 'Enviado à cozinha' : 'Não enviado') +
              '</p>' +
              (i.notes ? '<p>' + escape(i.notes) + '</p>' : '') +
              '</div>',
          )
          .join('')
      : '<p class="empty">Nenhum item.</p>') +
    '</div><div class="detail-line">Subtotal <b>' +
    money(o.subtotal) +
    '</b></div><div class="detail-line">Desconto <b>' +
    money(o.discount) +
    '</b></div><div class="detail-line">Promoções <b>' +
    money(o.promotionDiscount || 0) +
    '</b></div><div class="detail-line">Entrega <b>' +
    money(o.delivery?.fee || 0) +
    '</b></div><div class="detail-line">Taxa de serviço <b>' +
    money(o.serviceFee || 0) +
    '</b></div><div class="summary-total">Total <strong>' +
    money(o.total) +
    '</strong></div>';
  if (o.itemPayments?.length) {
    const block = document.createElement('details');
    const heading = document.createElement('summary');
    heading.textContent = 'Rateio de pagamentos por produto';
    block.append(heading);
    for (const p of o.itemPayments) {
      const line = document.createElement('p');
      const item = o.items.find((i) => i.id === p.itemId);
      line.textContent =
        (item?.name || 'Item') + ' · ' + (methods[p.method] || p.method) + ' · ' + money(p.amount);
      block.append(line);
    }
    d.append(block);
  }
  if (o.payments.length)
    d.insertAdjacentHTML(
      'beforeend',
      '<h3>Pagamentos</h3>' +
        o.payments
          .map(
            (p) =>
              '<div class="detail-line">' +
              escape(methods[p.method] || p.method) +
              '<b>' +
              money(p.amount) +
              '</b></div>',
          )
          .join(''),
    );
  if (o.reason)
    d.insertAdjacentHTML('beforeend', '<p class="danger-text">Motivo: ' + escape(o.reason) + '</p>');
  if (o.status === 'open') {
    const a = document.createElement('div');
    a.className = 'actions';
    const send = button(
      'Enviar à cozinha',
      locked(async () => {
        await act('order.send', { id: o.id });
        await refresh();
        feedback('Itens enviados à cozinha.');
      }),
    );
    send.disabled = !o.items.some((i) => !i.sent);
    const pay = button(
      'Fechar conta',
      locked(() => payment(o)),
      'success',
    );
    pay.disabled = !o.items.length;
    a.append(
      button('Atender no caixa', () => openCash(o.id), 'primary'),
      send,
      pay,
      button(
        'Pagamento avançado',
        locked(async () => {
          if (!o.items.length) throw Error('Comanda vazia');
          let current = o;
          if (current.serviceEnabled && current.serviceFee && !confirm('Cliente aceita a taxa de serviço?')) {
            await act('order.service', { id: current.id, enabled: false });
            await refresh();
            current = snapshot.orders.find((v) => v.id === o.id);
            if (!current) throw Error('Comanda indisponível');
          }
          const checkout = await advancedPayment(current, snapshot);
          if (!checkout) return;
          await act('order.pay', { id: current.id, checkout });
          await refresh();
          feedback('Pagamento registrado.');
        }),
      ),
      button(
        'Cancelar',
        () => {
          cancelOrder = o.id;
          $('cancel-form').reset();
          $('cancel-dialog').showModal();
        },
        'danger',
      ),
    );
    if (['Mesa', 'Comanda'].includes(o.channel) || o.card) {
      const field = document.createElement('label');
      field.className = 'field';
      field.textContent = 'Garçom responsável';
      const select = document.createElement('select');
      select.add(new Option('Selecione o garçom', ''));
      for (const w of (snapshot.devices || []).filter((x) => x.active && x.role === 'waiter'))
        select.add(new Option(w.name, w.id));
      select.value = o.waiterId || '';
      field.append(select);
      d.append(
        field,
        button(
          'Vincular / transferir garçom',
          locked(async () => {
            if (!select.value) throw Error('Selecione um garçom');
            await act('order.waiter', { id: o.id, waiterId: select.value });
            await refresh();
          }),
        ),
      );
      if (o.waiter && o.serviceBps > 0)
        a.append(
          button(
            o.serviceEnabled ? 'Retirar taxa de serviço' : 'Incluir taxa de serviço',
            locked(async () => {
              await act('order.service', { id: o.id, enabled: !o.serviceEnabled });
              await refresh();
            }),
          ),
        );
    }
    d.append(a);
  }
}
function render() {
  if (!snapshot) return;
  const os = snapshot.orders,
    open = os.filter((o) => o.status === 'open'),
    paid = os.filter((o) => o.status === 'paid');
  $('metrics').innerHTML =
    metric('Em aberto', open.length, true) +
    metric('Consumo aberto', money(open.reduce((s, o) => s + o.total, 0))) +
    metric('Pagas (turno/24h)', paid.length) +
    metric('Total pago (turno/24h)', money(paid.reduce((s, o) => s + o.total, 0)));
  const filtered = remote ? remote.orders : filterOrders(os, 'open', '', snapshot.tables);
  $('orders').replaceChildren();
  for (const o of filtered) {
    const tr = document.createElement('tr');
    tr.classList.toggle('selected', o.id === selected);
    tr.innerHTML =
      '<td><b>#' +
      o.number +
      '</b></td><td>' +
      escape(local(o)) +
      '<br><span class="muted">' +
      escape(o.customer || 'Consumidor final') +
      '</span></td><td>' +
      new Date(o.createdAt).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }) +
      '</td><td><span class="tag ' +
      (o.status === 'open' ? 'occupied' : o.status) +
      '">' +
      statuses[o.status] +
      '</span>' +
      (o.closeRequested && o.status === 'open'
        ? '<br><span class="tag occupied">Fechamento solicitado</span>'
        : '') +
      '</td><td>' +
      money(o.total) +
      '</td>';
    const td = document.createElement('td');
    td.append(
      button('Ver', () => {
        selected = o.id;
        render();
      }),
    );
    tr.append(td);
    $('orders').append(tr);
  }
  $('empty').hidden = !!filtered.length;
  if (remote?.next != null) {
    const tr = document.createElement('tr'),
      td = document.createElement('td');
    td.colSpan = 6;
    td.append(button('Carregar mais', () => search(true).catch((e) => feedback(e.message, true))));
    tr.append(td);
    $('orders').append(tr);
  }
  detail(order());
}
function newOrder() {
  const f = $('new-form');
  f.reset();
  f.elements.table.replaceChildren(
    ...snapshot.tables
      .map((t) => tableView(t, snapshot.orders))
      .filter((t) => t.status !== 'occupied')
      .map((t) => new Option(t.name, t.id)),
  );
  channel();
  $('new-dialog').showModal();
}
function channel() {
  const f = $('new-form'),
    isTable = f.elements.channel.value === 'Mesa';
  $('table-field').hidden = !isTable;
  f.elements.table.disabled = !isTable;
  f.elements.table.required = isTable;
}
function payRow(amount = 0) {
  const r = document.createElement('div');
  r.className = 'payline';
  const sel = document.createElement('select');
  sel.setAttribute('aria-label', 'Forma de pagamento');
  Object.entries(methods).forEach(([k, v]) => sel.add(new Option(v, k)));
  const inp = document.createElement('input');
  inp.type = 'number';
  inp.min = 0;
  inp.step = '.01';
  inp.required = true;
  inp.value = (amount / 100).toFixed(2);
  inp.setAttribute('aria-label', 'Valor em reais');
  inp.oninput = balance;
  r.append(
    sel,
    inp,
    button(
      'Remover',
      () => {
        r.remove();
        balance();
      },
      'danger',
    ),
  );
  $('payments').append(r);
  balance();
}
function lines() {
  return [...$('payments').children].map((r) => ({
    method: r.querySelector('select').value,
    amount: cents(r.querySelector('input').value),
  }));
}
function balance() {
  try {
    const rest = payOrder.total - lines().reduce((s, p) => s + p.amount, 0);
    $('remaining').textContent =
      rest === 0 ? 'Valor completo' : (rest > 0 ? 'Falta: ' : 'Excesso: ') + money(Math.abs(rest));
    $('pay-submit').disabled = rest !== 0 || !$('payments').children.length;
  } catch {
    $('remaining').textContent = 'Informe valores válidos.';
    $('pay-submit').disabled = true;
  }
}
async function payment(o) {
  if (
    o.serviceEnabled &&
    o.serviceFee &&
    !confirm('Cliente aceita a taxa de serviço de ' + money(o.serviceFee) + '?')
  ) {
    await act('order.service', { id: o.id, enabled: false });
    await refresh();
    o = snapshot.orders.find((x) => x.id === o.id);
    if (!o || o.status !== 'open') throw Error('Comanda indisponível');
  }
  payOrder = o;
  $('pay-total').textContent = 'Comanda #' + o.number + ' — ' + money(o.total);
  $('payments').replaceChildren();
  payRow(o.total);
  $('pay-dialog').showModal();
}
$('new-form').elements.channel.onchange = channel;
$('new-form').onsubmit = locked(async (e) => {
  e.preventDefault();
  const f = new FormData(e.target);
  const channel = f.get('channel'),
    table = f.get('table'),
    card = String(f.get('card') || '').trim(),
    customer = String(f.get('customer') || '').trim();
  if (channel === 'Mesa' && !table) throw Error('Selecione uma mesa');
  if (channel === 'Comanda' && !card) throw Error('Informe o número da comanda');
  const o = await act('order.open', {
    channel,
    ...(channel === 'Mesa' ? { table } : {}),
    ...(card ? { card } : {}),
    ...(customer ? { customer } : {}),
  });
  $('new-dialog').close();
  openCash(o.id);
});
$('pay-form').onsubmit = locked(async (e) => {
  e.preventDefault();
  const payments = lines();
  if (!(await confirmPix(snapshot.settings?.pix, payOrder, payments))) return;
  await act('order.pay', { id: payOrder.id, payments });
  $('pay-dialog').close();
  await refresh();
  feedback('Pagamento registrado.');
});
$('cancel-form').onsubmit = locked(async (e) => {
  e.preventDefault();
  await act('order.cancel', { id: cancelOrder, reason: new FormData(e.target).get('reason') });
  $('cancel-dialog').close();
  await refresh();
  feedback('Comanda cancelada.');
});
$('new').onclick = () => {
  if (snapshot) newOrder();
};
$('new-close').onclick = () => $('new-dialog').close();
$('pay-close').onclick = () => $('pay-dialog').close();
$('cancel-close').onclick = () => $('cancel-dialog').close();
$('add-pay').onclick = () => payRow();
let searchTimer;
$('search').oninput = $('filter').onchange = () => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => search().catch((e) => feedback(e.message, true)), 200);
};
livePage(refresh);
