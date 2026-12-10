import test from 'node:test';
import assert from 'node:assert/strict';
import ExcelJS from 'exceljs';
import { initial, execute } from '../server/domain.js';
import { readSheet, previewSheet, applySheet, exportSheet } from '../server/spreadsheets.js';

const productRows = (rows) => ({
  type: 'products',
  mode: 'create',
  headers: ['Nome', 'Preço', 'Quantidade'],
  rows,
});

test('cardápio exige nome, preço e quantidade e aceita zero', () => {
  const s = initial();
  for (const row of [
    ['Café', '5', ''],
    ['Café', '5', '-1'],
    ['', '5', '1'],
    ['Café', '', '1'],
  ]) {
    assert.equal(previewSheet(s, productRows([row])).errors.length, 1);
  }
  const input = productRows([['Café', '5,50', '0']]);
  const preview = previewSheet(s, input);
  assert.equal(preview.errors.length, 0);
  applySheet(s, { ...input, token: preview.token }, 'admin');
  assert.equal(s.products[0].price, 550);
  assert.equal(s.products[0].stockQty, 0);
  const order = execute(s, 'order.open');
  execute(s, 'order.add', { id: order.id, code: s.products[0].code, qty: 1 });
  assert.throws(() => execute(s, 'order.send', { id: order.id }), /Quantidade insuficiente/);
});

test('duplicatas e alteração concorrente impedem confirmação', () => {
  const s = initial();
  const duplicate = productRows([
    ['Café', '2', '1'],
    ['Café', '2', '1'],
  ]);
  assert.ok(previewSheet(s, duplicate).errors.length);
  const input = productRows([['Café', '2', '1']]);
  const preview = previewSheet(s, input);
  execute(s, 'product.save', { name: 'Café', price: 200, stockQty: 1 });
  assert.throws(() => applySheet(s, { ...input, token: preview.token }, 'admin'));
  assert.equal(s.products.length, 1);
});

test('planilha XLSX exportada mantém código e campos opcionais do cadastro', async () => {
  const s = initial();
  execute(s, 'product.save', { code: '001', name: 'Café', price: 200, stockQty: 4, station: 'Bebidas' });
  const result = await exportSheet(s, { type: 'products' });
  const w = new ExcelJS.Workbook();
  await w.xlsx.load(result.buffer);
  assert.equal(w.worksheets[0].getCell('A2').value, '001');
  const parsed = await readSheet({ format: 'xlsx', content: result.buffer.toString('base64') });
  const price = parsed.headers.findIndex((h) => h.includes('Preço'));
  parsed.rows[0][price] = '3,50';
  const input = { ...parsed, type: 'products', mode: 'update' };
  const preview = previewSheet(s, input);
  assert.equal(preview.errors.length, 0);
  applySheet(s, { ...input, token: preview.token }, 'admin');
  assert.equal(s.products[0].price, 350);
  assert.equal(s.products[0].station, 'Bebidas');
  assert.equal(s.products[0].stockQty, 4);
});

test('estoque de ingredientes usa movimentação auditada e não altera custo existente', () => {
  const s = initial();
  const input = {
    type: 'ingredients',
    mode: 'create',
    headers: ['Código', 'Nome', 'Unidade', 'Quantidade', 'Custo'],
    rows: [['I1', 'Farinha', 'kg', '2,5', '4,00']],
  };
  const p = previewSheet(s, input);
  assert.equal(p.errors.length, 0);
  applySheet(s, { ...input, token: p.token }, 'admin');
  assert.equal(s.ingredients[0].qty, 2500);
  assert.equal(s.movements[0].delta, 2500);
  assert.equal(s.ingredients[0].cost, 400);
});
