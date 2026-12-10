import test from 'node:test';
import assert from 'node:assert/strict';
import { initial, execute, board } from '../server/domain.js';
test('catalog, modifiers, combos and immutable prices', () => {
  const s = initial();
  execute(s, 'product.save', {
    code: 'A',
    name: 'Lanche',
    price: 1200,
    station: 'Chapa',
    groups: [{ name: 'Adicional', min: 0, max: 1, options: [{ id: 'bacon', name: 'Bacon', price: 300 }] }],
  });
  execute(s, 'product.save', {
    code: 'C',
    name: 'Combo',
    price: 2000,
    station: 'Chapa',
    components: [{ code: 'A', qty: 2 }],
  });
  const o = execute(s, 'order.open', {});
  execute(s, 'order.add', { id: o.id, code: 'A', qty: 2, options: ['bacon'] });
  execute(s, 'order.add', { id: o.id, code: 'C', qty: 1 });
  assert.equal(o.total, 5000);
  execute(s, 'product.save', { code: 'A', name: 'Novo', price: 1, station: 'Chapa' });
  assert.equal(o.total, 5000);
  assert.throws(() => execute(s, 'order.add', { id: o.id, code: 'A', qty: -1 }));
});
test('table transfer, merge, split payment and closed sale protection', () => {
  const s = initial();
  execute(s, 'table.save', { id: '1', name: 'Mesa 1', x: 0, y: 0 });
  execute(s, 'table.save', { id: '2', name: 'Mesa 2', x: 20, y: 30 });
  execute(s, 'product.save', { code: 'A', name: 'Lanche', price: 1000, station: 'Chapa' });
  const o = execute(s, 'order.open', { table: '1' });
  execute(s, 'order.add', { id: o.id, code: 'A', qty: 2 });
  execute(s, 'table.transfer', { from: '1', to: '2' });
  const p = execute(s, 'order.open', { table: '1' });
  execute(s, 'order.add', { id: p.id, code: 'A', qty: 1 });
  execute(s, 'table.merge', { from: '1', to: '2' });
  execute(s, 'cash.open', { opening: 0 });
  assert.equal(o.total, 3000);
  assert.equal(p.status, 'merged');
  assert.throws(() => execute(s, 'order.pay', { id: o.id, payments: [{ method: 'pix', amount: 1 }] }));
  execute(s, 'order.pay', {
    id: o.id,
    payments: [
      { method: 'pix', amount: 1000 },
      { method: 'cash', amount: 2000 },
    ],
  });
  assert.equal(o.status, 'paid');
  assert.throws(() => execute(s, 'order.add', { id: o.id, code: 'A', qty: 1 }));
});
test('KDS dispatch idempotency, overdue, priority and delivery transitions', () => {
  const s = initial();
  execute(s, 'product.save', { code: 'A', name: 'Lanche', price: 1000, station: 'Chapa' });
  const o = execute(s, 'order.open', {});
  execute(s, 'order.add', { id: o.id, code: 'A', qty: 1 });
  execute(s, 'order.send', { id: o.id }, 1000);
  execute(s, 'order.send', { id: o.id }, 1000);
  assert.equal(s.tickets.length, 1);
  const t = s.tickets[0];
  execute(s, 'kds.advance', { id: t.id, expected: 'received' }, 2000);
  assert.equal(board(s, 400000)[0].column, 'overdue');
  execute(s, 'kds.prioritize', { id: t.id }, 400000);
  assert.equal(t.status, 'preparing');
  execute(s, 'kds.advance', { id: t.id, expected: 'preparing' }, 401000);
  execute(s, 'kds.advance', { id: t.id, expected: 'ready' }, 402000);
  assert.equal(board(s, 403000).length, 0);
});

test('cadastro mínimo gera códigos distintos e quantidade é opcional', () => {
  const s = initial();
  const a = execute(s, 'product.save', { name: 'Café', price: 500 });
  const b = execute(s, 'product.save', { name: 'Café', price: 500, stockQty: 2 });
  assert.notEqual(a.code, b.code);
  assert.equal(a.active, true);
  assert.equal(a.stockQty, null);
  assert.equal(b.stockQty, 2);
  assert.throws(() => execute(s, 'product.save', { name: '', price: 500 }), /nome/);
  assert.throws(() => execute(s, 'product.save', { name: 'Café', price: -1 }), /preço/);
  assert.throws(
    () => execute(s, 'product.save', { code: b.code, name: 'Outro', price: 1, create: true }),
    /Código já cadastrado/,
  );
  const o = execute(s, 'order.open', {});
  execute(s, 'order.add', { id: o.id, code: b.code, qty: 1 });
  execute(s, 'order.send', { id: o.id });
  assert.equal(s.products.find((p) => p.code === b.code).stockQty, 1);
  execute(s, 'order.send', { id: o.id });
  assert.equal(s.products.find((p) => p.code === b.code).stockQty, 1);
});
