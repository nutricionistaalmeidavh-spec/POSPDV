import { livePage, $, metric, money, escape, feedback } from './ui.js';
const form = $('period'),
  today = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Sao_Paulo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
form.elements.from.value = today.slice(0, 8) + '01';
form.elements.to.value = today;
let query = '';
const line = (name, value) =>
  '<div class="detail-line"><span>' + escape(name) + '</span><b>' + escape(value) + '</b></div>';
function apply() {
  query = new URLSearchParams(new FormData(form)).toString();
  $('pdf').href = '/api/report.pdf?' + query;
  $('xlsx').href = '/api/report.xlsx?' + query;
}
async function refresh() {
  if (!query) apply();
  const res = await fetch('/api/report?' + query, { cache: 'no-store' });
  const r = await res.json();
  if (!res.ok) {
    feedback(r.error, true);
    throw Error(r.error);
  }
  $('metrics').innerHTML =
    metric('Faturamento', money(r.revenue), true) +
    metric('Vendas', r.orders) +
    metric('Ticket médio', money(r.ticket)) +
    metric('CMV apurado', money(r.cmv));
  $('dre').innerHTML =
    [
      ['Receita bruta', r.gross],
      ['Descontos', -r.discounts],
      ['Entrega', r.delivery],
      ['Outras receitas', r.otherIncome],
      ['CMV apurado', -r.cmv],
      ['Perdas', -r.waste],
      ['Cancelamentos (custo)', -r.cancelledCost],
      ['Despesas operacionais', -r.expenses],
    ]
      .map(([k, v]) => line(k, money(v)))
      .join('') +
    '<div class="summary-total">Resultado parcial <strong>' +
    money(r.operatingResult) +
    '</strong></div>';
  $('warning').textContent = r.missingCost
    ? 'Atenção: ' + r.missingCost + ' item(ns) sem custo confiável. Resultado parcial, não lucro contábil.'
    : 'Resultado gerencial, não substitui contabilidade.';
  $('flow').innerHTML =
    line('Recebimentos (todos os meios)', money(r.cashIn)) +
    line('Pagamentos de contas', money(r.cashOut)) +
    line('Fluxo líquido registrado', money(r.cashIn - r.cashOut)) +
    Object.entries(r.payments)
      .map(([k, v]) =>
        line(
          { cash: 'Dinheiro', pix: 'Pix', credit: 'Crédito', debit: 'Débito', other: 'Outro' }[k],
          money(v),
        ),
      )
      .join('');
  $('channels').innerHTML =
    Object.entries(r.channels)
      .map(([k, v]) => line(k, money(v)))
      .join('') || '<p class="empty">Sem vendas no período.</p>';
  const max = Math.max(1, ...r.hours);
  $('hours').innerHTML = r.hours
    .map(
      (v, i) =>
        '<div title="' +
        i +
        'h: ' +
        money(v) +
        '"><div class="bar" style="height:' +
        Math.max(1, (v / max) * 120) +
        'px"></div><small>' +
        String(i).padStart(2, '0') +
        '</small></div>',
    )
    .join('');
  $('products').innerHTML = r.products
    .map(
      (x) =>
        '<tr><td>' +
        escape(x.name) +
        '</td><td>' +
        x.qty +
        '</td><td>' +
        money(x.revenue) +
        '</td><td>' +
        money(x.cost) +
        '</td></tr>',
    )
    .join('');
  $('stations').innerHTML =
    r.stations
      .map((x) => line(x.station, x.count + ' pedidos · ' + Math.round(x.averageMs / 1000) + ' s'))
      .join('') || '<p class="empty">Sem dados de preparo.</p>';
  $('drivers').innerHTML =
    r.drivers.map((x) => line(x.name, x.deliveries + ' entregas')).join('') ||
    '<p class="empty">Sem entregas concluídas.</p>';
  $('waiters').innerHTML =
    r.waiters.map((x) => line(x.name, x.items + ' itens · ' + money(x.revenue))).join('') ||
    '<p class="empty">Sem itens atribuídos.</p>';
}
form.onsubmit = (e) => {
  e.preventDefault();
  if (form.elements.from.value > form.elements.to.value) {
    feedback('Período inválido', true);
    return;
  }
  apply();
  refresh().catch((e) => feedback(e.message, true));
};
apply();
livePage(refresh);
