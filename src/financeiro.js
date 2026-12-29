import { preferences } from './platform.js';
import { renderAdvancedFinance } from './finance-advanced-ui.js';
import { heldService } from './customer-account.js';
import { installCustomerAccounts } from './customer-account-ui.js';
import { installRecurrence } from './recurrence-ui.js';
import { accountBalance, filterAccounts, financeBuckets, projectedFlow } from './finance-board.js';
import { livePage, $, load, act, feedback, metric, button, locked, money, escape } from './ui.js';
import { cents, brDate } from './ui-model.js';
import { promptDialog } from './dialogs.js';
let snapshot, mode, accountId, selected, serviceRecipient, serviceRequest;
const dt = (n) => (n == null ? '—' : new Date(n).toLocaleString('pt-BR'));
const balance = accountBalance;
const methods = {
  cash: 'Dinheiro',
  pix: 'Pix',
  credit: 'Crédito',
  debit: 'Débito',
  other: 'Outro',
  fiado: 'Fiado',
};
const localDate = () =>
  new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Sao_Paulo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
const renderCustomerAccounts = installCustomerAccounts({
  snapshot: () => snapshot,
  refresh,
  today: localDate,
});
async function refresh() {
  snapshot = await load();
  render();
}
// Lucro das vendas pagas no turno. Só o administrador vê custos.
async function shiftProfitText(id) {
  const r = await fetch('/api/shift/profit?id=' + encodeURIComponent(id), { cache: 'no-store' });
  const v = await r.json();
  if (!r.ok) throw Error(v.error);
  if (v.sales && v.withoutCost === v.sales) return 'custo não informado';
  return (
    money(v.profit) +
    (v.withoutCost
      ? ' (sem contar ' + v.withoutCost + (v.withoutCost === 1 ? ' venda' : ' vendas') + ' sem custo)'
      : '')
  );
}
let profitTurn = 0;
async function renderShiftProfit(shift) {
  const el = $('shift-profit');
  const turn = ++profitTurn;
  if (!shift || snapshot.actor?.role !== 'admin') {
    el.hidden = true;
    return;
  }
  try {
    const text = await shiftProfitText(shift.id);
    if (turn !== profitTurn) return;
    el.innerHTML = 'Lucro das vendas do turno <b>' + escape(text) + '</b>';
    el.hidden = false;
  } catch {
    if (turn === profitTurn) el.hidden = true;
  }
}
async function closedMessage(shift) {
  if (snapshot.actor?.role !== 'admin' || !shift?.id) return 'Caixa fechado.';
  try {
    return 'Caixa fechado. Lucro das vendas do turno: ' + (await shiftProfitText(shift.id)) + '.';
  } catch {
    return 'Caixa fechado.';
  }
}
function render() {
  if (!snapshot) return;
  const cashier = snapshot.actor?.role !== 'admin';
  $('new-account').disabled = cashier;
  $('service-panel').hidden = cashier;
  if (!cashier) renderService();
  $('finance-planning').hidden = cashier;
  if (!cashier) renderPlanning();
  $('customer-accounts').hidden = cashier;
  if (!cashier) renderCustomerAccounts();
  $('finance-advanced').hidden = cashier;
  if (!cashier) renderAdvancedFinance($('finance-advanced'), snapshot, refresh);
  const open = snapshot.shifts.find((x) =>
      snapshot.multiCash ? x.id === snapshot.currentShiftId : x.closedAt == null,
    ),
    summary = snapshot.shiftSummaries.find((x) => x.id === open?.id);
  const blind = open?.blind === true && snapshot.actor?.role === 'cashier';
  const due = snapshot.accounts.filter((a) => !a.cancelled && balance(a) > 0);
  $('metrics').innerHTML =
    metric('Turno', open ? 'Aberto' : 'Fechado', true) +
    metric('Dinheiro esperado', blind ? 'Oculto' : money(summary?.expected || 0)) +
    metric('A pagar', money(due.filter((a) => a.kind === 'payable').reduce((n, a) => n + balance(a), 0))) +
    metric(
      'A receber',
      money(due.filter((a) => a.kind === 'receivable').reduce((n, a) => n + balance(a), 0)),
    );
  $('shift').innerHTML = blind
    ? '<p>Fechamento cego ativo. Informe os valores conferidos sem consultar o saldo esperado.</p>'
    : open
      ? '<p>Aberto em ' +
        dt(open.openedAt) +
        '</p><div class="summary-total">Dinheiro esperado <strong>' +
        money(summary.expected) +
        '</strong></div><div class="detail-line">Saldo inicial <b>' +
        money(open.opening) +
        '</b></div>' +
        Object.entries(summary.payments)
          .map(([k, v]) => '<div class="detail-line">' + methods[k] + '<b>' + money(v) + '</b></div>')
          .join('') +
        '<div class="detail-line">Suprimentos <b>' +
        money(summary.supplies) +
        '</b></div><div class="detail-line">Sangrias <b>' +
        money(summary.withdrawals) +
        '</b></div><div class="detail-line">Liquidações em dinheiro (líquido) <b>' +
        money(summary.cashSettled) +
        '</b></div>'
      : '<p class="empty">Abra o turno antes de receber pagamentos.</p>';
  renderShiftProfit(open);
  const actions = $('shift-actions');
  actions.replaceChildren();
  if (open)
    actions.append(
      button('Suprimento', () => cash('supply')),
      button('Sangria', () => cash('withdrawal')),
      button('Fechar caixa', () => cash('close'), 'primary'),
      ...(!open.blind ? [button('Contar cédulas e moedas', locked(closeByDenominations))] : []),
    );
  else actions.append(button('Abrir caixa', () => cash('open'), 'primary'));
  $('shifts').innerHTML = snapshot.shifts
    .slice()
    .reverse()
    .map(
      (sh) =>
        '<tr><td>' +
        dt(sh.openedAt) +
        '</td><td>' +
        dt(sh.closedAt) +
        '</td><td>' +
        (sh.blind && sh.closedAt == null && snapshot.actor?.role === 'cashier'
          ? 'Oculto'
          : money(sh.expected ?? snapshot.shiftSummaries.find((x) => x.id === sh.id)?.expected ?? 0)) +
        '</td><td>' +
        (sh.counted == null ? '—' : money(sh.counted)) +
        '</td><td>' +
        (sh.difference == null ? '—' : money(sh.difference)) +
        '</td></tr>',
    )
    .join('');
  $('cash-consolidated').hidden = !snapshot.allShiftSummaries;
  $('cash-consolidated').replaceChildren();
  if (snapshot.allShiftSummaries) {
    const heading = document.createElement('h3');
    heading.textContent = 'Consolidação gerencial dos caixas';
    $('cash-consolidated').append(heading);
    for (const sh of snapshot.allShiftSummaries) {
      const row = document.createElement('p');
      row.textContent =
        (sh.operator || sh.terminalId) +
        ' · ' +
        (sh.closed ? 'Fechado' : 'Aberto') +
        ' · Dinheiro esperado: ' +
        money(sh.expected);
      $('cash-consolidated').append(row);
    }
  }
  $('moves').innerHTML = snapshot.cashMoves
    .slice()
    .reverse()
    .map(
      (m) =>
        '<div class="detail-line"><span>' +
        dt(m.at) +
        ' · ' +
        (m.kind === 'supply' ? 'Suprimento' : 'Sangria') +
        ' · ' +
        escape(m.reason) +
        '</span><b>' +
        money(m.amount) +
        '</b></div>',
    )
    .join('');
  $('accounts').replaceChildren();
  for (const a of filtered().slice().reverse()) {
    const tr = document.createElement('tr');
    tr.innerHTML =
      '<td><b>' +
      escape(a.name) +
      '</b><br><small>' +
      (a.kind === 'payable' ? 'A pagar' : 'A receber') +
      ' · ' +
      (a.cancelled ? 'Cancelada' : balance(a) ? 'Em aberto' : 'Liquidada') +
      '</small></td><td>' +
      escape(brDate(a.due)) +
      '</td><td>' +
      money(balance(a)) +
      '</td>';
    const td = document.createElement('td');
    td.append(
      button('Ver', () => {
        selected = a.id;
        render();
      }),
    );
    tr.append(td);
    $('accounts').append(tr);
  }
  detail(snapshot.accounts.find((a) => a.id === selected));
}
function downloadReceipt(p) {
  const a = document.createElement('a');
  a.href = '/api/service/receipt.pdf?' + new URLSearchParams({ id: p.id });
  a.download = 'repasse-' + p.id + '.pdf';
  a.click();
}
function renderService() {
  const accounts = snapshot.accounts.filter((a) => a.category === 'service' && a.service && !a.cancelled);
  const held = heldService(snapshot.accounts);
  const balances = new Map();
  const payouts = new Map();
  for (const a of accounts) {
    const id = a.service.recipientId;
    const row = balances.get(id) || {
      id,
      name: a.service.recipient,
      accrued: 0,
      pending: 0,
      paid: 0,
      held: 0,
    };
    row.accrued += a.amount;
    row.pending += balance(a) - (held.get(a.id) || 0);
    row.held += held.get(a.id) || 0;
    row.paid += a.amount - balance(a);
    balances.set(id, row);
    for (const x of a.settlements) {
      const id = x.payoutId || x.id;
      const p = payouts.get(id) || { ...x, id, recipient: a.service.recipient, amount: 0, orders: [] };
      p.amount += x.amount;
      p.orders.push({ number: a.service.orderNumber, amount: x.amount });
      payouts.set(id, p);
    }
  }
  const rows = [...balances.values()];
  $('service-metrics').innerHTML =
    metric('Cobrado', money(rows.reduce((n, x) => n + x.accrued, 0))) +
    metric('Repassado', money(rows.reduce((n, x) => n + x.paid, 0))) +
    metric('A repassar', money(rows.reduce((n, x) => n + x.pending, 0))) +
    metric('Aguardando fiado', money(rows.reduce((n, x) => n + x.held, 0)));
  $('service-balances').replaceChildren();
  for (const row of rows) {
    const div = document.createElement('div');
    div.className = 'detail-line';
    const label = document.createElement('span');
    label.textContent =
      row.name +
      ' · Repassado: ' +
      money(row.paid) +
      ' · Saldo: ' +
      money(row.pending) +
      (row.held ? ' · Aguardando fiado: ' + money(row.held) : '');
    const pay = button('Repassar', () => {
      serviceRecipient = row;
      serviceRequest = crypto.randomUUID();
      const f = $('service-payout-form');
      f.reset();
      $('service-recipient').textContent = row.name + ' — disponível: ' + money(row.pending);
      f.elements.amount.value = row.pending / 100;
      f.elements.amount.max = row.pending / 100;
      $('service-dialog').showModal();
    });
    pay.disabled = row.pending <= 0;
    div.append(label, pay);
    $('service-balances').append(div);
  }
  if (!rows.length) $('service-balances').textContent = 'Nenhuma taxa recebida.';
  $('service-payouts').replaceChildren();
  for (const p of [...payouts.values()].sort((a, b) => b.at - a.at)) {
    const div = document.createElement('div');
    div.className = 'detail-line';
    const label = document.createElement('span');
    label.textContent = dt(p.at) + ' · ' + p.recipient + ' · ' + money(p.amount) + ' · ' + methods[p.method];
    div.append(
      label,
      button('Comprovante', () => downloadReceipt(p)),
    );
    $('service-payouts').append(div);
  }
  if (!payouts.size) $('service-payouts').textContent = 'Nenhum repasse registrado.';
}
$('service-payout-form').onsubmit = locked(async (e) => {
  const f = new FormData(e.target);
  const p = await act('finance.servicePayout', {
    recipientId: serviceRecipient.id,
    requestId: serviceRequest,
    amount: cents(f.get('amount')),
    method: f.get('method'),
    reason: f.get('reason'),
  });
  $('service-dialog').close();
  await refresh();
  feedback('Repasse registrado. O comprovante está disponível no histórico.');
  if (p?.id && confirm('Baixar comprovante do repasse?')) downloadReceipt(p);
});
const filterIds = ['filter', 'account-status', 'account-from', 'account-to', 'account-search'];
const filterKey = () => 'pospdv-finance-filter:' + (snapshot?.actor?.name || 'local');
function filters() {
  const [kind, status, from, to, q] = filterIds.map((id) => $(id).value);
  return { kind, status, from, to, q };
}
function filtered() {
  return filterAccounts(
    snapshot.accounts.filter((a) => a.category !== 'service'),
    filters(),
    localDate(),
  );
}
function renderPlanning() {
  const accounts = filtered();
  const flow = projectedFlow(accounts);
  $('projection').innerHTML =
    metric('Recebíveis previstos', money(flow.receivable)) +
    metric('Pagáveis previstos', money(flow.payable)) +
    metric('Saldo previsto', money(flow.net));
  const labels = {
    overdue: 'Vencidas',
    upcoming: 'A vencer',
    partial: 'Parciais',
    settled: 'Liquidadas',
    cancelled: 'Canceladas',
  };
  const board = $('finance-board');
  board.replaceChildren();
  for (const [status, entries] of Object.entries(financeBuckets(accounts, localDate()))) {
    const column = document.createElement('section');
    column.className = 'panel';
    const heading = document.createElement('h3');
    heading.textContent = labels[status] + ' (' + entries.length + ')';
    column.append(heading);
    for (const a of entries) {
      const card = button(
        a.name +
          ' · ' +
          (a.kind === 'payable' ? 'A pagar' : 'A receber') +
          ' · vence ' +
          brDate(a.due) +
          ' · ' +
          money(balance(a)),
        () => {
          selected = a.id;
          render();
          $('account-detail').scrollIntoView({ block: 'nearest' });
        },
      );
      card.style.display = 'block';
      card.style.width = '100%';
      card.style.whiteSpace = 'normal';
      card.title = 'Vencimento: ' + brDate(a.due);
      column.append(card);
    }
    board.append(column);
  }
}
$('save-account-filter').onclick = () => {
  preferences.setItem(filterKey(), JSON.stringify(filterIds.map((id) => $(id).value)));
  feedback('Filtro favorito salvo neste dispositivo.');
};
$('load-account-filter').onclick = () => {
  try {
    const values = JSON.parse(preferences.getItem(filterKey()) || 'null');
    if (!Array.isArray(values) || values.length !== filterIds.length) throw Error('Nenhum filtro salvo.');
    filterIds.forEach((id, i) => ($(id).value = String(values[i] || '')));
    render();
  } catch (e) {
    feedback(e.message, true);
  }
};
$('clear-account-filter').onclick = () => {
  filterIds.forEach((id) => ($(id).value = ''));
  render();
};
for (const id of filterIds) $(id).oninput = render;

function detail(a) {
  const d = $('account-detail');
  d.replaceChildren();
  if (!a) return;
  d.innerHTML =
    '<h3>' +
    escape(a.name) +
    '</h3><div class="detail-line">Valor <b>' +
    money(a.amount) +
    '</b></div><div class="detail-line">Competência <b>' +
    escape(a.competence) +
    '</b></div><div class="detail-line">Centro de custo <b>' +
    escape(a.costCenter || 'Não informado') +
    '</b></div>' +
    a.settlements
      .map(
        (x) =>
          '<div class="detail-line">' +
          dt(x.at) +
          ' · ' +
          methods[x.method] +
          '<b>' +
          money(x.amount) +
          '</b></div>',
      )
      .join('');
  if (!a.cancelled && balance(a)) {
    const row = document.createElement('div');
    row.className = 'actions';
    row.append(
      button(
        'Liquidar',
        () => {
          accountId = a.id;
          $('settle-info').textContent = 'Saldo: ' + money(balance(a));
          $('settle-form').elements.amount.value = balance(a) / 100;
          $('settle-dialog').showModal();
        },
        'success',
      ),
    );
    if (a.recurrenceId && !a.settlements.length && !a.purchaseId && !a.service && !a.orderId)
      row.append(
        button('Editar este mês', () => {
          editingMonth = a.id;
          const f = $('edit-month-form').elements;
          f.amount.value = a.amount / 100;
          f.due.value = a.due;
          f.competence.value = a.competence;
          $('edit-month-info').textContent = a.name + ' · ' + a.due.slice(0, 7);
          $('edit-month-dialog').showModal();
        }),
      );
    if (
      !a.settlements.length &&
      !['sale_credit', 'sale_refund', 'commission', 'inventory_return'].includes(a.category) &&
      !a.purchaseId
    )
      row.append(
        button(
          'Cancelar conta',
          locked(async () => {
            const reason = await promptDialog('Motivo do cancelamento');
            if (reason?.trim()) {
              await act('finance.cancel', { id: a.id, reason });
              await refresh();
            }
          }),
          'danger',
        ),
      );
    d.append(row);
  }
}
function closeByDenominations() {
  const dialog = document.createElement('dialog');
  const form = document.createElement('form');
  const title = document.createElement('h2');
  title.textContent = 'Contagem de cédulas e moedas';
  const grid = document.createElement('div');
  grid.className = 'formrow';
  const total = document.createElement('p');
  const controls = [];
  for (const value of [20000, 10000, 5000, 2000, 1000, 500, 200, 100, 50, 25, 10, 5, 1]) {
    const label = document.createElement('label');
    label.className = 'field';
    label.textContent = money(value);
    const input = document.createElement('input');
    input.type = 'number';
    input.min = '0';
    input.max = '100000';
    input.step = '1';
    input.value = '0';
    input.required = true;
    label.append(input);
    grid.append(label);
    controls.push({ value, input });
  }
  const reason = document.createElement('textarea');
  reason.placeholder = 'Observação do fechamento (opcional)';
  reason.maxLength = 500;
  const values = () =>
    controls.map(({ value, input }) => ({ value, qty: Number(input.value) })).filter((r) => r.qty > 0);
  const sum = (rows) => rows.reduce((n, r) => n + r.value * r.qty, 0);
  const update = () => {
    total.textContent = 'Total contado: ' + money(sum(values()));
  };
  const submit = document.createElement('button');
  submit.className = 'btn primary';
  submit.textContent = 'Confirmar fechamento';
  form.append(
    title,
    grid,
    total,
    reason,
    submit,
    button('Cancelar', () => dialog.close()),
  );
  form.oninput = update;
  form.onsubmit = locked(async () => {
    const denominations = values();
    const counted = sum(denominations);
    if (!confirm('Fechar turno com ' + money(counted) + '?')) return;
    const closed = await act('cash.close', { counted, denominations, reason: reason.value });
    dialog.close();
    await refresh();
    feedback(await closedMessage(closed));
  });
  update();
  dialog.append(form);
  document.body.append(dialog);
  dialog.addEventListener('close', () => dialog.remove(), { once: true });
  dialog.showModal();
}
function cash(kind) {
  mode = kind;
  const f = $('cash-form');
  f.reset();
  $('cash-title').textContent = {
    open: 'Abrir caixa',
    close: 'Fechar caixa — dinheiro contado',
    supply: 'Registrar suprimento',
    withdrawal: 'Registrar sangria',
  }[kind];
  const movement = ['supply', 'withdrawal'].includes(kind);
  $('reason-field').hidden = !movement && kind !== 'close';
  f.elements.reason.required = movement;
  f.elements.amount.min = movement ? '.01' : '0';
  const blind =
    kind === 'close' &&
    snapshot.shifts.some(
      (sh) => sh.closedAt == null && sh.blind && (!snapshot.multiCash || sh.id === snapshot.currentShiftId),
    );
  $('cash-counts').hidden = !blind;
  for (const method of ['pix', 'credit', 'debit', 'other']) {
    const input = f.elements['count-' + method];
    input.disabled = !blind;
    input.required = blind;
  }
  $('cash-dialog').showModal();
}
$('cash-form').onsubmit = locked(async (e) => {
  const v = new FormData(e.target),
    n = cents(v.get('amount'));
  const counts = $('cash-counts').hidden
    ? undefined
    : {
        cash: n,
        ...Object.fromEntries(
          ['pix', 'credit', 'debit', 'other'].map((m) => [m, Math.round(Number(v.get('count-' + m)) * 100)]),
        ),
      };
  const result = await act(
    mode === 'open' ? 'cash.open' : mode === 'close' ? 'cash.close' : 'cash.move',
    mode === 'open'
      ? { opening: n }
      : mode === 'close'
        ? { counted: n, counts, reason: v.get('reason') }
        : { kind: mode, amount: n, reason: v.get('reason') },
  );
  $('cash-dialog').close();
  await refresh();
  const closed = mode === 'close' ? await closedMessage(result) : '';
  feedback(
    result?.reconciliation
      ? closed.replace('Caixa fechado.', 'Fechamento confirmado.') +
          ' ' +
          result.reconciliation
            .map((r) => methods[r.method] + ': diferença ' + money(r.difference))
            .join(' · ')
      : closed || 'Caixa atualizado.',
  );
});
const categories = {
  payable: {
    operating: 'Despesa operacional',
    inventory: 'Compra de estoque',
    investment: 'Investimento',
    other: 'Outra despesa',
  },
  receivable: {
    other_income: 'Outra receita',
    inventory_return: 'Crédito de fornecedor',
    other: 'Outro recebimento',
  },
};
function category() {
  const f = $('account-form');
  f.elements.category.replaceChildren(
    ...Object.entries(categories[f.elements.kind.value]).map(([k, v]) => new Option(v, k)),
  );
}
$('account-form').elements.kind.onchange = category;
const recurring = installRecurrence(
  $('account-form'),
  $('recurrence-months'),
  $('recurrence-total'),
  $('generate-months'),
);
let accountRequestId, editingMonth;
$('edit-month-form').onsubmit = locked(async (e) => {
  const v = new FormData(e.target);
  await act('finance.editMonth', {
    id: editingMonth,
    amount: cents(v.get('amount')),
    due: v.get('due'),
    competence: v.get('competence'),
  });
  $('edit-month-dialog').close();
  await refresh();
  feedback('Mês atualizado sem alterar os demais.');
});
$('new-account').onclick = () => {
  accountRequestId = crypto.randomUUID();
  const f = $('account-form');
  f.reset();
  f.elements.due.value = f.elements.competence.value = localDate();
  category();
  $('cost-centers').replaceChildren(
    ...[...new Set(snapshot.accounts.map((a) => a.costCenter).filter(Boolean))]
      .sort((a, b) => a.localeCompare(b, 'pt-BR'))
      .map((v) => new Option(v, v)),
  );
  recurring.reset();
  $('account-dialog').showModal();
};
$('account-form').onsubmit = locked(async (e) => {
  const v = Object.fromEntries(new FormData(e.target));
  await act('finance.create', {
    ...v,
    amount: cents(v.amount),
    repeat: Number(v.repeat),
    schedule: recurring.schedule(),
    requestId: accountRequestId,
  });
  $('account-dialog').close();
  await refresh();
  feedback('Conta registrada.');
});
$('settle-form').onsubmit = locked(async (e) => {
  const v = new FormData(e.target);
  await act('finance.settle', { id: accountId, amount: cents(v.get('amount')), method: v.get('method') });
  $('settle-dialog').close();
  await refresh();
  feedback('Liquidação registrada.');
});
for (const b of document.querySelectorAll('[data-close]')) b.onclick = () => $(b.dataset.close).close();
$('filter').onchange = render;
livePage(refresh);
