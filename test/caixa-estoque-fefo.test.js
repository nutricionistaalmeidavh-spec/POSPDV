import test from 'node:test';
import assert from 'node:assert/strict';
import { initial, execute } from '../server/domain.js';
import { planBatches } from '../server/peripherals/batches.js';

const NOW = Date.parse('2026-12-10T15:00:00Z'); // 12h em São Paulo
const cmd = (s, a, d, now = NOW) => execute(s, a, d, now);

function loja() {
  const s = initial();
  cmd(s, 'cash.open', { opening: 10000 });
  cmd(s, 'product.save', { code: 'X', name: 'X-Burger', price: 2500, station: 'Chapa' });
  cmd(s, 'ingredient.save', { code: 'H', name: 'Hambúrguer', unit: 'un', min: 0, cost: 400 });
  cmd(s, 'recipe.save', { code: 'X', yield: 1, items: [{ code: 'H', qty: 1000 }] });
  return s;
}
function vende(s, qty, payments) {
  const o = cmd(s, 'order.open', {});
  cmd(s, 'order.add', { id: o.id, code: 'X', qty });
  cmd(s, 'order.send', { id: o.id });
  if (payments) cmd(s, 'order.pay', { id: o.id, payments });
  return o;
}

// ---- Fechamento de caixa ----

test('fechamento: esperado = abertura + dinheiro + suprimento − sangria; pix fora da gaveta', () => {
  const s = loja();
  cmd(s, 'stock.move', { code: 'H', kind: 'purchase', qty: 10000, cost: 400, reason: 'Compra' });
  vende(s, 2, [{ method: 'cash', amount: 5000 }]);
  vende(s, 1, [{ method: 'pix', amount: 2500 }]);
  cmd(s, 'cash.move', { kind: 'supply', amount: 3000, reason: 'Troco' });
  cmd(s, 'cash.move', { kind: 'withdrawal', amount: 4000, reason: 'Sangria' });
  const sh = cmd(s, 'cash.close', { counted: 13500 });
  assert.equal(sh.expected, 10000 + 5000 + 3000 - 4000);
  assert.equal(sh.difference, -500);
  assert.equal(sh.summary.payments.pix, 2500);
  assert.equal(sh.summary.orders, 2);
});

test('fechamento: sangria maior que o dinheiro em caixa é recusada', () => {
  const s = loja();
  assert.throws(
    () => cmd(s, 'cash.move', { kind: 'withdrawal', amount: 10001, reason: 'x' }),
    /insuficiente/i,
  );
});

test('fechamento: sem caixa aberto não há pagamento nem segundo fechamento', () => {
  const s = loja();
  cmd(s, 'stock.move', { code: 'H', kind: 'purchase', qty: 5000, cost: 400, reason: 'Compra' });
  cmd(s, 'cash.close', { counted: 10000 });
  assert.throws(() => cmd(s, 'cash.close', { counted: 0 }), /caixa/i);
  const o = vende(s, 1);
  assert.throws(
    () => cmd(s, 'order.pay', { id: o.id, payments: [{ method: 'cash', amount: 2500 }] }),
    /caixa/i,
  );
});

test('fechamento: vendas de um turno não entram no turno seguinte', () => {
  const s = loja();
  cmd(s, 'stock.move', { code: 'H', kind: 'purchase', qty: 5000, cost: 400, reason: 'Compra' });
  vende(s, 1, [{ method: 'cash', amount: 2500 }]);
  cmd(s, 'cash.close', { counted: 12500 });
  cmd(s, 'cash.open', { opening: 0 });
  const sh = cmd(s, 'cash.close', { counted: 0 });
  assert.equal(sh.expected, 0);
  assert.equal(sh.summary.orders, 0);
});

// ---- Cancelamento e estoque ----

test('cancelamento antes do envio não baixa estoque', () => {
  const s = loja();
  cmd(s, 'stock.move', { code: 'H', kind: 'purchase', qty: 5000, cost: 400, reason: 'Compra' });
  const o = cmd(s, 'order.open', {});
  cmd(s, 'order.add', { id: o.id, code: 'X', qty: 2 });
  cmd(s, 'order.cancel', { id: o.id, reason: 'Cliente desistiu' });
  assert.equal(s.ingredients[0].qty, 5000);
  assert.equal(o.status, 'cancelled');
});

test('cancelamento após envio mantém a baixa (produzido) e cancela os tickets do KDS', () => {
  const s = loja();
  cmd(s, 'stock.move', { code: 'H', kind: 'purchase', qty: 5000, cost: 400, reason: 'Compra' });
  const o = vende(s, 2);
  assert.equal(s.ingredients[0].qty, 3000);
  cmd(s, 'order.cancel', { id: o.id, reason: 'Erro do pedido' });
  assert.equal(s.ingredients[0].qty, 3000);
  assert.ok(s.tickets.filter((t) => t.orderId === o.id).every((t) => t.status === 'cancelled'));
});

test('cancelamento exige motivo e não vale para pedido pago', () => {
  const s = loja();
  cmd(s, 'stock.move', { code: 'H', kind: 'purchase', qty: 5000, cost: 400, reason: 'Compra' });
  const o = vende(s, 1);
  assert.throws(() => cmd(s, 'order.cancel', { id: o.id, reason: '' }), /motivo/i);
  cmd(s, 'order.pay', { id: o.id, payments: [{ method: 'cash', amount: 2500 }] });
  assert.throws(() => cmd(s, 'order.cancel', { id: o.id, reason: 'tarde' }));
});

// ---- FEFO com vários lotes ----

function comLotes() {
  const s = loja();
  const rec = (lot, qty, expires, cost) =>
    cmd(s, 'batch.receive', { code: 'H', lot, qty, cost, manufactured: '2026-12-01', expires });
  rec('L-TARDE', 3000, '2027-01-30', 500);
  rec('L-CEDO', 2000, '2026-12-20', 300);
  rec('L-MEIO', 2000, '2027-01-05', 400);
  return s;
}

test('FEFO consome primeiro o lote que vence antes e atravessa lotes', () => {
  const s = comLotes();
  const plan = planBatches(s, 'H', 3000, NOW);
  assert.deepEqual(
    plan.map((a) => [a.lot, a.qty]),
    [
      ['L-CEDO', 2000],
      ['L-MEIO', 1000],
    ],
  );
});

test('FEFO na venda baixa os lotes e o custo vem dos lotes usados', () => {
  const s = comLotes();
  const o = vende(s, 3);
  const qty = (lot) => s.batches.find((b) => b.lot === lot).qty;
  assert.equal(qty('L-CEDO'), 0);
  assert.equal(qty('L-MEIO'), 1000);
  assert.equal(qty('L-TARDE'), 3000);
  assert.equal(o.items[0].cost, 2 * 300 + 400);
  assert.equal(s.ingredients[0].qty, 4000);
});

test('FEFO ignora lote vencido e recusa se só sobrar vencido', () => {
  const s = comLotes();
  const later = Date.parse('2026-12-25T15:00:00Z'); // L-CEDO já venceu
  const plan = planBatches(s, 'H', 2000, later);
  assert.equal(plan[0].lot, 'L-MEIO');
  assert.ok(!plan.some((a) => a.lot === 'L-CEDO'));
  assert.throws(() => planBatches(s, 'H', 6000, later), /insuficiente/i);
});

test('lote duplicado e validade antes da fabricação são recusados', () => {
  const s = comLotes();
  assert.throws(() =>
    cmd(s, 'batch.receive', {
      code: 'H',
      lot: 'L-CEDO',
      qty: 1,
      cost: 1,
      manufactured: '2026-12-01',
      expires: '2027-01-01',
    }),
  );
  assert.throws(() =>
    cmd(s, 'batch.receive', {
      code: 'H',
      lot: 'L-X',
      qty: 1,
      cost: 1,
      manufactured: '2026-12-05',
      expires: '2026-12-01',
    }),
  );
});
