import { livePage, $, metric, money, escape, feedback } from './ui.js';
import { brDate } from './ui-model.js';
import { previousPeriod, commercialBreakdown, menuEngineering, paymentLabel } from './analytics-model.js';
const form = $('period'),
  today = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Sao_Paulo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
form.elements.from.value = today.slice(0, 8) + '01';
form.elements.to.value = today;
let query = '',
  currentReport,
  revision = 0;
const dateFormat = new Intl.DateTimeFormat('pt-BR', {
  timeZone: 'America/Sao_Paulo',
  dateStyle: 'short',
  timeStyle: 'short',
});
const line = (name, value) =>
  '<div class="detail-line"><span>' + escape(name) + '</span><b>' + escape(value) + '</b></div>';
function apply() {
  query = new URLSearchParams(new FormData(form)).toString();
  updateExports();
}
async function refresh() {
  if (!query) apply();
  const sequence = ++revision;
  const activeQuery = query;
  const res = await fetch('/api/report?' + activeQuery, { cache: 'no-store' });
  const r = await res.json();
  if (!res.ok) {
    feedback(r.error, true);
    throw Error(r.error);
  }
  if (sequence !== revision) return;
  currentReport = r;
  $('metrics').innerHTML =
    metric('Faturamento', money(r.revenue), true) +
    metric('Vendas', r.orders) +
    metric('Ticket médio', money(r.ticket)) +
    metric('CMV apurado', money(r.cmv)) +
    metric(
      r.missingCost ? 'Resultado sem os custos que faltam' : 'Resultado parcial',
      money(r.operatingResult),
    ) +
    metric(r.salesWithoutCost ? 'Lucro das vendas (parcial)' : 'Lucro das vendas', money(r.salesProfit)) +
    metric('Margem das vendas', r.profitRevenue > 0 ? percent(r.salesProfit, r.profitRevenue) : '—');
  $('dre').innerHTML =
    [
      ['Receita bruta', r.gross],
      ['Descontos', -r.discounts],
      ['Entrega', r.delivery],
      ['Outras receitas (por competência)', r.otherIncome],
      ['CMV apurado', -r.cmv],
      ['Perdas', -r.waste],
      ['Cancelamentos (custo)', -r.cancelledCost],
      ['Despesas operacionais (por competência)', -r.expenses],
      ['Taxas de pagamento absorvidas', -(r.absorbedFees || 0)],
    ]
      .map(([k, v]) => line(k, money(v)))
      .join('') +
    '<div class="summary-total">' +
    (r.missingCost ? 'Resultado sem os custos que faltam' : 'Resultado parcial') +
    ' <strong>' +
    money(r.operatingResult) +
    '</strong></div>';
  $('warning').textContent = r.missingCost
    ? 'Atenção: ' +
      r.missingCost +
      ' item(ns) vendido(s) sem custo informado. O resultado real é menor que o mostrado e não é lucro contábil. Contas a pagar e a receber entram pela data de competência, mesmo em aberto.'
    : 'Resultado gerencial, não substitui contabilidade. Contas a pagar e a receber entram pela data de competência, mesmo em aberto.';
  $('flow').innerHTML =
    line('Devoluções de vendas no período', money(r.returnedRevenue || 0)) +
    line('Recebimentos (todos os meios)', money(r.cashIn)) +
    line('Pagamentos de contas', money(r.cashOut)) +
    line('Fluxo líquido registrado', money(r.cashIn - r.cashOut)) +
    Object.entries(r.payments)
      .map(([k, v]) => line(paymentLabel(k), money(v)))
      .join('');
  $('flow').insertAdjacentHTML(
    'beforeend',
    '<h3>Líquido por forma (vendas do período, antes de devoluções)</h3>' +
      Object.entries(r.netByPayment || {})
        .map(([k, v]) => line(paymentLabel(k), money(v)))
        .join('') +
      '<h3>Previsão de cartão das vendas selecionadas</h3>' +
      '<p class="muted">Estimativa contratual, sem confirmação bancária. Devoluções exigem revisão.</p>' +
      (r.cardForecast || [])
        .map((p) =>
          line(
            p.due +
              ' · Comanda #' +
              p.order +
              ' · Parcela ' +
              p.number +
              (p.needsReview ? ' · Revisar devolução' : ''),
            money(p.net),
          ),
        )
        .join(''),
  );
  $('flow').insertAdjacentHTML(
    'beforeend',
    '<h3>Campanhas promocionais</h3><p class="muted">Vendas com atribuição registrada, antes de devoluções.</p>' +
      (r.campaigns || [])
        .map((c) =>
          line(
            c.name,
            c.orders + ' vendas · ' + c.count + ' aplicações · ' + money(c.discount) + ' em descontos',
          ),
        )
        .join(''),
  );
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
  renderProducts();
  profitShown = PROFIT_PAGE;
  renderProfit();
  $('stations').innerHTML =
    r.stations
      .map((x) => line(x.station, x.count + ' pedidos · ' + Math.round(x.averageMs / 1000) + ' s'))
      .join('') || '<p class="empty">Sem dados de preparo.</p>';
  $('drivers').innerHTML =
    r.drivers
      .map((x) =>
        line(
          x.name,
          x.deliveries +
            ' entregas · ' +
            money(x.revenue) +
            (x.averageMs == null ? '' : ' · ' + Math.round(x.averageMs / 60000) + ' min desde abertura'),
        ),
      )
      .join('') || '<p class="empty">Sem entregas concluídas.</p>';
  $('waiters').innerHTML =
    r.waiters
      .map((x) =>
        line(
          x.name,
          x.items + ' itens · ' + (x.orders || 0) + ' comandas · Taxa: ' + money(x.serviceFees || 0),
        ),
      )
      .join('') || '<p class="empty">Sem itens atribuídos.</p>';
  $('waiters').insertAdjacentHTML(
    'beforeend',
    line('Taxas cobradas no período', money(r.serviceFees || 0)) +
      line('Taxas lançadas no fiado', money(r.serviceDeferred || 0)) +
      line('Repasses no período', money(r.servicePaid || 0)) +
      (r.serviceBalances || [])
        .map((x) =>
          line(
            x.name + ' — saldo acumulado',
            money(x.pending) + (x.held ? ' · ' + money(x.held) + ' aguardando fiado' : ''),
          ),
        )
        .join(''),
  );
  renderAnalytics(r);
  renderMenu(r);
  const previous = previousPeriod(r.startDate, r.endDate);
  try {
    const prior = await fetch('/api/report?' + new URLSearchParams(previous), { cache: 'no-store' });
    if (!prior.ok) throw Error('Comparativo indisponível');
    const old = await prior.json();
    if (sequence === revision) compare(r, old);
  } catch {
    if (sequence === revision) $('comparison').textContent = 'Comparativo indisponível.';
  }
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
$('period-preset').onchange = () => {
  const preset = $('period-preset').value;
  if (preset === 'custom') return;
  const end = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Sao_Paulo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
  const start =
    preset === 'today'
      ? end
      : preset === 'month'
        ? end.slice(0, 8) + '01'
        : preset === 'year'
          ? end.slice(0, 4) + '-01-01'
          : new Date(Date.parse(end) - 6 * 86400000).toISOString().slice(0, 10);
  form.elements.from.value = start;
  form.elements.to.value = end;
  form.requestSubmit();
};
for (const name of ['from', 'to'])
  form.elements[name].addEventListener('change', () => ($('period-preset').value = 'custom'));
$('product-sort').onchange = renderProducts;
$('details-close').onclick = () => $('report-details').close();
function renderProducts() {
  if (!currentReport) return;
  const products = commercialBreakdown(currentReport).products;
  const sort = $('product-sort').value;
  products.sort((a, b) =>
    sort === 'margin' ? (b.margin ?? -Infinity) - (a.margin ?? -Infinity) : b[sort] - a[sort],
  );
  $('products').innerHTML = products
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
        (x.missingCost ? ' (parcial)' : '') +
        '</td><td>' +
        (x.margin === null ? 'Sem custo confiável' : money(x.margin)) +
        '</td><td><span class="tag">' +
        x.abc +
        '</span></td><td>' +
        x.share.toFixed(1) +
        '%</td></tr>',
    )
    .join('');
}
function bars(el, values) {
  const total = Math.max(
    1,
    Object.values(values).reduce((a, b) => a + b, 0),
  );
  el.replaceChildren();
  for (const [name, value] of Object.entries(values)) {
    const row = document.createElement('div');
    row.className = 'analytic-bar';
    const label = document.createElement('span');
    label.textContent = name + ' · ' + money(value);
    const track = document.createElement('div');
    track.className = 'bar-track';
    const fill = document.createElement('div');
    fill.style.width = (100 * value) / total + '%';
    track.append(fill);
    row.append(label, track);
    el.append(row);
  }
  if (!Object.keys(values).length) el.textContent = 'Sem registros no período.';
}
const percent = (part, total) => ((100 * part) / total).toFixed(1).replace('.', ',') + '%';
function salesTable(sales) {
  if (!sales.length) return '<p class="empty">Sem vendas.</p>';
  return (
    '<div class="listbox"><table><thead><tr><th>Comanda</th><th>Data</th><th>Canal</th><th>Total</th><th>Custo</th><th>Lucro</th><th>Margem</th></tr></thead><tbody>' +
    sales
      .map((s) => {
        const known = s.profit !== null;
        const notes = [
          s.deferred ? 'Fiado' + (s.customer ? ' · ' + s.customer : '') : '',
          s.returned ? 'Devolvido ' + money(s.returned) : '',
        ].filter(Boolean);
        return (
          '<tr><td>#' +
          s.number +
          '</td><td>' +
          escape(dateFormat.format(new Date(s.at))) +
          '</td><td>' +
          escape(s.channel) +
          '</td><td>' +
          money(s.total) +
          (notes.length ? '<br><small class="muted">' + escape(notes.join(' · ')) + '</small>' : '') +
          '</td><td>' +
          (known ? money(s.netCost) : 'Não informado') +
          '</td><td>' +
          (known
            ? '<b>' + money(s.profit) + '</b>'
            : '<small class="muted">Falta custo: ' +
              escape([...new Set(s.missingItems)].join(', ')) +
              '</small>') +
          (s.pendingProfit
            ? '<br><small class="muted">A receber: ' + money(s.pendingProfit) + '</small>'
            : '') +
          '</td><td>' +
          (known && s.netRevenue > 0 ? percent(s.profit, s.netRevenue) : '—') +
          '</td></tr>'
        );
      })
      .join('') +
    '</tbody></table></div>'
  );
}
function salesDetails(title, sales) {
  $('details-title').textContent = title;
  $('details-content').innerHTML = salesTable(sales);
  $('report-details').showModal();
}
const PROFIT_PAGE = 50;
let profitShown = PROFIT_PAGE;
function renderProfit() {
  const r = currentReport;
  if (!r) return;
  const credit = r.creditProfit;
  $('profit-totals').innerHTML =
    line('Lucro das vendas com custo informado', money(r.salesProfit)) +
    line('Lucro previsto do fiado', money(credit.expected)) +
    line('Lucro do fiado já recebido', money(credit.received)) +
    line('Lucro do fiado a receber', money(credit.pending));
  const missing = $('profit-missing');
  missing.hidden = !r.salesWithoutCost;
  missing.textContent =
    r.salesWithoutCost +
    (r.salesWithoutCost === 1 ? ' venda ficou fora' : ' vendas ficaram fora') +
    ' do lucro porque algum item não tinha custo quando foi vendido. ';
  if (r.salesWithoutCost && r.canEditCosts) {
    const link = document.createElement('a');
    link.href = 'catalogo.html?filtro=sem-custo';
    link.textContent = 'Informar custos dos produtos';
    missing.append(link);
  }
  const filter = $('profit-filter').value;
  const rows = r.sales
    .filter(
      (s) =>
        filter === 'all' ||
        (filter === 'credit' && s.deferred) ||
        (filter === 'missing' && s.profit === null) ||
        (filter === 'loss' && s.profit !== null && s.profit < 0),
    )
    .sort((a, b) => b.at - a.at);
  $('profit-sales').innerHTML = salesTable(rows.slice(0, profitShown));
  $('profit-more').hidden = rows.length <= profitShown;
}
$('profit-filter').onchange = () => {
  profitShown = PROFIT_PAGE;
  renderProfit();
};
$('profit-more').onclick = () => {
  profitShown += PROFIT_PAGE;
  renderProfit();
};
function localParts(at) {
  const format = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Sao_Paulo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    hourCycle: 'h23',
  });
  const p = Object.fromEntries(format.formatToParts(new Date(at)).map((x) => [x.type, x.value]));
  const date = p.year + '-' + p.month + '-' + p.day;
  return { date, weekday: new Date(date + 'T12:00:00Z').getUTCDay(), hour: Number(p.hour) };
}
function renderAnalytics(r) {
  const m = commercialBreakdown(r);
  const trend = $('trend');
  trend.replaceChildren();
  const max = Math.max(1, ...m.days.map((d) => d.revenue));
  for (const day of m.days) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'trend-bar';
    b.title = day.date + ': ' + money(day.revenue);
    b.setAttribute('aria-label', b.title);
    const bar = document.createElement('span');
    bar.style.height = Math.max(3, (130 * day.revenue) / max) + 'px';
    const caption = document.createElement('small');
    caption.textContent = day.date.slice(5).split('-').reverse().join('/');
    b.append(bar, caption);
    b.onclick = () =>
      salesDetails(
        'Vendas de ' + caption.textContent,
        r.sales.filter((s) => localParts(s.at).date === day.date),
      );
    trend.append(b);
  }
  if (!m.days.length) trend.textContent = 'Sem vendas no período.';
  bars($('channel-chart'), r.channels);
  bars(
    $('payment-chart'),
    Object.fromEntries(Object.entries(r.payments).map(([k, v]) => [paymentLabel(k), v])),
  );
  const heat = $('heatmap');
  heat.replaceChildren();
  const scale = Math.max(1, ...m.heat.flat());
  for (const [day, values] of m.heat.entries()) {
    const row = document.createElement('div');
    row.className = 'heat-row';
    const name = document.createElement('span');
    name.textContent = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'][day];
    row.append(name);
    for (const [hour, value] of values.entries()) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'heat-cell';
      b.style.backgroundColor = 'rgba(242,107,29,' + (value ? 0.15 + (0.85 * value) / scale : 0.03) + ')';
      b.title = name.textContent + ' ' + hour + 'h · ' + money(value);
      b.setAttribute('aria-label', b.title);
      b.onclick = () =>
        salesDetails(
          b.title,
          r.sales.filter((s) => {
            const p = localParts(s.at);
            return p.weekday === day && p.hour === hour;
          }),
        );
      row.append(b);
    }
    heat.append(row);
  }
  const axis = document.createElement('div');
  axis.className = 'heat-row heat-axis';
  axis.innerHTML =
    '<span></span>' + Array.from({ length: 24 }, (_, h) => '<small>' + h + '</small>').join('');
  heat.append(axis);
  const inv = r.inventory || { low: [], expired: 0, expiring: 0 };
  $('inventory-insights').innerHTML =
    line('Perdas do período', money(r.waste)) +
    line('CMV apurado', money(r.cmv)) +
    line('Lotes vencidos com saldo', inv.expired) +
    line('Lotes a vencer em até 7 dias', inv.expiring) +
    line('Ingredientes no mínimo ou abaixo', inv.low.length) +
    inv.low
      .map((x) =>
        line(
          x.name,
          (x.qty / 1000).toLocaleString('pt-BR') +
            ' ' +
            x.unit +
            ' / mínimo ' +
            (x.min / 1000).toLocaleString('pt-BR'),
        ),
      )
      .join('');
  for (const card of $('metrics').querySelectorAll('.metric')) {
    card.tabIndex = 0;
    card.setAttribute('role', 'button');
    card.onclick = () => salesDetails('Vendas que compõem o período', r.sales);
    card.onkeydown = (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        card.click();
      }
    };
  }
}
function compare(r, old) {
  const delta = (now, before) =>
    before
      ? (((now - before) * 100) / Math.abs(before)).toLocaleString('pt-BR', {
          maximumFractionDigits: 1,
          signDisplay: 'always',
        }) + '%'
      : 'Sem base anterior';
  $('comparison').innerHTML =
    '<h3>Comparação com ' +
    escape(brDate(old.startDate)) +
    ' a ' +
    escape(brDate(old.endDate)) +
    '</h3>' +
    line('Faturamento', delta(r.revenue, old.revenue)) +
    line('Vendas', delta(r.orders, old.orders)) +
    line('Ticket médio', delta(r.ticket, old.ticket)) +
    line('Resultado parcial', delta(r.operatingResult, old.operatingResult));
}

const exportGroups = [
  ['summary', 'Resultado gerencial'],
  ['sales', 'Vendas'],
  ['products', 'Produtos / ABC'],
  ['accounts', 'Contas'],
  ['kitchen', 'Cozinha'],
  ['waiters', 'Garçons'],
  ['service', 'Gorjetas e saldos acumulados'],
  ['payouts', 'Repasses no período'],
  ['drivers', 'Entregadores'],
  ['inventory', 'Estoque e perdas'],
  ['analytics', 'Gráficos e evolução'],
  ['menu', 'Engenharia de cardápio'],
];
for (const [id, label] of exportGroups) {
  const item = document.createElement('label');
  const box = document.createElement('input');
  box.type = 'checkbox';
  box.value = id;
  box.checked = true;
  box.addEventListener('change', updateExports);
  item.append(box, ' ' + label);
  $('export-sections').append(item);
}
function updateExports() {
  const selected = [...$('export-sections').querySelectorAll('input:checked')].map((x) => x.value);
  const params = new URLSearchParams(query);
  params.set('sections', selected.join(','));
  for (const [id, ext] of [
    ['pdf', 'pdf'],
    ['xlsx', 'xlsx'],
  ]) {
    const a = $(id);
    if (selected.length) a.href = '/api/report.' + ext + '?' + params;
    else a.removeAttribute('href');
    a.setAttribute('aria-disabled', String(!selected.length));
  }
}
const categories = [
  ['Cavalo de batalha', 'Popularidade alta · margem baixa', 'Revisar custos, porção e preço.', 'battle'],
  ['Estrela', 'Popularidade alta · margem alta', 'Destacar no cardápio e manter disponibilidade.', 'star'],
  ['Abacaxi', 'Popularidade baixa · margem baixa', 'Avaliar reformulação ou retirada.', 'dog'],
  ['Quebra-cabeça', 'Popularidade baixa · margem alta', 'Melhorar apresentação e divulgação.', 'puzzle'],
];
$('menu-unit').onchange = () => currentReport && renderMenu(currentReport);
function renderMenu(r) {
  const m = menuEngineering(r.products, r.variableBps ?? null);
  const unit = $('menu-unit').value;
  const group = m.rows.filter((p) => p.saleUnit === unit);
  const threshold = m.thresholds.find((x) => x.unit === unit);
  $('menu-method').textContent =
    (r.variableBps == null
      ? 'Margem após descontos e CMV; outros custos variáveis não configurados.'
      : 'Margem estimada com custos variáveis adicionais de ' +
        (r.variableBps / 100).toLocaleString('pt-BR') +
        '%.') +
    (threshold
      ? ' Corte de popularidade: ' +
        threshold.popularity.toLocaleString('pt-BR', { maximumFractionDigits: 2 }) +
        ' ' +
        unit +
        '; corte de margem: ' +
        (threshold.margin === null ? 'indisponível' : money(threshold.margin)) +
        '.'
      : ' Sem vendas desta unidade.');
  $('menu-matrix').replaceChildren();
  for (const [name, desc, suggestion, style] of categories) {
    const products = group.filter((p) => p.category === name);
    const card = document.createElement('button');
    card.type = 'button';
    card.className = 'matrix-card ' + style;
    const title = document.createElement('strong');
    title.textContent = name + ' · ' + products.length;
    const info = document.createElement('small');
    info.textContent = desc;
    const advice = document.createElement('span');
    advice.textContent = suggestion;
    card.append(title, info, advice);
    card.onclick = () => showMenuRows(name, products);
    $('menu-matrix').append(card);
  }
  $('menu-rows').innerHTML = group
    .map(
      (p) =>
        '<tr><td>' +
        escape(p.name) +
        '</td><td>' +
        p.qty.toLocaleString('pt-BR') +
        '</td><td>' +
        (p.unitMargin === null ? 'Sem custo confiável' : money(p.unitMargin)) +
        '</td><td>' +
        (100 * p.popularity).toFixed(1) +
        '%</td><td>' +
        escape(p.category) +
        '</td></tr>',
    )
    .join('');
  const unknown = group.filter((p) => p.unitMargin === null).length;
  $('menu-unknown').textContent = unknown
    ? unknown + ' produto(s) sem custo confiável. Revise as fichas técnicas antes de decidir.'
    : group.length
      ? ''
      : 'Nenhum produto vendido nesta unidade.';
}
function showMenuRows(name, products) {
  $('details-title').textContent = name;
  $('details-content').innerHTML = products.length
    ? products
        .map((p) => line(p.name, money(p.unitMargin) + ' / ' + p.saleUnit + ' · ' + p.qty + ' vendidos'))
        .join('')
    : '<p>Sem produtos nesta categoria.</p>';
  $('report-details').showModal();
}
apply();
livePage(refresh);
