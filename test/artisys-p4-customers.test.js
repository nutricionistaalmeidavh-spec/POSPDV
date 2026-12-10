import test from 'node:test';
import assert from 'node:assert/strict';
import { initial, execute } from '../server/domain.js';
import { publicMenu } from '../server/public-menu.js';
test('customer keeps several addresses and menu does not expose personal data', () => {
  const s = initial();
  const c = execute(s, 'customer.save', { name: 'Cliente privado', phone: '34999999999' });
  execute(s, 'customer.addressSave', { id: c.id, label: 'Casa', address: 'Rua A' });
  execute(s, 'customer.addressSave', { id: c.id, label: 'Trabalho', address: 'Rua B' });
  assert.equal(c.addresses.length, 2);
  execute(s, 'customer.addressRemove', { id: c.id, addressId: c.addresses[0].id });
  assert.equal(c.address, 'Rua B');
  execute(s, 'product.save', { code: 'A', name: '<script>alert(1)</script>', price: 500, stockQty: 10 });
  const html = publicMenu(s);
  assert.ok(html.includes('&lt;script&gt;'));
  assert.ok(!html.includes('Cliente privado'));
  assert.ok(!html.includes('Rua B'));
});
