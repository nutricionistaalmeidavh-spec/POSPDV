import { livePage, $, load, act, feedback, metric, button, locked, money, escape, openCash } from './ui.js';
import { cents } from './ui-model.js';
import { promptDialog } from './dialogs.js';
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
// Retirada vendida direto no caixa não passa pelo fluxo de entrega.
const statusOf = (o) =>
  labels[o.delivery?.status] ||
  { paid: 'Pago no caixa', cancelled: 'Cancelado' }[o.status] ||
  'Completar dados';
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
      escape(statusOf(o)) +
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
  const customerRoot = $('customers');
  customerRoot.replaceChildren(
    button(
      'Novo cliente',
      locked(async () => {
        const name = await promptDialog('Nome do cliente');
        if (!name) return;
        const phone = await promptDialog('Telefone', '', { inputMode: 'tel' });
        if (!phone) return;
        await act('customer.save', { name, phone });
        await refresh();
      }),
    ),
  );
  for (const c of snapshot.customers) {
    const row = document.createElement('div');
    row.className = 'detail-line';
    const label = document.createElement('span');
    label.className = 'grow';
    label.textContent = c.name + ' · ' + c.phone + ' · ' + (c.address || 'Sem endereço');
    row.append(
      label,
      button(
        'Editar',
        locked(async () => {
          const name = await promptDialog('Nome', c.name);
          if (!name) return;
          const phone = await promptDialog('Telefone', c.phone, { inputMode: 'tel' });
          if (!phone) return;
          await act('customer.save', { id: c.id, name, phone });
          await refresh();
        }),
      ),
      button('Endereços', () => customerAddresses(c)),
    );
    if (snapshot.actor?.role === 'admin')
      row.append(
        button(
          'Histórico',
          locked(() => showHistory(c)),
        ),
      );
    customerRoot.append(row);
  }
}
function customerAddresses(c) {
  const dialog = document.createElement('dialog');
  const root = document.createElement('div');
  const h = document.createElement('h2');
  h.textContent = 'Endereços de ' + c.name;
  root.append(h);
  const save = (a) =>
    locked(async () => {
      const label = await promptDialog('Identificação (casa, trabalho...)', a?.label || 'Casa');
      if (!label) return;
      const address = await promptDialog('Endereço completo', a?.address || '');
      if (!address) return;
      await act('customer.addressSave', {
        id: c.id,
        addressId: a?.id,
        label,
        address,
        primary: confirm('Definir como endereço principal?'),
      });
      dialog.close();
      await refresh();
    });
  root.append(button('Novo endereço', save()));
  for (const a of c.addresses ||
    (c.address ? [{ id: 'legacy', label: 'Principal', address: c.address }] : [])) {
    const row = document.createElement('div');
    row.className = 'detail-line';
    const label = document.createElement('span');
    label.textContent = a.label + ': ' + a.address;
    row.append(
      label,
      button('Editar', save(a)),
      button(
        'Remover',
        locked(async () => {
          if (!confirm('Remover endereço do cadastro? Os pedidos antigos permanecem.')) return;
          await act('customer.addressRemove', { id: c.id, addressId: a.id });
          dialog.close();
          await refresh();
        }),
        'danger',
      ),
    );
    root.append(row);
  }
  root.append(button('Fechar', () => dialog.close()));
  dialog.append(root);
  document.body.append(dialog);
  dialog.addEventListener('close', () => dialog.remove(), { once: true });
  dialog.showModal();
}
async function showHistory(c) {
  const dialog = document.createElement('dialog');
  const root = document.createElement('div');
  const h = document.createElement('h2');
  h.textContent = 'Histórico de ' + c.name;
  root.append(h);
  const list = document.createElement('div'),
    more = button(
      'Carregar mais',
      locked(async () => page()),
    );
  let next = null;
  async function page() {
    const url = '/api/customer/history?id=' + encodeURIComponent(c.id) + (next ? '&before=' + next : '');
    const r = await fetch(url);
    const data = await r.json();
    if (!r.ok) throw Error(data.error);
    for (const o of data.orders) {
      const p = document.createElement('p');
      p.textContent =
        '#' +
        o.number +
        ' · ' +
        new Date(o.at).toLocaleDateString('pt-BR') +
        ' · ' +
        ({ paid: 'Pago', open: 'Em aberto', cancelled: 'Cancelado', merged: 'Unida a outra' }[o.status] ||
          o.status) +
        ' · ' +
        money(o.total - o.returned) +
        ' · ' +
        o.items.map((i) => i.qty + '× ' + i.name).join(', ');
      list.append(p);
    }
    next = data.next;
    more.hidden = !next;
    if (!list.children.length) list.textContent = 'Nenhum pedido vinculado.';
  }
  root.append(
    list,
    more,
    button('Fechar', () => dialog.close()),
  );
  await page();
  dialog.append(root);
  document.body.append(dialog);
  dialog.addEventListener('close', () => dialog.remove(), { once: true });
  dialog.showModal();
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
    escape(statusOf(o)) +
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
$('saved-customer').onchange = async () => {
  const c = snapshot.customers.find((x) => x.id === $('saved-customer').value);
  if (c) {
    const f = $('order-form');
    f.elements.customer.value = c.name;
    f.elements.phone.value = c.phone;
    const addresses = c.addresses || (c.address ? [{ label: 'Principal', address: c.address }] : []);
    f.elements.address.value = c.address || '';
    if (addresses.length > 1) {
      const choice = await promptDialog(
        'Endereço da entrega:\n' +
          addresses.map((a, i) => i + 1 + ' — ' + a.label + ': ' + a.address).join('\n'),
        '1',
      );
      const a = addresses[Number(choice) - 1];
      if (a) f.elements.address.value = a.address;
    }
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
