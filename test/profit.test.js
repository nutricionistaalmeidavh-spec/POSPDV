import test from 'node:test';
import assert from 'node:assert/strict';
import { execute, initial } from '../server/domain.js';
import { report } from '../server/finance.js';
import { cashierState, dropCostInput, hideCosts } from '../server/auth.js';
import { waiterState } from '../server/waiter.js';
import { applySheet, previewSheet } from '../server/spreadsheets.js';
import { pdf, spreadsheet } from '../server/reports.js';
import { costGaps, creditProfit, saleProfit } from '../src/profit-model.js';

const now = Date.parse('2026-12-10T15:00:00Z');
const today = '2026-12-10';
const uuid = (n) => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
const run = (s, a, p, at = now) => execute(s, a, p, at);
const reportOf = (s) => report(s, now - 1e6, now + 1e6, today, today);

function setup() {
  const s = initial();
  run(s, 'product.save', { code: 'BEER', name: 'Cerveja', price: 1000, cost: 600, stockQty: 50 });
  run(s, 'product.save', { code: 'LANCHE', name: 'Lanche', price: 2000 });
  run(s, 'ingredient.save', { code: 'I', name: 'Carne', unit: 'un', min: 0, cost: 800 });
  run(s, 'stock.move', { code: 'I', kind: 'purchase', qty: 50000, cost: 800, reason: 'compra' });
  run(s, 'recipe.save', { code: 'LANCHE', yield: 1, items: [{ code: 'I', qty: 1000 }] });
  run(s, 'product.save', { code: 'X', name: 'Sem custo', price: 500, stockQty: 50 });
  run(s, 'cash.open', { opening: 0 });
  return s;
}
function open(s, lines) {
  const o = run(s, 'order.open');
  for (const [code, qty, options] of lines) run(s, 'order.add', { id: o.id, code, qty, options });
  return s.orders.find((x) => x.id === o.id);
}
function sell(s, lines) {
  const o = open(s, lines);
  run(s, 'order.pay', { id: o.id, payments: [{ method: 'cash', amount: o.total }] });
  return s.orders.find((x) => x.id === o.id);
}
function credit(s, lines, rows) {
  const o = open(s, lines);
  run(s, 'order.customer', { id: o.id, customer: 'Ana', phone: '16999999999' });
  run(s, 'order.pay', {
    id: o.id,
    checkout: {
      rows: rows || [{ method: 'fiado', amount: o.total }],
      customerId: o.customerId,
      creditDue: '2027-01-05',
      expectedTotal: o.total,
      expectedFeeTotal: 0,
      expectedBase: o.total,
    },
  });
  const order = s.orders.find((x) => x.id === o.id);
  return { order, account: s.accounts.find((a) => a.id === order.creditAccountId) };
}
const giveBack = (s, o, itemId, qty, expectedAmount, restock, n = 1) =>
  run(s, 'order.return', {
    id: o.id,
    returnId: uuid(n),
    lines: [{ itemId, qty, restock }],
    expectedAmount,
    reason: 'troca',
    method: 'cash',
    settleNow: false,
  });

test('mercadoria usa o preço de custo e produto com ficha usa a ficha', () => {
  const s = setup();
  assert.equal(saleProfit(sell(s, [['BEER', 2]])).profit, 800);
  assert.equal(saleProfit(sell(s, [['LANCHE', 1]])).profit, 1200);
  run(s, 'product.save', { code: 'LANCHE', name: 'Lanche', price: 2000, cost: 5, stockMode: 'none' });
  assert.equal(saleProfit(sell(s, [['LANCHE', 1]])).profit, 1200, 'ficha técnica tem prioridade');
});

test('venda sem custo fica fora do lucro em vez de contar como lucro cheio', () => {
  const s = setup();
  sell(s, [['BEER', 1]]);
  const o = sell(s, [
    ['BEER', 1],
    ['X', 1],
  ]);
  assert.equal(saleProfit(o).profit, null);
  const r = reportOf(s);
  assert.equal(r.salesProfit, 400);
  assert.equal(r.salesWithoutCost, 1);
  assert.deepEqual(r.sales[1].missingItems, ['Sem custo']);
});

test('custo zero informado é diferente de custo não informado', () => {
  const s = setup();
  run(s, 'product.save', { code: 'X', name: 'Cortesia', price: 500, cost: 0 });
  assert.equal(saleProfit(sell(s, [['X', 1]])).profit, 500);
});

test('mudar o custo não altera venda já feita', () => {
  const s = setup();
  const o = sell(s, [['BEER', 1]]);
  run(s, 'product.save', { code: 'BEER', name: 'Cerveja', price: 1000, cost: 900 });
  assert.equal(saleProfit(s.orders.find((x) => x.id === o.id)).profit, 400);
  assert.equal(saleProfit(sell(s, [['BEER', 1]])).profit, 100);
});

test('desconto e quilo entram no lucro', () => {
  const s = setup();
  const o = open(s, [['BEER', 1]]);
  run(s, 'order.discount', { id: o.id, amount: 100, reason: 'cliente' });
  run(s, 'order.pay', { id: o.id, payments: [{ method: 'cash', amount: 900 }] });
  assert.equal(saleProfit(s.orders.find((x) => x.id === o.id)).profit, 300);
  run(s, 'product.save', {
    code: 'KG',
    name: 'Queijo',
    price: 5000,
    cost: 3000,
    saleUnit: 'kg',
    stockMode: 'none',
  });
  assert.equal(saleProfit(sell(s, [['KG', 0.25]])).profit, 500);
});

test('combo soma componentes e adicional tem custo próprio', () => {
  const s = setup();
  run(s, 'product.save', {
    code: 'COMBO',
    name: 'Combo',
    price: 3500,
    components: [
      { code: 'BEER', qty: 2 },
      { code: 'LANCHE', qty: 1 },
    ],
  });
  assert.equal(saleProfit(sell(s, [['COMBO', 1]])).profit, 3500 - 1200 - 800);
  const groups = (cost) => [
    { name: 'Extra', min: 0, max: 1, options: [{ id: 'g', name: 'Gelo', price: 200, ...cost }] },
  ];
  run(s, 'product.save', { code: 'BEER', name: 'Cerveja', price: 1000, groups: groups({}) });
  assert.deepEqual(costGaps(s.products[0], s), ['Adicional Gelo']);
  assert.equal(saleProfit(sell(s, [['BEER', 1, ['g']]])).profit, null);
  assert.equal(saleProfit(sell(s, [['BEER', 1]])).profit, 400, 'adicional não escolhido não atrapalha');
  run(s, 'product.save', { code: 'BEER', name: 'Cerveja', price: 1000, groups: groups({ cost: 50 }) });
  assert.equal(saleProfit(sell(s, [['BEER', 1, ['g']]])).profit, 550);
});

test('fiado divide o lucro entre recebido e a receber', () => {
  const s = setup();
  const { order, account } = credit(s, [['BEER', 1]]);
  assert.deepEqual(creditProfit(order, account), { expected: 400, received: 0, pending: 400 });
  run(s, 'finance.settle', { id: account.id, method: 'pix', amount: 250 });
  const paid = s.accounts.find((a) => a.id === account.id);
  assert.deepEqual(creditProfit(order, paid), { expected: 400, received: 100, pending: 300 });
  assert.deepEqual(reportOf(s).creditProfit, { expected: 400, received: 100, pending: 300, unknown: 0 });
  run(s, 'finance.settle', { id: account.id, method: 'pix', amount: 750 });
  assert.equal(
    creditProfit(
      order,
      s.accounts.find((a) => a.id === account.id),
    ).pending,
    0,
  );
});

test('fiado com entrada já reconhece a parte paga na hora', () => {
  const s = setup();
  const { order, account } = credit(
    s,
    [['BEER', 1]],
    [
      { method: 'cash', amount: 500 },
      { method: 'fiado', amount: 500 },
    ],
  );
  assert.deepEqual(creditProfit(order, account), { expected: 400, received: 200, pending: 200 });
});

test('devolução ao estoque recupera o custo; mercadoria perdida não', () => {
  const s = setup();
  const o = sell(s, [['BEER', 3]]);
  giveBack(s, o, o.items[0].id, 1, 1000, true);
  let r = reportOf(s);
  assert.deepEqual([r.cmv, r.returnedCost, r.salesProfit, r.sales[0].profit], [1200, 600, 800, 800]);
  assert.equal(r.products[0].cost, 1200);
  assert.equal(r.operatingResult, 800);
  giveBack(s, o, o.items[0].id, 1, 1000, false, 2);
  r = reportOf(s);
  assert.deepEqual([r.cmv, r.salesProfit, r.sales[0].profit], [1200, -200, -200]);
  assert.equal(r.salesProfit, r.operatingResult);
});

test('fiado devolvido por inteiro zera o lucro', () => {
  const s = setup();
  const { order, account } = credit(s, [['BEER', 1]]);
  giveBack(s, order, order.items[0].id, 1, 1000, true);
  const o = s.orders.find((x) => x.id === order.id);
  assert.deepEqual(
    creditProfit(
      o,
      s.accounts.find((a) => a.id === account.id),
    ),
    {
      expected: 0,
      received: 0,
      pending: 0,
    },
  );
});

test('cancelar antes do preparo não vira custo de cancelamento', () => {
  const s = setup();
  const o = open(s, [['BEER', 1]]);
  run(s, 'order.send', { id: o.id });
  run(s, 'order.cancel', { id: o.id, reason: 'desistiu' });
  assert.equal(reportOf(s).cancelledCost, 0);
  assert.equal(s.products[0].stockQty, 50);
});

test('venda e item de versão anterior continuam lidos sem custo inventado', () => {
  const s = setup();
  const o = open(s, [['BEER', 1]]);
  delete o.items[0].directCost;
  delete o.items[0].costReady;
  run(s, 'order.pay', { id: o.id, payments: [{ method: 'cash', amount: 1000 }] });
  assert.equal(saleProfit(s.orders.find((x) => x.id === o.id)).profit, null);
});

test('caixa e garçom não veem nem alteram custos', () => {
  const s = setup();
  run(s, 'product.save', {
    code: 'BEER',
    name: 'Cerveja',
    price: 1000,
    groups: [{ name: 'G', min: 0, max: 1, options: [{ id: 'g', name: 'Gelo', price: 0, cost: 10 }] }],
  });
  const o = open(s, [['BEER', 1]]);
  o.card = '7';
  const user = { id: 'u', role: 'cashier', permissions: ['orders', 'catalog'] };
  for (const v of [cashierState(s, user), waiterState(s), hideCosts(o), hideCosts(s.products[0])]) {
    const products = v.products || (v.groups ? [v] : []);
    for (const p of products) {
      assert.equal(p.cost, undefined);
      for (const g of p.groups) for (const a of g.options) assert.equal(a.cost, undefined);
    }
    for (const x of v.orders || (v.items ? [v] : []))
      for (const i of x.items)
        for (const k of ['cost', 'costKnown', 'costReady', 'directCost']) assert.equal(i[k], undefined);
  }
  const sent = dropCostInput('product.save', {
    code: 'BEER',
    name: 'Cerveja',
    price: 1100,
    cost: 1,
    groups: [{ name: 'G', min: 0, max: 1, options: [{ id: 'g', name: 'Gelo', price: 0, cost: 1 }] }],
  });
  run(s, 'product.save', sent);
  assert.deepEqual(
    [s.products[0].price, s.products[0].cost, s.products[0].groups[0].options[0].cost],
    [1100, 600, 10],
  );
});

test('custo inválido é recusado e vazio remove', () => {
  const s = setup();
  const base = { code: 'BEER', name: 'Cerveja', price: 1000 };
  assert.throws(() => run(s, 'product.save', { ...base, cost: -1 }), /custo/);
  assert.throws(() => run(s, 'product.save', { ...base, cost: 1.5 }), /custo/);
  run(s, 'product.save', { ...base, cost: null });
  assert.equal('cost' in s.products[0], false);
});

test('planilha importa custo e coluna vazia mantém o cadastro', () => {
  const s = setup();
  const input = {
    type: 'products',
    mode: 'update',
    headers: ['Código', 'Nome', 'Preço', 'Custo', 'Quantidade'],
    rows: [
      ['BEER', 'Cerveja', '10,00', '', '50'],
      ['X', 'Sem custo', '5,00', '2,50', '50'],
    ],
  };
  const { token, errors } = previewSheet(s, input);
  assert.deepEqual(errors, []);
  applySheet(s, { ...input, token }, 'Ana');
  assert.deepEqual([s.products[0].cost, s.products.find((p) => p.code === 'X').cost], [600, 250]);
});

test('Excel e PDF saem com o lucro', async () => {
  const s = setup();
  sell(s, [['BEER', 1]]);
  sell(s, [['X', 1]]);
  const { default: ExcelJS } = await import('exceljs');
  const w = new ExcelJS.Workbook();
  await w.xlsx.load(await spreadsheet(reportOf(s)));
  const sheet = w.getWorksheet('Vendas');
  assert.equal(sheet.getCell('J1').value, 'Lucro');
  assert.equal(sheet.getCell('J2').value, 4);
  assert.equal(sheet.getCell('J3').value, null);
  assert.ok((await pdf(reportOf(s))).length > 1000);
});
