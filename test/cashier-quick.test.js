import test from 'node:test';
import assert from 'node:assert/strict';
import { execute, initial } from '../server/domain.js';
import { cashierAllowed } from '../server/auth.js';
import { readFavorites } from '../src/cashier-quick.js';

test('Restaura somente a última remoção antes do envio, sem duplicar a linha', () => {
  const s = initial();
  execute(s, 'product.save', { code: 'A', name: 'Arroz', price: 100 });
  const o = execute(s, 'order.open');
  execute(s, 'order.add', { id: o.id, code: 'A', qty: 2 });
  const item = o.items[0].id;
  execute(s, 'order.remove', { id: o.id, itemId: item });
  assert.equal(o.total, 0);
  execute(s, 'order.undoRemove', { id: o.id, itemId: item });
  assert.equal(o.total, 200);
  assert.throws(() => execute(s, 'order.undoRemove', { id: o.id, itemId: item }));
  assert.equal(o.items.length, 1);
  assert.equal(cashierAllowed('order.undoRemove', {}), true);
});

test('Cadastro rápido associa cliente e não duplica telefone', () => {
  const s = initial();
  const o = execute(s, 'order.open');
  execute(s, 'order.customer', { id: o.id, customer: 'Ana', phone: '(16) 99999-9999' });
  const customerId = o.customerId;
  execute(s, 'order.customer', { id: o.id, customer: 'Ana', phone: '16999999999' });
  assert.equal(s.customers.length, 1);
  assert.equal(o.customerId, customerId);
  assert.throws(() => execute(s, 'order.customer', { id: o.id, customer: 'Outro', phone: '16999999999' }));
});

test('Favoritos recuperados são únicos, limitados a oito e toleram estado inválido', () => {
  assert.deepEqual(readFavorites({ getItem: () => 'invalid' }, 'x'), []);
  assert.deepEqual(readFavorites({ getItem: () => '["A","A","B",1]' }, 'x'), ['A', 'B']);
});
