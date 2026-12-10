import ExcelJS from 'exceljs';
import PDFDocument from 'pdfkit';
const brl = (n) => (n / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const fmt = (v) => new Date(v).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' });
export function rows(r) {
  return [
    ['Receita de vendas', r.revenue],
    ['Receita bruta de produtos', r.gross],
    ['Descontos', -r.discounts],
    ['Taxas de entrega', r.delivery],
    ['Outras receitas', r.otherIncome],
    ['CMV apurado', -r.cmv],
    ['Perdas', -r.waste],
    ['Custos de cancelamentos', -r.cancelledCost],
    ['Despesas operacionais', -r.expenses],
    ['Resultado gerencial parcial', r.operatingResult],
    ['Recebimentos (todos os meios)', r.cashIn],
    ['Pagamentos de contas', -r.cashOut],
    ['Ticket médio', r.ticket],
  ];
}
export async function spreadsheet(r) {
  const w = new ExcelJS.Workbook();
  w.creator = 'POSPDV';
  const add = (name, headers, data) => {
    const s = w.addWorksheet(name);
    s.addRow(headers);
    for (const row of data) s.addRow(row);
    s.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
    s.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFB7470A' } };
    s.views = [{ state: 'frozen', ySplit: 1 }];
    s.columns.forEach((c, i) => (c.width = i === 0 ? 34 : 24));
    return s;
  };
  const moneyCols = (s, cols) => {
    for (const i of cols) s.getColumn(i).numFmt = '"R$" #,##0.00;[Red]-"R$" #,##0.00';
  };
  const summary = add(
    'Resultado gerencial',
    ['Indicador', 'Valor (R$)'],
    rows(r).map(([k, v]) => [k, v / 100]),
  );
  moneyCols(summary, [2]);
  summary.addRow(['Itens sem CMV confiável', r.missingCost]);
  summary.addRow(['Período', r.startDate + ' a ' + r.endDate]);
  moneyCols(
    add(
      'Vendas',
      ['Comanda', 'Data', 'Canal', 'Cliente', 'Total', 'Desconto', 'CMV'],
      r.sales.map((o) => [
        o.number,
        fmt(o.at),
        o.channel,
        o.customer,
        o.total / 100,
        o.discount / 100,
        o.cost / 100,
      ]),
    ),
    [5, 6, 7],
  );
  moneyCols(
    add(
      'Produtos',
      ['Código', 'Produto', 'Quantidade', 'Receita antes desconto', 'CMV'],
      r.products.map((p) => [p.code, p.name, p.qty, p.revenue / 100, p.cost / 100]),
    ),
    [4, 5],
  );
  moneyCols(
    add(
      'Contas',
      ['Nome', 'Tipo', 'Categoria', 'Competência', 'Vencimento', 'Valor', 'Saldo'],
      r.accounts.map((a) => [
        a.name,
        a.kind,
        a.category,
        a.competence,
        a.due,
        a.amount / 100,
        a.balance / 100,
      ]),
    ),
    [6, 7],
  );
  add(
    'Cozinha',
    ['Estação', 'Pedidos', 'Média (s)'],
    r.stations.map((x) => [x.station, x.count, x.averageMs / 1000]),
  );
  add(
    'Garçons',
    ['Nome', 'Itens', 'Receita bruta'],
    r.waiters.map((x) => [x.name, x.items, x.revenue / 100]),
  );
  add(
    'Entregadores',
    ['Nome', 'Entregas'],
    r.drivers.map((x) => [x.name, x.deliveries]),
  );
  return Buffer.from(await w.xlsx.writeBuffer());
}
export function pdf(r) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 45, bufferPages: true }),
      chunks = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('error', reject);
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.fillColor('#B7470A').fontSize(24).text('POSPDV | Relatório gerencial');
    doc
      .fillColor('#333')
      .fontSize(11)
      .text(r.startDate + ' a ' + r.endDate + ' • Não fiscal');
    doc.moveDown();
    for (const [k, v] of rows(r)) {
      doc
        .fontSize(11)
        .fillColor('#222')
        .text(k + ': ' + brl(v));
    }
    doc
      .moveDown()
      .fontSize(10)
      .text(
        'Itens sem CMV confiável: ' +
          r.missingCost +
          '. Resultado parcial; não substitui contabilidade. Fluxo de recebimentos inclui todos os meios, não conciliação bancária.',
      );
    doc.moveDown().fontSize(16).fillColor('#B7470A').text('Produtos');
    for (const p of r.products) {
      doc
        .fontSize(10)
        .fillColor('#222')
        .text(p.name + ' | ' + p.qty + ' | ' + brl(p.revenue) + ' | CMV ' + brl(p.cost));
    }
    doc.addPage().fontSize(16).fillColor('#B7470A').text('Vendas');
    for (const o of r.sales)
      doc
        .fontSize(10)
        .fillColor('#222')
        .text('#' + o.number + ' | ' + fmt(o.at) + ' | ' + o.channel + ' | ' + brl(o.total));
    doc.moveDown().fontSize(16).fillColor('#B7470A').text('Contas');
    for (const a of r.accounts)
      doc
        .fontSize(10)
        .fillColor('#222')
        .text(a.name + ' | ' + a.kind + ' | ' + a.due + ' | ' + brl(a.amount) + ' | Saldo ' + brl(a.balance));
    doc.end();
  });
}
