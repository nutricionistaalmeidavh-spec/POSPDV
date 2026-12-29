import ExcelJS from 'exceljs';
import PDFDocument from 'pdfkit';
import { RuleError } from './domain.js';
import { commercialBreakdown, menuEngineering, paymentLabel } from '../src/analytics-model.js';
const brl = (n) => (n / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const fmt = (v) => new Date(v).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' });
export function rows(r) {
  return [
    ['Receita líquida de vendas', r.revenue],
    ['Devoluções de vendas', -(r.returnedRevenue || 0)],
    ['Receita bruta de produtos', r.gross],
    ['Descontos', -r.discounts],
    ['Taxas de pagamento absorvidas', r.absorbedFees || 0],
    ['Taxas repassadas', r.passedFees || 0],
    ['Vendas fiado', r.deferred || 0],
    ...Object.entries(r.netByPayment || {}).map(([method, net]) => [
      'Líquido ' + paymentLabel(method) + ' (antes de devoluções)',
      net,
    ]),
    ['Taxas de entrega', r.delivery],
    ['Taxa de serviço cobrada (fora da receita)', r.serviceFees || 0],
    ['Taxa de serviço lançada no fiado', r.serviceDeferred || 0],
    ['Taxa de serviço repassada', r.servicePaid || 0],
    ['Outras receitas (por competência)', r.otherIncome],
    ['CMV apurado', -r.cmv],
    ['Lucro das vendas com custo informado', r.salesProfit],
    ['Fiado: lucro previsto', r.creditProfit?.expected],
    ['Fiado: lucro já recebido', r.creditProfit?.received],
    ['Fiado: lucro a receber', r.creditProfit?.pending],
    ['Perdas', -r.waste],
    ['Custos de cancelamentos', -r.cancelledCost],
    ['Despesas operacionais (por competência)', -r.expenses],
    [
      r.missingCost ? 'Resultado sem os custos não informados' : 'Resultado gerencial parcial',
      r.operatingResult,
    ],
    ['Recebimentos (todos os meios)', r.cashIn],
    ['Pagamentos de contas', -r.cashOut],
    ['Ticket médio', r.ticket],
  ];
}

export const REPORT_SECTIONS = [
  'summary',
  'sales',
  'products',
  'accounts',
  'kitchen',
  'waiters',
  'service',
  'payouts',
  'drivers',
  'inventory',
  'analytics',
  'menu',
];
export function selectedSections(value) {
  if (value === null || value === undefined) return REPORT_SECTIONS;
  const selected = [...new Set(value.split(','))];
  if (!selected.length || selected.some((s) => !REPORT_SECTIONS.includes(s)))
    throw new RuleError('Selecione seções válidas para exportação');
  return selected;
}
function datasets(r) {
  const commercial = commercialBreakdown(r);
  const menu = menuEngineering(r.products, r.variableBps ?? null);
  const inv = r.inventory || { low: [], expired: 0, expiring: 0 };
  return [
    {
      id: 'summary',
      name: 'Resultado gerencial',
      headers: ['Indicador', 'Valor (R$)'],
      data: rows(r).map(([k, v]) => [k, (v || 0) / 100]),
      money: [2],
      note:
        'Itens sem custo informado: ' +
        r.missingCost +
        '. Vendas fora do lucro por falta de custo: ' +
        (r.salesWithoutCost || 0) +
        '. Lucro das vendas antes de comissões e despesas. Resultado parcial, não substitui contabilidade.',
    },
    {
      id: 'sales',
      name: 'Vendas',
      headers: [
        'Comanda',
        'Data',
        'Canal',
        'Cliente',
        'Receita',
        'Desconto',
        'CMV',
        'Serviço',
        'Recebido',
        'Lucro',
        'Margem (%)',
        'Lucro a receber (fiado)',
      ],
      data: r.sales.map((o) => [
        o.number,
        fmt(o.at),
        o.channel,
        o.customer,
        o.total / 100,
        o.discount / 100,
        o.cost / 100,
        (o.serviceFee || 0) / 100,
        (o.collected ?? o.total) / 100,
        o.profit == null ? null : o.profit / 100,
        o.profit == null || !(o.netRevenue > 0) ? null : (100 * o.profit) / o.netRevenue,
        o.pendingProfit == null ? null : o.pendingProfit / 100,
      ]),
      money: [5, 6, 7, 8, 9, 10, 12],
      note: 'Lucro vazio: venda com item sem custo informado. Lucro já desconta devoluções e taxas de cartão absorvidas.',
    },
    {
      id: 'products',
      name: 'Produtos',
      headers: [
        'Código',
        'Produto',
        'Quantidade',
        'Receita antes desconto',
        'CMV',
        'Classe ABC',
        'Participação (%)',
      ],
      data: commercial.products.map((p) => [
        p.code,
        p.name,
        p.qty,
        p.revenue / 100,
        p.cost / 100,
        p.abc,
        p.share,
      ]),
      money: [4, 5],
    },
    {
      id: 'accounts',
      name: 'Contas',
      headers: ['Nome', 'Tipo', 'Categoria', 'Competência', 'Vencimento', 'Valor', 'Saldo'],
      data: r.accounts.map((a) => [
        a.name,
        a.kind,
        a.category,
        a.competence,
        a.due,
        a.amount / 100,
        a.balance / 100,
      ]),
      money: [6, 7],
    },
    {
      id: 'kitchen',
      name: 'Cozinha',
      headers: ['Estação', 'Pedidos', 'Média (s)'],
      data: r.stations.map((x) => [x.station, x.count, x.averageMs / 1000]),
    },
    {
      id: 'waiters',
      name: 'Garçons',
      headers: ['Nome', 'Itens', 'Receita bruta', 'Comandas', 'Taxa de serviço'],
      data: r.waiters.map((x) => [
        x.name,
        x.items,
        x.revenue / 100,
        x.orders || 0,
        (x.serviceFees || 0) / 100,
      ]),
      money: [3, 5],
    },
    {
      id: 'service',
      name: 'Gorjetas — saldos acumulados',
      headers: ['Recebedor', 'Cobrado', 'Repassado', 'A repassar', 'Aguardando fiado'],
      data: (r.serviceBalances || []).map((x) => [
        x.name,
        x.accrued / 100,
        x.paid / 100,
        x.pending / 100,
        (x.held || 0) / 100,
      ]),
      money: [2, 3, 4, 5],
    },
    {
      id: 'payouts',
      name: 'Repasses no período',
      headers: ['Identificador', 'Data', 'Recebedor', 'Meio', 'Valor', 'Responsável', 'Referência'],
      data: (r.servicePayouts || []).map((x) => [
        x.id,
        fmt(x.at),
        x.recipient,
        paymentLabel(x.method),
        x.amount / 100,
        x.actor,
        x.reason,
      ]),
      money: [5],
    },
    {
      id: 'drivers',
      name: 'Entregadores',
      headers: ['Nome', 'Entregas', 'Receita', 'Tempo médio desde abertura (min)'],
      data: r.drivers.map((x) => [
        x.name,
        x.deliveries,
        (x.revenue || 0) / 100,
        x.averageMs == null ? null : x.averageMs / 60000,
      ]),
      money: [3],
    },
    {
      id: 'inventory',
      name: 'Estoque e perdas',
      headers: ['Indicador', 'Valor'],
      data: [
        ['Perdas (R$)', r.waste / 100],
        ['Lotes vencidos com saldo', inv.expired],
        ['Lotes próximos ao vencimento', inv.expiring],
        ...inv.low.map((p) => [p.name, p.qty / 1000 + ' ' + p.unit + ' (mínimo ' + p.min / 1000 + ')']),
      ],
      note: 'Saldo atual, validade comparada à data final do período.',
    },
    {
      id: 'analytics',
      name: 'Evolução diária',
      headers: ['Data', 'Faturamento', 'Vendas', 'CMV apurado'],
      data: commercial.days.map((d) => [d.date, d.revenue / 100, d.count, d.cost / 100]),
      money: [2, 4],
    },
    {
      id: 'analytics',
      name: 'Mapa de calor',
      headers: ['Dia da semana', ...Array.from({ length: 24 }, (_, i) => i + 'h')],
      data: commercial.heat.map((values, i) => [
        ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'][i],
        ...values.map((v) => v / 100),
      ]),
      money: Array.from({ length: 24 }, (_, i) => i + 2),
    },
    {
      id: 'menu',
      name: 'Engenharia do cardápio',
      headers: [
        'Produto',
        'Unidade',
        'Quantidade',
        'Receita líquida',
        'Margem unitária',
        'Popularidade (%)',
        'Classe',
      ],
      data: menu.rows.map((p) => [
        p.name,
        p.saleUnit,
        p.qty,
        p.net / 100,
        p.unitMargin === null ? null : p.unitMargin / 100,
        p.popularity * 100,
        p.category,
      ]),
      money: [4, 5],
      note:
        r.variableBps == null
          ? 'Margem após descontos e CMV, sem outros custos variáveis configurados.'
          : 'Margem estimada com custos variáveis adicionais de ' +
            r.variableBps / 100 +
            '% da receita líquida.',
    },
  ];
}
export async function spreadsheet(r, sections = REPORT_SECTIONS) {
  const w = new ExcelJS.Workbook();
  w.creator = 'POSPDV';
  const selected = datasets(r).filter((d) => sections.includes(d.id));
  for (const d of selected) {
    const s = w.addWorksheet(d.name);
    s.addRow(d.headers);
    for (const row of d.data) s.addRow(row);
    s.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
    s.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFB7470A' } };
    s.views = [{ state: 'frozen', ySplit: 1 }];
    s.columns.forEach((c, i) => (c.width = i === 0 ? 34 : 24));
    for (const i of d.money || []) s.getColumn(i).numFmt = '"R$" #,##0.00;[Red]-"R$" #,##0.00';
    if (d.note) s.addRow([d.note]);
    s.addRow(['Período', r.startDate + ' a ' + r.endDate]);
    if (r.business?.name) s.addRow(['Estabelecimento', r.business.name]);
  }
  return Buffer.from(await w.xlsx.writeBuffer());
}
export function pdf(r, sections = REPORT_SECTIONS) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 45, bufferPages: true });
    const chunks = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('error', reject);
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.fillColor('#B7470A').fontSize(24).text('POSPDV | Relatório gerencial');
    if (r.business?.name) doc.fillColor('#333').fontSize(14).text(r.business.name);
    doc
      .fillColor('#333')
      .fontSize(11)
      .text(r.startDate + ' a ' + r.endDate + ' • Não fiscal');
    for (const d of datasets(r).filter((x) => sections.includes(x.id))) {
      doc.moveDown().fontSize(16).fillColor('#B7470A').text(d.name);
      if (d.note) doc.fontSize(10).fillColor('#555').text(d.note);
      if (!d.data.length) doc.fontSize(10).fillColor('#555').text('Sem registros no período.');
      for (const row of d.data) {
        const values = row.map((v, i) =>
          v == null
            ? '—'
            : (d.money || []).includes(i + 1) && typeof v === 'number'
              ? brl(v * 100)
              : typeof v === 'number'
                ? v.toLocaleString('pt-BR', { maximumFractionDigits: 2 })
                : String(v),
        );
        const details = values
          .slice(1)
          .map((v, i) => d.headers[i + 1] + ': ' + v)
          .join(' · ');
        doc
          .moveDown(0.2)
          .fontSize(10)
          .fillColor('#222')
          .text(values[0] + (details ? ' | ' + details : ''));
      }
    }
    doc.end();
  });
}

export function serviceReceipt(p, business = {}) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 45 });
    const chunks = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('error', reject);
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.fillColor('#B7470A').fontSize(22).text('POSPDV | Comprovante de repasse');
    doc
      .fillColor('#333')
      .fontSize(11)
      .text(business.name || 'Estabelecimento');
    doc.text('Taxa de serviço • comprovante não fiscal').moveDown();
    doc.text('Identificador: ' + p.id);
    doc.text('Recebedor: ' + p.recipient);
    doc.text('Data: ' + fmt(p.at));
    doc.text('Meio: ' + paymentLabel(p.method));
    doc.text('Responsável: ' + (p.actor || '—'));
    doc.text('Referência: ' + p.reason);
    doc
      .moveDown()
      .fontSize(18)
      .text('Valor: ' + brl(p.amount));
    doc.moveDown().fontSize(11).text('Comandas liquidadas (total ou parcial):');
    for (const o of p.orders) doc.text('#' + o.number + ' — ' + brl(o.amount));
    doc.moveDown(2).text('Assinatura do recebedor: __________________________');
    doc.end();
  });
}
