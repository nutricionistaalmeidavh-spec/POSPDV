import { confirmPix } from './pix-dialog.js';
import { returnPreview } from './returns-model.js';
import { itemBalances } from './checkout-model.js';
import { advancedPayment } from './checkout-ui.js';
import { livePage, $, load, act, feedback, metric, button, locked, money, escape, openCash } from './ui.js';
import { searchOrders, queryProducts } from './api.js';
import { patchHTML, reconcileRows, renderIfChanged, setFlag } from './dom-patch.js';
import { filterOrders, tableView, cents } from './ui-model.js';
const outstanding = (o) => o.total - o.payments.reduce((n, p) => n + p.amount, 0);
let paymentRequest,
  paymentItems = null;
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
async function search(more = false, redraw = true) {
  const q = $('search').value.trim(),
    status = $('filter').value;
  const my = ++searchSeq;
  if (!q && status === 'open') {
    remote = null;
    if (redraw) render();
    return;
  }
  const r = await searchOrders({ q, status, limit: 50, before: more ? remote?.next : null });
  if (my !== searchSeq) return;
  remote = more && remote ? { orders: [...remote.orders, ...r.orders], next: r.next } : r;
  if (redraw) render();
}
async function refresh(force = false) {
  snapshot = await load('orders', force);
  if (remote) await search(false, false).catch(() => {});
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
  if (o.status === 'open' && o.payments.length)
    d.append(document.createTextNode('Saldo pendente: ' + money(outstanding(o))));
  if (o.status === 'paid') {
    d.append(
      button(
        'Compartilhar comprovante',
        locked(async () => {
          const c = snapshot.customers.find((v) => v.id === o.customerId);
          const summary = [
            'POSPDV · Comprovante não fiscal #' + o.number,
            ...o.items.map((i) => i.qty + '× ' + i.name + ' · ' + money(i.total)),
            'Total: ' + money(o.total),
            ...(o.returns || []).map((r) => 'Devolução: ' + money(r.amount)),
          ].join('\n');
          const raw = prompt(
            'Telefone com DDD (WhatsApp), ou deixe vazio para copiar',
            c?.phone || o.delivery?.phone || '',
          );
          if (raw === null) return;
          if (!raw.trim()) {
            await navigator.clipboard.writeText(summary);
            feedback('Comprovante copiado.');
            return;
          }
          let phone = raw.replace(/\D/g, '');
          if (phone.length === 10 || phone.length === 11) phone = '55' + phone;
          if (!/^[0-9]{12,15}$/.test(phone)) throw Error('Telefone inválido');
          if (confirm('Abrir WhatsApp com o comprovante? Revise antes de enviar.'))
            window.open(
              'https://wa.me/' + phone + '?text=' + encodeURIComponent(summary),
              '_blank',
              'noopener,noreferrer',
            );
        }),
      ),
    );
  }
  if (o.reason)
    d.insertAdjacentHTML('beforeend', '<p class="danger-text">Motivo: ' + escape(o.reason) + '</p>');
  if (o.status === 'paid' && snapshot.actor?.role === 'admin') {
    for (const r of o.returns || []) {
      const p = document.createElement('p');
      p.textContent = 'Devolução · ' + money(r.amount) + ' · ' + r.reason;
      d.append(p);
    }
    d.append(
      button(
        'Devolver / estornar venda',
        locked(() => returnDialog(o)),
        'danger',
      ),
    );
  }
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
          if (o.payments.length) return payment(o);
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
    if (['Mesa', 'Comanda'].includes(o.channel)) {
      a.append(
        button(
          'Dividir por pessoa',
          locked(async () => {
            const raw = prompt('Quantas pessoas vão dividir o saldo?');
            if (!raw) return;
            const n = Number(raw);
            if (!Number.isInteger(n) || n < 2 || n > 50) throw Error('Informe de 2 a 50 pessoas');
            await payment(o, Math.ceil(outstanding(o) / n));
          }),
        ),
        button(
          'Pagar por itens',
          locked(async () => {
            if (o.payments.length && o.paymentMode !== 'items')
              throw Error('Pagamento por valor já iniciado');
            const choices = o.items.filter((i) => !(o.paidItemIds || []).includes(i.id));
            const raw = prompt(
              choices.map((i, n) => n + 1 + ' — ' + i.name + ' × ' + i.qty).join('\n') +
                '\nInforme os números dos itens (separados por vírgula):',
            );
            if (!raw) return;
            const indexes = raw.split(',').map((v) => Number(v.trim()) - 1);
            if (
              indexes.some((i) => !Number.isInteger(i) || !choices[i]) ||
              new Set(indexes).size !== indexes.length
            )
              throw Error('Seleção inválida');
            await payment(
              o,
              null,
              indexes.map((i) => choices[i].id),
            );
          }),
        ),
      );
      const targets = snapshot.orders.filter(
        (x) =>
          x.id !== o.id &&
          x.status === 'open' &&
          !x.payments.length &&
          ['Mesa', 'Comanda'].includes(x.channel),
      );
      if (targets.length && o.items.length && !o.payments.length) {
        const section = document.createElement('div');
        section.className = 'panel';
        const title = document.createElement('h3');
        title.textContent = 'Transferir item';
        const item = document.createElement('select');
        item.setAttribute('aria-label', 'Item a transferir');
        for (const i of o.items) item.add(new Option(i.qty + '× ' + i.name, i.id));
        const target = document.createElement('select');
        target.setAttribute('aria-label', 'Comanda de destino');
        for (const x of targets) target.add(new Option('#' + x.number + ' · ' + local(x), x.id));
        section.append(
          title,
          item,
          target,
          button(
            'Transferir item',
            locked(async () => {
              if (!confirm('Transferir item? Confira a produção e as comandas.')) return;
              await act('order.transferItem', { id: o.id, to: target.value, itemId: item.value });
              await refresh();
              feedback('Item transferido.');
            }),
          ),
        );
        d.append(section);
      }
    }
    d.append(a);
  }
}
async function returnDialog(o) {
  const products = [];
  const codes = [...new Set(o.items.map((i) => i.code))];
  for (let i = 0; i < codes.length; i += 100)
    products.push(...(await queryProducts({ codes: codes.slice(i, i + 100) })).products);
  const dialog = document.createElement('dialog');
  const form = document.createElement('form');
  const title = document.createElement('h2');
  title.textContent = 'Devolução / estorno da venda #' + o.number;
  form.append(title);
  const controls = [];
  for (const item of o.items) {
    const returned = (o.returns || []).reduce(
      (n, r) => n + (r.lines.find((l) => l.itemId === item.id)?.qtyMilli || 0),
      0,
    );
    const max = (Math.round(item.qty * 1000) - returned) / 1000;
    if (!max) continue;
    const row = document.createElement('div');
    row.className = 'formrow';
    const label = document.createElement('label');
    label.className = 'field';
    label.textContent = item.name + ' · saldo ' + max;
    const qty = document.createElement('input');
    qty.type = 'number';
    qty.min = 0;
    qty.max = max;
    qty.step = item.saleUnit === 'kg' ? '.001' : '1';
    qty.value = '0';
    qty.required = true;
    label.append(qty);
    row.append(label);
    const restock = document.createElement('input');
    restock.type = 'checkbox';
    const restockLabel = document.createElement('label');
    restockLabel.append(restock, document.createTextNode(' Devolver ao estoque'));
    restock.disabled =
      !products.some((p) => p.code === item.code && p.stockQty != null) ||
      item.recipeKnown ||
      item.consumption?.length ||
      item.components?.length;
    row.append(restockLabel);
    form.append(row);
    controls.push({ item, qty, restock });
  }
  const reason = document.createElement('textarea');
  reason.required = true;
  reason.maxLength = 500;
  reason.placeholder = 'Motivo obrigatório';
  const method = document.createElement('select');
  method.setAttribute('aria-label', 'Meio do estorno');
  for (const [k, v] of Object.entries(methods).filter(([k]) => k !== 'fiado')) method.add(new Option(v, k));
  const settle = document.createElement('input');
  settle.type = 'checkbox';
  const settleLabel = document.createElement('label');
  settleLabel.append(
    settle,
    document.createTextNode(' Confirmo que o valor foi devolvido ao cliente agora (manual)'),
  );
  const preview = document.createElement('p');
  const submit = document.createElement('button');
  submit.className = 'btn danger';
  submit.textContent = 'Registrar devolução';
  const rows = () =>
    controls
      .filter((r) => Number(r.qty.value) > 0)
      .map((r) => ({ itemId: r.item.id, qty: Number(r.qty.value), restock: r.restock.checked }));
  function update() {
    try {
      const result = returnPreview(o, rows());
      preview.textContent = 'Total a devolver/abater: ' + money(result.amount);
      submit.disabled = false;
    } catch {
      preview.textContent = 'Selecione quantidades válidas.';
      submit.disabled = true;
    }
  }
  form.oninput = update;
  form.append(
    reason,
    method,
    settleLabel,
    preview,
    submit,
    button('Voltar', () => dialog.close()),
  );
  const returnId = crypto.randomUUID();
  form.onsubmit = locked(async (e) => {
    e.preventDefault();
    const lines = rows(),
      result = returnPreview(o, lines);
    if (
      !confirm(
        'Registrar devolução de ' +
          money(result.amount) +
          '? Sem confirmação de pagamento, será gerada conta a pagar.',
      )
    )
      return;
    await act('order.return', {
      id: o.id,
      returnId,
      lines,
      expectedAmount: result.amount,
      reason: reason.value,
      method: method.value,
      settleNow: settle.checked,
    });
    dialog.close();
    await refresh();
    feedback('Devolução registrada.');
  });
  update();
  dialog.append(form);
  document.body.append(dialog);
  dialog.addEventListener('close', () => dialog.remove(), { once: true });
  dialog.showModal();
}
function render() {
  if (!snapshot) return;
  const os = snapshot.orders,
    open = os.filter((o) => o.status === 'open'),
    paid = os.filter((o) => o.status === 'paid');
  patchHTML(
    $('metrics'),
    metric('Em aberto', open.length, true) +
      metric('Consumo aberto', money(open.reduce((s, o) => s + o.total, 0))) +
      metric('Pagas (turno/24h)', paid.length) +
      metric('Total pago (turno/24h)', money(paid.reduce((s, o) => s + o.total, 0))),
  );
  const filtered = remote ? remote.orders : filterOrders(os, 'open', '', snapshot.tables);
  const entries = remote?.next != null ? [...filtered, { id: '__more', more: true }] : filtered;
  reconcileRows(
    $('orders'),
    entries,
    (o) => o.id,
    (o) =>
      JSON.stringify(
        o.more
          ? ['more']
          : [
              o.id,
              o.number,
              local(o),
              o.customer,
              o.createdAt,
              o.status,
              o.closeRequested,
              o.total,
              selected === o.id,
            ],
      ),
    (o) => {
      if (o.more) {
        const tr = document.createElement('tr'),
          td = document.createElement('td');
        td.colSpan = 6;
        td.append(button('Carregar mais', () => search(true).catch((e) => feedback(e.message, true))));
        tr.append(td);
        return tr;
      }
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
      return tr;
    },
  );
  setFlag($('empty'), 'hidden', !!filtered.length);
  const chosen = order();
  renderIfChanged(
    $('details'),
    [
      chosen,
      snapshot.actor,
      snapshot.devices,
      snapshot.tables,
      snapshot.customers?.find((c) => c.id === chosen?.customerId),
    ],
    () => detail(chosen),
  );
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
  Object.entries(methods)
    .filter(([k]) => k !== 'fiado')
    .forEach(([k, v]) => sel.add(new Option(v, k)));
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
    const sum = lines().reduce((s, p) => s + p.amount, 0);
    const rest = outstanding(payOrder) - sum;
    $('remaining').textContent =
      rest === 0 ? 'Valor completo' : (rest > 0 ? 'Falta: ' : 'Excesso: ') + money(Math.abs(rest));
    $('pay-submit').disabled =
      rest < 0 ||
      (rest > 0 && (!['Mesa', 'Comanda'].includes(payOrder.channel) || !sum)) ||
      !$('payments').children.length;
  } catch {
    $('remaining').textContent = 'Informe valores válidos.';
    $('pay-submit').disabled = true;
  }
}
async function payment(o, suggested = null, ids = null) {
  if (
    !o.payments.length &&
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
  paymentRequest = crypto.randomUUID();
  paymentItems = ids;
  if (ids)
    suggested = itemBalances(o)
      .filter((i) => ids.includes(i.id))
      .reduce((n, i) => n + i.amount, 0);
  $('pay-total').textContent = 'Comanda #' + o.number + ' — saldo ' + money(outstanding(o));
  $('payments').replaceChildren();
  payRow(suggested ?? outstanding(o));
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
  const partial = payments.reduce((n, p) => n + p.amount, 0) < outstanding(payOrder);
  if (partial && !confirm('Registrar pagamento parcial e manter a comanda aberta?')) return;
  await act('order.pay', {
    id: payOrder.id,
    payments,
    partial,
    requestId: paymentRequest,
    ...(paymentItems ? { itemIds: paymentItems } : {}),
  });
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
livePage(refresh, () => true, ['orders', 'tables', 'customers', 'products', 'shifts']);
