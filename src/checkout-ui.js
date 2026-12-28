import { paymentLabels, itemBalances, checkout } from './checkout-model.js';
import { money } from './api.js';
import { creditDayFor, nextCreditDue } from './customer-account.js';
import { cents } from './ui-model.js';
import { confirmPix } from './pix-dialog.js';
import { confirmDialog } from './dialogs.js';

const localDate = () =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date());

export async function advancedPayment(order, state) {
  const d = document.createElement('dialog');
  d.className = 'advanced-checkout';
  d.innerHTML =
    '<form method="dialog"><h2>Finalizar venda</h2><p data-base></p>' +
    '<label class="field">Divisão<select name="mode"><option value="mixed">Por valor</option>' +
    '<option value="items">Por produto / item</option></select></label>' +
    '<div data-rows></div><button type="button" class="btn" data-add>+ Forma de pagamento</button>' +
    '<label><input type="checkbox" name="applyFees" checked /> Aplicar taxas de cartão configuradas</label>' +
    '<label class="field" data-installments hidden>Parcelas do cartão de crédito<select name="creditInstallments"></select></label>' +
    '<fieldset data-credit hidden><legend>Venda fiado</legend>' +
    '<label class="field">Cliente cadastrado<select name="customerId"></select></label>' +
    '<label class="field">Vencimento<input type="date" name="creditDue" /></label>' +
    '<p class="muted">Se necessário, volte ao caixa e cadastre o cliente antes de concluir.</p></fieldset>' +
    '<div data-preview role="status"></div><div class="actions">' +
    '<button value="cancel" formnovalidate class="btn">Voltar</button>' +
    '<button type="button" class="btn success" data-submit>Conferir e receber</button></div></form>';
  const form = d.querySelector('form');
  const f = form.elements;
  const root = d.querySelector('[data-rows]');
  const add = d.querySelector('[data-add]');
  const submit = d.querySelector('[data-submit]');
  const credit = d.querySelector('[data-credit]');
  const preview = d.querySelector('[data-preview]');
  const cfg = state.settings?.paymentFees || {};
  f.creditInstallments.add(new Option('À vista (1x)', '1'));
  for (const p of cfg.creditPlans || [])
    f.creditInstallments.add(new Option(p.installments + 'x', String(p.installments)));
  d.querySelector('[data-base]').textContent =
    'Comanda #' + order.number + ' · Total antes das taxas de pagamento: ' + money(order.total);
  f.customerId.add(new Option('Selecione o cliente', ''));
  for (const c of state.customers || []) f.customerId.add(new Option(c.name + ' · ' + (c.phone || ''), c.id));
  if (order.serviceFee) {
    const note = document.createElement('p');
    note.className = 'muted';
    note.textContent =
      'A taxa de serviço pode entrar no fiado. O repasse ao garçom é liberado ' +
      (state.settings?.serviceCreditPayout === 'sale' ? 'já na venda.' : 'quando o cliente pagar.');
    credit.append(note);
  }
  f.customerId.value = order.customerId || '';
  if (order.delivery) f.customerId.disabled = true;
  // Com dia fixo (do cliente ou da loja), sugere o vencimento no mês seguinte; o operador ainda pode alterar.
  const suggestDue = () => {
    const customer = (state.customers || []).find((c) => c.id === f.customerId.value);
    f.creditDue.value = nextCreditDue(localDate(), creditDayFor(customer, state.settings));
  };
  suggestDue();
  f.customerId.onchange = suggestDue;
  f.creditDue.min = localDate();

  function row(item, amount = 0) {
    const r = document.createElement('div');
    r.className = 'payline';
    if (item) r.dataset.item = item.id;
    const label = document.createElement('span');
    label.textContent = item ? item.name + ' · ' + money(item.amount) : 'Parcela';
    const select = document.createElement('select');
    select.setAttribute('aria-label', 'Forma de pagamento');
    for (const [k, v] of Object.entries(paymentLabels)) select.add(new Option(v, k));
    r.append(label, select);
    if (!item) {
      const value = document.createElement('input');
      value.type = 'number';
      value.min = '0';
      value.step = '.01';
      value.value = (amount / 100).toFixed(2);
      value.setAttribute('aria-label', 'Valor base da parcela');
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'btn';
      remove.textContent = 'Remover';
      remove.onclick = () => {
        r.remove();
        update();
      };
      r.append(value, remove);
    }
    root.append(r);
  }
  function request() {
    const values = [...root.children];
    return {
      ...(f.mode.value === 'items'
        ? {
            itemMethods: values.map((r) => ({ id: r.dataset.item, method: r.querySelector('select').value })),
          }
        : {
            rows: values.map((r) => ({
              method: r.querySelector('select').value,
              amount: cents(r.querySelector('input').value),
            })),
          }),
      creditInstallments: Number(f.creditInstallments.value),
      applyFees: f.applyFees.checked,
      customerId: f.customerId.value,
      creditDue: f.creditDue.value,
    };
  }
  function update() {
    credit.hidden = ![...root.querySelectorAll('select')].some((v) => v.value === 'fiado');
    const hasCredit = [...root.querySelectorAll('select')].some((v) => v.value === 'credit');
    d.querySelector('[data-installments]').hidden = !hasCredit;
    if (!hasCredit) f.creditInstallments.value = '1';
    try {
      const req = request();
      const result = checkout(order, cfg, req);
      const labels = result.fees.map(
        (v) => paymentLabels[v.method] + ': ' + money(v.amount) + (v.passed ? ' (cliente)' : ' (loja)'),
      );
      preview.textContent =
        'Total a cobrar: ' +
        money(result.total) +
        (labels.length ? ' · ' + labels.join(' · ') : '') +
        (result.deferred ? ' · A receber: ' + money(result.deferred) : '') +
        (result.cardPlan
          ? ' · ' +
            result.cardPlan.installments +
            'x no cartão · Líquido previsto: ' +
            money(result.cardPlan.net)
          : '');
      submit.disabled = !!result.deferred && (!req.customerId || !req.creditDue);
      return { req, result };
    } catch (e) {
      preview.textContent = e.message;
      submit.disabled = true;
      return null;
    }
  }
  function resetRows() {
    root.replaceChildren();
    add.hidden = f.mode.value === 'items';
    if (f.mode.value === 'items') itemBalances(order).forEach((i) => row(i));
    else row(null, order.total);
    update();
  }
  f.mode.onchange = resetRows;
  add.onclick = () => {
    if (root.children.length < 20) row(null, 0);
    update();
  };
  form.addEventListener('input', update);
  form.addEventListener('change', update);
  form.addEventListener('submit', (e) => {
    if (e.submitter?.value !== 'cancel') e.preventDefault();
  });
  document.body.append(d);
  resetRows();
  return new Promise((resolve) => {
    let result = null;
    submit.onclick = async () => {
      const v = update();
      if (!v || submit.disabled) return;
      submit.disabled = true;
      try {
        const { req, result: computed } = v;
        if (!(await confirmPix(state.settings?.pix, { ...order, total: computed.total }, computed.payments)))
          return;
        if (
          !(await confirmDialog(
            'Concluir a venda de ' + money(computed.total) + '? Confirme os valores recebidos.',
            { title: 'Receber', ok: 'Recebido, concluir' },
          ))
        )
          return;
        result = {
          ...req,
          expectedTotal: computed.total,
          expectedFeeTotal: computed.feeTotal,
          expectedBase: order.total,
        };
        d.close('ok');
      } catch (e) {
        preview.textContent = e.message;
      } finally {
        if (d.open) update();
      }
    };
    d.addEventListener('close', () => {
      d.remove();
      resolve(d.returnValue === 'ok' ? result : null);
    });
    d.showModal();
  });
}
