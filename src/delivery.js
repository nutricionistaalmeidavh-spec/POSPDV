import { livePage, $, load, act, feedback, metric, button, locked, money, escape, openCash } from './ui.js';
import { cents } from './ui-model.js';
let snapshot,
  selected = null,
  editing = null;
const labels = {
  received: 'Recebido',
  preparing: 'Em preparo',
  ready: 'Pronto',
  out: 'Saiu para entrega',
  delivered: 'Concluído',
  cancelled: 'Cancelado',
};
const list = () => snapshot.orders.filter((o) => ['Delivery', 'Retirada'].includes(o.channel));
async function refresh() {
  snapshot = await load();
  render();
}
function render() {
  const os = list(),
    q = $('search').value.toLowerCase();
  $('metrics').innerHTML =
    metric('Recebidos', os.filter((o) => o.delivery?.status === 'received').length) +
    metric('Em preparo', os.filter((o) => o.delivery?.status === 'preparing').length, true) +
    metric('Em entrega', os.filter((o) => o.delivery?.status === 'out').length) +
    metric('Concluídos', os.filter((o) => o.delivery?.status === 'delivered').length);
  $('orders').replaceChildren();
  for (const o of os.filter((o) => (o.number + ' ' + o.customer).toLowerCase().includes(q)).reverse()) {
    const tr = document.createElement('tr');
    tr.innerHTML =
      '<td>#' +
      o.number +
      '</td><td>' +
      escape(o.customer || 'Sem cliente') +
      '<br><small>' +
      escape(o.channel) +
      '</small></td><td><span class="tag">' +
      escape(labels[o.delivery?.status] || 'Sem dados') +
      '</span></td><td>' +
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
  detail(os.find((o) => o.id === selected));
  $('drivers').replaceChildren();
  for (const d of snapshot.drivers) {
    const row = document.createElement('div');
    row.className = 'detail-line';
    row.textContent = d.name + ' · ' + d.phone + (d.active ? '' : ' (inativo)');
    row.append(
      button(
        d.active ? 'Desativar' : 'Ativar',
        locked(async () => {
          await act('delivery.driver', { ...d, active: !d.active });
          await refresh();
        }),
      ),
    );
    $('drivers').append(row);
  }
  $('zones').innerHTML = snapshot.zones
    .map((z) => '<div class="detail-line">' + escape(z.name) + '<b>' + money(z.fee) + '</b></div>')
    .join('');
  $('customers').innerHTML = snapshot.customers
    .map(
      (c) =>
        '<div class="detail-line"><span>' +
        escape(c.name) +
        ' · ' +
        escape(c.phone) +
        '</span><span>' +
        escape(c.address) +
        '</span></div>',
    )
    .join('');
}
function detail(o) {
  const d = $('details');
  if (!o) {
    d.innerHTML = '<p class="empty">Selecione um pedido.</p>';
    return;
  }
  const v = o.delivery || {};
  d.innerHTML =
    '<h2>Pedido #' +
    o.number +
    '</h2><p>' +
    escape(o.customer || 'Sem cliente') +
    ' · ' +
    escape(o.channel) +
    '</p><div class="detail-line">Status <b>' +
    escape(labels[v.status] || 'Sem dados') +
    '</b></div><div class="detail-line">Endereço <b>' +
    escape(v.address || '—') +
    '</b></div><div class="detail-line">Telefone <b>' +
    escape(v.phone || '—') +
    '</b></div><div class="detail-line">Entregador <b>' +
    escape(snapshot.drivers.find((x) => x.id === v.driver)?.name || '—') +
    '</b></div><div class="detail-line">Taxa <b>' +
    money(v.fee || 0) +
    '</b></div><div class="detail-line">Pagamento <b>' +
    (o.status === 'paid' ? 'Pago' : o.status === 'cancelled' ? 'Cancelado' : 'Em aberto') +
    '</b></div><div class="summary-total">Total <strong>' +
    money(o.total) +
    '</strong></div>';
  const a = document.createElement('div');
  a.className = 'actions';
  if (o.status === 'open') {
    a.append(
      button('Editar dados', () => editor(o)),
      button('Atender / pagar no caixa', () => openCash(o.id), 'primary'),
    );
  }
  if (['open', 'paid'].includes(o.status) && v.status) {
    const next = {
      received: 'preparing',
      preparing: 'ready',
      ready: o.channel === 'Delivery' ? 'out' : 'delivered',
      out: 'delivered',
    }[v.status];
    if (next)
      a.append(
        button(
          labels[next],
          locked(async () => {
            await act('delivery.advance', { id: o.id, expected: v.status, next });
            await refresh();
            feedback('Status atualizado.');
          }),
          'success',
        ),
      );
    if (o.channel === 'Delivery' && ['received', 'preparing', 'ready'].includes(v.status)) {
      const sel = document.createElement('select');
      sel.setAttribute('aria-label', 'Entregador');
      sel.add(new Option('Selecione entregador', ''));
      snapshot.drivers.filter((x) => x.active).forEach((x) => sel.add(new Option(x.name, x.id)));
      sel.value = v.driver || '';
      a.append(
        sel,
        button(
          'Vincular',
          locked(async () => {
            if (!sel.value) throw Error('Selecione entregador');
            await act('delivery.assign', { id: o.id, driver: sel.value });
            await refresh();
          }),
        ),
      );
    }
  }
  d.append(a);
}
function editor(o) {
  editing = o?.id || null;
  const f = $('order-form');
  f.reset();
  f.elements.channel.value = o?.channel || 'Delivery';
  f.elements.channel.disabled = !!o;
  const v = o?.delivery || {};
  f.elements.customer.value = o?.customer || '';
  f.elements.phone.value = v.phone || '';
  f.elements.address.value = v.address || '';
  f.elements.zone.replaceChildren(
    new Option('Taxa manual', ''),
    ...snapshot.zones.map((z) => new Option(z.name + ' · ' + money(z.fee), z.id)),
  );
  f.elements.zone.value = v.zone || '';
  f.elements.fee.value = (v.fee || 0) / 100;
  f.elements.driver.replaceChildren(
    new Option('Sem entregador', ''),
    ...snapshot.drivers.filter((x) => x.active).map((x) => new Option(x.name, x.id)),
  );
  f.elements.driver.value = v.driver || '';
  $('saved-customer').replaceChildren(
    new Option('Novo cliente', ''),
    ...snapshot.customers.map((c) => new Option(c.name + ' · ' + c.phone, c.id)),
  );
  channel();
  $('editor').showModal();
}
function channel() {
  const f = $('order-form'),
    is = f.elements.channel.value === 'Delivery';
  $('delivery-fields').hidden = !is;
  f.elements.address.required = is;
  f.elements.phone.required = is;
  f.elements.fee.disabled = !!f.elements.zone.value || !is;
}
$('order-form').elements.channel.onchange = $('order-form').elements.zone.onchange = channel;
$('saved-customer').onchange = () => {
  const c = snapshot.customers.find((x) => x.id === $('saved-customer').value);
  if (c) {
    const f = $('order-form');
    f.elements.customer.value = c.name;
    f.elements.phone.value = c.phone;
    f.elements.address.value = c.address;
  }
};
$('order-form').onsubmit = locked(async (e) => {
  const form = e.target,
    v = new FormData(form),
    channel = form.elements.channel.value;
  const data = {
    customer: v.get('customer'),
    phone: v.get('phone'),
    address: v.get('address'),
    zone: v.get('zone'),
    driver: v.get('driver'),
    fee: v.has('fee') ? cents(v.get('fee')) : 0,
  };
  if (editing) {
    await act('delivery.details', { id: editing, ...data });
  } else {
    const o = await act('delivery.create', { channel, ...data });
    editing = o.id;
  }
  selected = editing;
  $('editor').close();
  await refresh();
  feedback('Pedido salvo.');
});
$('driver-form').onsubmit = locked(async (e) => {
  const v = new FormData(e.target);
  await act('delivery.driver', { id: crypto.randomUUID(), name: v.get('name'), phone: v.get('phone') });
  e.target.reset();
  await refresh();
});
$('zone-form').onsubmit = locked(async (e) => {
  const v = new FormData(e.target);
  await act('delivery.zone', { id: crypto.randomUUID(), name: v.get('name'), fee: cents(v.get('fee')) });
  e.target.reset();
  await refresh();
});
$('new').onclick = () => {
  if (snapshot) editor(null);
};
$('editor-close').onclick = () => $('editor').close();
$('search').oninput = render;
livePage(refresh);
