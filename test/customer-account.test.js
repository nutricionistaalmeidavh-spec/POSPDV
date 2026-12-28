import test from 'node:test';
import assert from 'node:assert/strict';
import { execute, initial } from '../server/domain.js';
import { report, shiftSummary } from '../server/finance.js';
import { cashierAllowed, cashierState } from '../server/auth.js';
import { serviceBalances } from '../server/service.js';
import { waiterCommand } from '../server/waiter.js';
import { creditDayFor, customerBalances, customerStatement, nextCreditDue } from '../src/customer-account.js';

const now = Date.parse('2026-12-10T15:00:00Z');
const today = '2026-12-10';
const uuid = (n) => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');

function setup() {
  const s = initial();
  execute(s, 'product.save', { code: 'A', name: 'A', price: 1000 });
  execute(s, 'cash.open', { opening: 0 });
  return s;
}
function sell(s, name, phone, due) {
  const o = execute(s, 'order.open');
  execute(s, 'order.customer', { id: o.id, customer: name, phone });
  execute(s, 'order.add', { id: o.id, code: 'A', qty: 1 });
  execute(
    s,
    'order.pay',
    {
      id: o.id,
      checkout: {
        rows: [{ method: 'fiado', amount: 1000 }],
        customerId: o.customerId,
        creditDue: due,
        expectedTotal: 1000,
        expectedFeeTotal: 0,
        expectedBase: 1000,
      },
    },
    now,
  );
  return o.customerId;
}
const settle = (s, customerId, amount, expectedBalance, extra = {}) =>
  execute(
    s,
    'finance.settleCustomer',
    { customerId, amount, expectedBalance, method: 'pix', requestId: uuid(1), ...extra },
    now + 1,
  );

test('dia fixo vence no mês seguinte e vira o ano', () => {
  assert.equal(nextCreditDue('2026-11-03', 5), '2026-12-05');
  assert.equal(nextCreditDue('2026-12-28', 5), '2027-01-05');
  assert.equal(nextCreditDue('2027-01-31', 28), '2027-02-28');
  assert.equal(nextCreditDue('2026-12-28', undefined), '2026-12-28');
});

test('recebe todas as vendas do cliente de uma vez sem tocar em outro cliente', () => {
  const s = setup();
  const ana = sell(s, 'Ana', '16999999999', '2027-01-05');
  sell(s, 'Ana', '16999999999', '2027-01-05');
  const bia = sell(s, 'Bia', '16988888888', '2027-01-05');
  assert.deepEqual(
    customerBalances(s.accounts, s.customers, today).map((c) => [c.name, c.balance, c.open]),
    [
      ['Ana', 2000, 2],
      ['Bia', 1000, 1],
    ],
  );
  const r = settle(s, ana, 2000, 2000, { method: 'cash' });
  assert.deepEqual([r.sales, r.balance], [2, 0]);
  const view = customerStatement(s.accounts, ana, today);
  assert.equal(view.balance, 0);
  assert.equal(view.payments.length, 1);
  assert.deepEqual([view.payments[0].amount, view.payments[0].sales], [2000, 2]);
  assert.equal(customerStatement(s.accounts, bia, today).balance, 1000);
  assert.equal(shiftSummary(s, s.shifts[0]).expected, 2000);
});

test('valor parcial quita o vencimento mais antigo primeiro', () => {
  const s = setup();
  const ana = sell(s, 'Ana', '16999999999', '2027-02-05');
  sell(s, 'Ana', '16999999999', '2027-01-05');
  settle(s, ana, 1500, 2000);
  const paid = Object.fromEntries(
    s.accounts.map((a) => [a.due, a.settlements.reduce((n, x) => n + x.amount, 0)]),
  );
  assert.deepEqual(paid, { '2027-02-05': 500, '2027-01-05': 1000 });
});

test('reenvio não duplica e saldo alterado, excedente ou reenvio divergente são recusados', () => {
  const s = setup();
  const ana = sell(s, 'Ana', '16999999999', '2027-01-05');
  assert.throws(() => settle(s, ana, 1000, 900), /Saldo do cliente mudou/);
  assert.throws(() => settle(s, ana, 1001, 1000), /acima do saldo/);
  assert.throws(() => settle(s, ana, 0, 1000), /inválido/);
  settle(s, ana, 400, 1000);
  assert.equal(settle(s, ana, 400, 1000).balance, 600);
  assert.equal(s.accounts[0].settlements.length, 1);
  assert.throws(() => settle(s, ana, 500, 600), /divergente/);
});

test('dinheiro exige caixa aberto', () => {
  const s = setup();
  const ana = sell(s, 'Ana', '16999999999', '2027-01-05');
  execute(s, 'cash.close', { counted: 0 });
  assert.throws(() => settle(s, ana, 1000, 1000, { method: 'cash' }), /Abra o caixa/);
  assert.equal(settle(s, ana, 1000, 1000).balance, 0);
});

test('dia fixo é validado, sobrevive à edição do cliente e é restrito ao administrador', () => {
  const s = setup();
  const c = execute(s, 'customer.save', { name: 'Ana', phone: '16999999999' });
  for (const creditDay of [0, 29, 1.5, '5', undefined])
    assert.throws(() => execute(s, 'customer.creditDay', { id: c.id, creditDay }), /1 a 28/);
  execute(s, 'customer.creditDay', { id: c.id, creditDay: 5 });
  execute(s, 'customer.save', { id: c.id, name: 'Ana Lima', phone: '16999999999' });
  assert.equal(s.customers[0].creditDay, 5);
  execute(s, 'customer.creditDay', { id: c.id, creditDay: null });
  assert.equal('creditDay' in s.customers[0], false);
  for (const action of ['customer.creditDay', 'finance.settleCustomer'])
    assert.equal(cashierAllowed(action, { role: 'cashier' }), false);
});

function sellWithService(s, upfront = 0) {
  execute(s, 'settings.service', { serviceBps: 1000 });
  const o = waiterCommand(s, 'order.open', { card: '7' }, 'Bruno', now);
  waiterCommand(s, 'order.add', { id: o.id, code: 'A', qty: 2 }, 'Bruno', now);
  execute(s, 'order.customer', { id: o.id, customer: 'Ana', phone: '16999999999' });
  assert.equal(o.total, 2200);
  execute(
    s,
    'order.pay',
    {
      id: o.id,
      checkout: {
        rows: [
          ...(upfront ? [{ method: 'pix', amount: upfront }] : []),
          { method: 'fiado', amount: 2200 - upfront },
        ],
        customerId: o.customerId,
        creditDue: '2027-01-05',
        expectedTotal: 2200,
        expectedFeeTotal: 0,
        expectedBase: 2200,
      },
    },
    now,
  );
  return o;
}
const tips = (s) => serviceBalances(s.accounts)[0];
const payout = (s, amount) =>
  execute(
    s,
    'finance.servicePayout',
    { recipientId: tips(s).id, amount, method: 'pix', reason: 'Repasse' },
    now + 2,
  );

test('taxa de serviço no fiado só é repassada depois que o cliente paga', () => {
  const s = setup();
  const o = sellWithService(s);
  assert.equal(o.serviceDeferred, 200);
  assert.deepEqual([tips(s).pending, tips(s).held], [0, 200]);
  assert.throws(() => payout(s, 1), /liberada quando o cliente paga/);
  settle(s, o.customerId, 150, 2200);
  assert.deepEqual([tips(s).pending, tips(s).held], [150, 50]);
  assert.throws(() => payout(s, 151), /acima do saldo/);
  settle(s, o.customerId, 2050, 2050, { requestId: uuid(2) });
  payout(s, 200);
  assert.deepEqual([tips(s).pending, tips(s).held, tips(s).paid], [0, 0, 200]);
  const r = report(s, now - 1, now + 1000, today, today);
  assert.deepEqual([r.revenue, r.serviceFees, r.serviceDeferred, r.cashIn], [2000, 200, 200, 2200]);
});

test('pagamento na hora cobre a taxa primeiro', () => {
  const a = setup();
  assert.equal(sellWithService(a, 200).serviceDeferred, undefined);
  assert.deepEqual([tips(a).pending, tips(a).held], [200, 0]);
  const b = setup();
  assert.equal(sellWithService(b, 50).serviceDeferred, 150);
  assert.deepEqual([tips(b).pending, tips(b).held], [50, 150]);
});

for (const [title, paid, refund] of [
  ['sem pagamento não devolve dinheiro', 0, 0],
  ['com pagamento parcial devolve só o que foi pago', 150, 150],
])
  test('devolução de fiado com taxa ' + title, () => {
    const s = setup();
    const o = sellWithService(s);
    if (paid) settle(s, o.customerId, paid, 2200);
    const half = (n) =>
      execute(
        s,
        'order.return',
        {
          id: o.id,
          returnId: uuid(n),
          lines: [{ itemId: o.items[0].id, qty: 1, restock: false }],
          method: 'pix',
          reason: 'Devolução',
          settleNow: false,
          expectedAmount: 1100,
        },
        now + n,
      );
    half(11);
    half(12);
    assert.equal(
      s.saleReturns.reduce((n, r) => n + r.refund, 0),
      refund,
    );
    assert.equal(customerStatement(s.accounts, o.customerId, today).balance, 0);
    assert.deepEqual([tips(s).pending, tips(s).held], [0, 0]);
  });

test('dia padrão da loja vale para quem não tem dia próprio', () => {
  const s = setup();
  assert.throws(() => execute(s, 'settings.creditDay', { creditDay: 31 }), /1 a 28/);
  execute(s, 'settings.creditDay', { creditDay: 10 });
  assert.equal(creditDayFor({}, s.settings), 10);
  assert.equal(creditDayFor({ creditDay: 5 }, s.settings), 5);
  assert.equal(creditDayFor(undefined, {}), null);
  assert.equal(cashierState(s, { role: 'cashier' }).settings.creditDay, 10);
  assert.equal(cashierAllowed('settings.creditDay', { role: 'cashier' }), false);
});

test('lojista pode repassar a taxa do fiado já na venda, sem mudar vendas antigas', () => {
  const s = setup();
  sellWithService(s);
  assert.throws(
    () => execute(s, 'settings.service', { serviceBps: 1000, serviceCreditPayout: 'x' }),
    /Regra de repasse inválida/,
  );
  execute(s, 'settings.service', { serviceBps: 1000, serviceCreditPayout: 'sale' });
  // Salvar só o percentual não desfaz a escolha.
  execute(s, 'settings.service', { serviceBps: 1000 });
  assert.equal(s.settings.serviceCreditPayout, 'sale');
  assert.deepEqual([tips(s).pending, tips(s).held], [0, 200]);
  const o = sellWithService(s);
  assert.deepEqual([tips(s).pending, tips(s).held], [200, 200]);
  payout(s, 200);
  assert.throws(() => payout(s, 1), /acima do saldo/);
  execute(s, 'settings.service', { serviceBps: 1000, serviceCreditPayout: 'received' });
  assert.deepEqual([tips(s).pending, tips(s).held], [0, 200]);
  // Taxa adiantada e devolvida: abate a dívida do cliente e o adiantamento vira perda da loja.
  execute(
    s,
    'order.return',
    {
      id: o.id,
      returnId: uuid(20),
      lines: [{ itemId: o.items[0].id, qty: 2, restock: false }],
      method: 'pix',
      reason: 'Devolução',
      settleNow: false,
      expectedAmount: 2200,
    },
    now + 3,
  );
  assert.equal(s.saleReturns[0].refund, 0);
  assert.equal(report(s, now - 1, now + 1000, today, today).serviceLoss, 200);
});
