import { _electron as electron } from 'playwright';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createStore } from '../server/store.js';

const dir = mkdtempSync(join(tmpdir(), 'pospdv-customer-electron-'));
let app;
try {
  app = await electron.launch({
    args: ['.', '--no-update-check'],
    env: { ...process.env, POSPDV_NODE: process.execPath, POSPDV_DATA_DIR: dir },
    timeout: 45000,
  });
  const page = await app.firstWindow();
  page.setDefaultTimeout(20000);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.waitForURL(/login\.html/);
  await page.fill('input[name=name]', 'Admin QA');
  await page.fill('input[name=username]', 'admin');
  await page.fill('input[name=password]', 'qa-password-1234');
  await page.click('button.btn.primary');
  await page.waitForURL((url) => !url.pathname.endsWith('/login.html'));
  await page.locator('.ob-welcome').getByRole('button', { name: 'Agora não' }).click();
  const base = new URL(page.url()).origin;
  await page.goto(base + '/catalogo.html');
  await page.locator('input[name=name]').fill('Café QA');
  await page.locator('input[name=price]').fill('5.00');
  await page.locator('input[name=stockQty]').fill('10');
  await page.getByRole('button', { name: 'Salvar no cardápio' }).click();
  await page.waitForFunction(() => document.querySelector('#editor-title').textContent === 'Editar Café QA');
  const read = () => page.evaluate(async () => (await fetch('/api/state')).json());
  const product = (await read()).products.find((p) => p.name === 'Café QA');
  assert.ok(product?.code);
  await page.goto(base + '/financeiro.html');
  await page.getByRole('button', { name: 'Abrir caixa' }).click();
  await page.locator('#cash-form input[name=amount]').fill('0');
  await page.locator('#cash-form').getByRole('button', { name: 'Confirmar' }).click();
  await page.getByRole('button', { name: 'Fechar caixa' }).waitFor();
  await page.goto(base + '/index.html');
  const barcode = page.locator('#barcode');
  await page.waitForFunction(() => !document.querySelector('#barcode').disabled);
  await barcode.fill(product.code);
  await barcode.press('Enter');
  await page.locator('#itens').getByText('Café QA', { exact: false }).first().waitFor();
  await page.locator('button[data-k="F10"]').click();
  const checkout = page.locator('dialog.advanced-checkout');
  await checkout.waitFor();
  await checkout.getByLabel('Forma de pagamento').selectOption('cash');
  const pending = page.waitForResponse(
    (r) => r.url().endsWith('/api/command') && r.request().postDataJSON().action === 'order.pay',
  );
  page.once('dialog', (dialog) => dialog.accept());
  await checkout.getByRole('button', { name: 'Conferir e receber' }).click();
  assert.equal((await pending).status(), 200);
  let state = await read();
  assert.equal(state.orders.find((o) => o.status === 'paid').total, 500);
  assert.equal(state.products.find((p) => p.code === product.code).stockQty, 9);

  // O botão principal F9 usava window.prompt(), não suportado pelo Electron.
  // Exercita o modal interno e confirma que a venda chega ao backend.
  await barcode.fill(product.code);
  await barcode.press('Enter');
  await page.locator('#itens').getByText('Café QA', { exact: false }).first().waitFor();
  await page.locator('button[data-k="F9"]').click();
  const paymentPrompt = page.locator('dialog.app-prompt');
  await paymentPrompt.waitFor();
  await paymentPrompt.locator('input[name="value"]').fill('cash');
  const quickPayment = page.waitForResponse(
    (r) => r.url().endsWith('/api/command') && r.request().postDataJSON().action === 'order.pay',
  );
  page.once('dialog', (dialog) => dialog.accept());
  await paymentPrompt.getByRole('button', { name: 'Confirmar' }).click();
  assert.equal((await quickPayment).status(), 200);
  state = await read();
  assert.equal(state.orders.filter((o) => o.status === 'paid').length, 2);

  // F11 deve imprimir diretamente a última venda, sem apenas redirecionar para Equipamentos.
  const printer = await page.evaluate(async () => {
    const response = await fetch('/api/command', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'printer.save',
        data: {
          name: 'Caixa QA',
          transport: 'tcp',
          host: '192.168.254.254',
          port: 9100,
          queue: '',
          path: '',
          baud: 9600,
          paper: '80mm',
          purpose: 'receipt',
          station: '',
          auto: false,
          active: true,
          drawer: false,
        },
      }),
    });
    return { status: response.status, body: await response.json() };
  });
  assert.equal(printer.status, 200, JSON.stringify(printer.body));
  const manualPrint = page.waitForResponse(
    (r) => r.url().endsWith('/api/hardware/print') && r.request().method() === 'POST',
  );
  page.once('dialog', (dialog) => dialog.accept());
  await page.locator('button[data-k="F11"]').click();
  assert.equal((await manualPrint).status(), 200);
  state = await read();
  assert.ok(state.printJobs.some((job) => job.printerId === printer.body.result.id));
  mkdirSync('qa-artifacts/customer-regressions', { recursive: true });
  await page.screenshot({ path: 'qa-artifacts/customer-regressions/electron-caixa.png' });
  assert.deepEqual(errors, []);
  await app.close();
  app = null;
  const store = createStore(join(dir, 'pos.sqlite'));
  try {
    assert.equal(store.read().orders.filter((o) => o.status === 'paid').length, 2);
    assert.equal(store.read().products.find((p) => p.code === product.code).stockQty, 8);
    store.checkIntegrity();
  } finally {
    store.close();
  }
  console.log('Electron real: primeiro acesso, catálogo, caixa, venda e reabertura SQLite.');
} finally {
  await app?.close();
  rmSync(dir, { recursive: true, force: true });
}
