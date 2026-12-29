import { customerBalances, customerStatement, MAX_CREDIT_DAY } from './customer-account.js';
import { $, act, button, escape, feedback, locked, metric, money } from './ui.js';
import { brDate, cents } from './ui-model.js';
import { paymentLabels } from './checkout-model.js';
import { sumProfits } from './profit-model.js';

const VISIBLE = 100;
const when = (n) => new Date(n).toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' });

export function installCustomerAccounts({ snapshot, refresh, today }) {
  let selected = null;
  let requestId = null;
  let expected = 0;
  let profits = {};
  let profitKey = '';
  let profitRequest = 0;

  // O lucro vem das vendas, que ficam no banco; busca de novo só quando o fiado ou o cliente muda.
  async function loadProfits(state) {
    const key =
      (selected || '') +
      '|' +
      state.accounts
        .filter((a) => a.category === 'sale_credit')
        .map((a) => a.id + ':' + a.amount + ':' + a.settlements.length)
        .join();
    if (key === profitKey) return;
    profitKey = key;
    const request = ++profitRequest;
    try {
      const r = await fetch('/api/credit/profit?customer=' + encodeURIComponent(selected || ''), {
        cache: 'no-store',
      });
      const value = await r.json();
      if (!r.ok) throw Error(value.error);
      if (request !== profitRequest) return;
      profits = value.accounts;
      render();
    } catch (e) {
      if (request !== profitRequest) return;
      profitKey = '';
      feedback('Não foi possível calcular o lucro do fiado: ' + e.message, true);
    }
  }
  const profitOf = (state, match) =>
    sumProfits(state.accounts.filter((a) => profits[a.id] && match(a)).map((a) => profits[a.id]));
  const openCredit = (a) => a.amount > a.settlements.reduce((n, x) => n + x.amount, 0);
  // Valor parcial nunca aparece sozinho: diz quantas vendas ficaram de fora por falta de custo.
  const profitText = (t, field) =>
    (t.unknown && !t.expected ? 'Custo não informado' : money(t[field])) +
    (t.unknown && t.expected ? ' + ' + t.unknown + ' sem custo' : '');

  function render() {
    const state = snapshot();
    if (!state) return;
    const rows = customerBalances(state.accounts, state.customers, today(), $('credit-search').value);
    const all = customerBalances(state.accounts, state.customers, today());
    loadProfits(state);
    $('credit-metrics').innerHTML =
      metric('Fiado em aberto', money(all.reduce((n, c) => n + c.balance, 0)), true) +
      metric('Vencido', money(all.reduce((n, c) => n + c.overdue, 0))) +
      metric('Clientes devendo', String(all.length)) +
      metric('Lucro a receber', profitText(profitOf(state, openCredit), 'pending'));
    const day = $('credit-default-form').elements.creditDay;
    if (document.activeElement !== day) day.value = state.settings?.creditDay || '';
    const body = $('credit-customers');
    body.replaceChildren();
    for (const c of rows.slice(0, VISIBLE)) {
      const tr = document.createElement('tr');
      if (c.id === selected) tr.setAttribute('aria-selected', 'true');
      tr.innerHTML =
        '<td><b>' +
        escape(c.name) +
        '</b><br><small>' +
        escape(c.phone) +
        '</small></td><td>' +
        c.open +
        '</td><td>' +
        money(c.overdue) +
        '</td><td><b>' +
        money(c.balance) +
        '</b></td><td>' +
        escape(
          c.balance
            ? profitText(
                profitOf(state, (a) => a.customerId === c.id && openCredit(a)),
                'pending',
              )
            : '—',
        ) +
        '</td>';
      const td = document.createElement('td');
      td.append(
        button('Ver conta', () => {
          selected = c.id;
          render();
          $('credit-detail').scrollIntoView({ block: 'nearest' });
        }),
      );
      tr.append(td);
      body.append(tr);
    }
    $('credit-empty').hidden = rows.length > 0 && rows.length <= VISIBLE;
    $('credit-empty').textContent = rows.length
      ? 'Mostrando ' + VISIBLE + ' de ' + rows.length + ' clientes. Refine a busca.'
      : $('credit-search').value.trim()
        ? 'Nenhum cliente encontrado.'
        : 'Nenhum cliente com fiado em aberto. Busque pelo nome para definir o dia de vencimento.';
    detail(state);
  }

  function detail(state) {
    const root = $('credit-detail');
    const customer = state.customers.find((c) => c.id === selected);
    // Não descarta o dia que está sendo digitado quando a tela atualiza em tempo real.
    if (customer && root.dataset.customer === selected && root.contains(document.activeElement)) {
      if (document.activeElement.matches('input')) return;
    }
    root.replaceChildren();
    root.dataset.customer = customer?.id || '';
    if (!customer) return;
    const view = customerStatement(state.accounts, customer.id, today());
    const profit = profitOf(state, (a) => a.customerId === customer.id);
    const title = document.createElement('h3');
    title.textContent = 'Conta de ' + customer.name;
    const metrics = document.createElement('div');
    metrics.className = 'metrics';
    metrics.innerHTML =
      metric('Total em aberto', money(view.balance), true) +
      metric('Vencido', money(view.overdue)) +
      metric('Vendas em aberto', String(view.open)) +
      metric('Lucro previsto', profitText(profit, 'expected')) +
      metric('Lucro já recebido', profitText(profit, 'received')) +
      metric('Lucro a receber', profitText(profit, 'pending'));

    const form = document.createElement('form');
    form.className = 'formrow';
    form.id = 'credit-day-form';
    form.innerHTML =
      '<label class="field">Dia de vencimento deste cliente (1 a ' +
      MAX_CREDIT_DAY +
      ')<input name="creditDay" type="number" min="1" max="' +
      MAX_CREDIT_DAY +
      '" step="1" placeholder="Usar o padrão da loja" /></label>' +
      '<div class="actions"><button class="btn">Salvar dia</button></div>';
    form.elements.creditDay.value = customer.creditDay || '';
    form.onsubmit = locked(async () => {
      const value = form.elements.creditDay.value;
      await act('customer.creditDay', { id: customer.id, creditDay: value ? Number(value) : null });
      form.querySelector('button').focus();
      await refresh();
      feedback(
        value
          ? 'Novas vendas fiado deste cliente vencem no dia ' + value + ' do mês seguinte.'
          : 'Dia próprio removido. Vale o padrão da loja.',
      );
    });
    root.append(title, metrics, form);

    if (view.balance) {
      const actions = document.createElement('div');
      actions.className = 'actions';
      actions.append(button('Receber tudo ou parte', () => openReceive(customer, view), 'success'));
      root.append(actions);
    }
    root.append(
      table(
        'Vendas fiado',
        ['Data', 'Venda', 'Vencimento', 'Valor', 'Recebido', 'Saldo', 'Lucro previsto'],
        view.sales.map((v) => [
          when(v.at),
          v.name,
          brDate(v.due) + (v.overdue ? ' · vencida' : ''),
          money(v.amount),
          money(v.paid),
          money(v.balance),
          !profits[v.id]
            ? '…'
            : profits[v.id].expected === null
              ? 'Custo não informado'
              : money(profits[v.id].expected),
        ]),
        'Nenhuma venda fiado.',
      ),
      table(
        'Recebimentos',
        ['Data', 'Forma', 'Vendas', 'Valor'],
        view.payments.map((v) => [when(v.at), paymentLabels[v.method], String(v.sales), money(v.amount)]),
        'Nenhum recebimento.',
      ),
    );
  }

  function table(caption, heads, rows, empty) {
    const section = document.createElement('section');
    const title = document.createElement('h4');
    title.textContent = caption;
    section.append(title);
    if (!rows.length) {
      const p = document.createElement('p');
      p.className = 'empty';
      p.textContent = empty;
      section.append(p);
      return section;
    }
    const box = document.createElement('div');
    box.className = 'listbox';
    const cells = (tag, values) =>
      '<tr>' + values.map((v) => '<' + tag + '>' + escape(v) + '</' + tag + '>').join('') + '</tr>';
    box.innerHTML =
      '<table><thead>' +
      cells('th', heads) +
      '</thead><tbody>' +
      rows.map((r) => cells('td', r)).join('') +
      '</tbody></table>';
    section.append(box);
    return section;
  }

  function openReceive(customer, view) {
    requestId = crypto.randomUUID();
    expected = view.balance;
    const f = $('credit-form');
    f.reset();
    $('credit-title').textContent = 'Receber de ' + customer.name;
    $('credit-info').textContent =
      'Em aberto: ' +
      money(view.balance) +
      ' em ' +
      view.open +
      (view.open === 1 ? ' venda.' : ' vendas.') +
      ' Um valor menor quita primeiro os vencimentos mais antigos.';
    f.elements.amount.value = (view.balance / 100).toFixed(2);
    f.elements.amount.max = (view.balance / 100).toFixed(2);
    $('credit-dialog').showModal();
  }

  $('credit-form').onsubmit = locked(async (e) => {
    const v = new FormData(e.target);
    const result = await act('finance.settleCustomer', {
      customerId: selected,
      amount: cents(v.get('amount')),
      method: v.get('method'),
      expectedBalance: expected,
      requestId,
    });
    $('credit-dialog').close();
    await refresh();
    feedback(
      'Recebimento de ' +
        money(result.amount) +
        ' registrado. ' +
        (result.balance ? 'Restam ' + money(result.balance) + '.' : 'Conta quitada.'),
    );
  });
  $('credit-default-form').onsubmit = locked(async (e) => {
    const value = new FormData(e.target).get('creditDay');
    await act('settings.creditDay', { creditDay: value ? Number(value) : null });
    await refresh();
    feedback(
      value
        ? 'Novas vendas fiado vencem no dia ' + value + ' do mês seguinte, salvo cliente com dia próprio.'
        : 'Dia padrão removido. O vencimento volta a ser sugerido para hoje.',
    );
  });
  $('credit-search').oninput = render;
  return render;
}
