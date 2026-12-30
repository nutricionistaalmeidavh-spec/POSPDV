import { _electron as electron } from 'playwright';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createStore } from '../server/store.js';

const dir = mkdtempSync(join(tmpdir(), 'pospdv-customer-electron-'));
let app;
// A primeira janela é a tela de espera; a principal abre depois.
async function mainWindow(target) {
  for (let i = 0; i < 300; i++) {
    const found = target.windows().find((w) => /^http:/.test(w.url()));
    if (found) return found;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw Error('A tela principal não abriu');
}
try {
  app = await electron.launch({
    args: ['.', '--no-update-check'],
    env: { ...process.env, POSPDV_NODE: process.execPath, POSPDV_DATA_DIR: dir },
    timeout: 45000,
  });
  const page = await mainWindow(app);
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
  await checkout.getByRole('button', { name: 'Conferir e receber' }).click();
  await page.locator('dialog.app-confirm [value=ok]').click();
  assert.equal((await pending).status(), 200);
  let state = await read();
  assert.equal(state.orders.find((o) => o.status === 'paid').total, 500);
  assert.equal(state.products.find((p) => p.code === product.code).stockQty, 9);

  // F9 e F10 usam o mesmo checkout e confirmam a venda no backend.
  await barcode.fill(product.code);
  await barcode.press('Enter');
  await page.locator('#itens').getByText('Café QA', { exact: false }).first().waitFor();
  await page.locator('button[data-k="F9"]').click();
  const paymentPrompt = page.locator('dialog.advanced-checkout');
  await paymentPrompt.waitFor();
  await paymentPrompt.getByLabel('Forma de pagamento').selectOption('cash');
  const quickPayment = page.waitForResponse(
    (r) => r.url().endsWith('/api/command') && r.request().postDataJSON().action === 'order.pay',
  );
  await paymentPrompt.getByRole('button', { name: 'Conferir e receber' }).click();
  await page.locator('dialog.app-confirm [value=ok]').click();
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
  await page.locator('button[data-k="F11"]').click();
  assert.equal((await manualPrint).status(), 200);
  state = await read();
  assert.ok(state.printJobs.some((job) => job.printerId === printer.body.result.id));
  // Exercise the real copy/share UI on a paid receipt. The shell is intercepted so
  // QA never opens a real browser or contacts a customer.
  await app.evaluate(({ shell }) => {
    globalThis.qaExternal = [];
    shell.openExternal = async (url) => {
      globalThis.qaExternal.push(url);
    };
  });
  await page.goto(base + '/comandas.html');
  await page.locator('#filter').selectOption('paid');
  await page.locator('#orders').getByRole('button', { name: 'Ver' }).first().click();
  const share = page.getByRole('button', { name: 'Compartilhar comprovante' });
  await share.click();
  const phonePrompt = page.locator('dialog.app-prompt');
  await phonePrompt.locator('input[name=value]').fill('');
  await phonePrompt.getByRole('button', { name: 'Confirmar' }).click();
  await page.getByText('Comprovante copiado.', { exact: true }).waitFor();
  assert.match(await app.evaluate(({ clipboard }) => clipboard.readText()), /Comprovante não fiscal/);
  await share.click();
  await phonePrompt.locator('input[name=value]').fill('81999999999');
  page.once('dialog', (dialog) => dialog.accept());
  await phonePrompt.getByRole('button', { name: 'Confirmar' }).click();
  await page.waitForFunction(async () => (await fetch('/api/state')).ok);
  for (let tries = 0; tries < 30 && !(await app.evaluate(() => globalThis.qaExternal.length)); tries++)
    await new Promise((resolve) => setTimeout(resolve, 100));
  const links = await app.evaluate(() => globalThis.qaExternal);
  assert.equal(links.length, 1);
  assert.match(links[0], /^https:\/\/wa\.me\/5581999999999\?text=/);
  assert.match(decodeURIComponent(links[0]), /Comprovante não fiscal/);
  assert.equal(
    await page.evaluate(async () => {
      try {
        await window.pospdvDesktop.openExternal('https://example.com/');
        return false;
      } catch {
        return true;
      }
    }),
    true,
  );

  // Real Pix copy button, without accepting or registering a payment.
  await page.evaluate(async () => {
    const { confirmPix } = await import('/pix-dialog.js');
    void confirmPix(
      { type: 'email', key: 'qa@example.com', name: 'Loja QA', city: 'RECIFE' },
      { total: 500, number: 1 },
      [{ method: 'pix', amount: 500 }],
    );
  });
  const pix = page.locator('dialog').filter({ hasText: 'Receber via Pix' });
  const payload = await pix.locator('textarea').inputValue();
  await pix.getByRole('button', { name: 'Copiar código' }).click();
  for (
    let tries = 0;
    tries < 30 && (await app.evaluate(({ clipboard }) => clipboard.readText())) !== payload;
    tries++
  )
    await new Promise((resolve) => setTimeout(resolve, 100));
  assert.equal(await app.evaluate(({ clipboard }) => clipboard.readText()), payload);
  await pix.getByRole('button', { name: 'Voltar' }).click();

  // A preference must not depend on the current HTTP port.
  await page.evaluate(async () => {
    const { preferences } = await import('/platform.js');
    preferences.setItem('pospdv-favorites:qa', '["QA"]');
  });
  await page.goto(base + '/index.html');
  mkdirSync('qa-artifacts/customer-regressions', { recursive: true });
  await page.screenshot({ path: 'qa-artifacts/customer-regressions/electron-caixa.png' });
  assert.deepEqual(errors, []);
  await app.close();
  app = null;
  app = await electron.launch({
    args: ['.', '--no-update-check'],
    env: { ...process.env, POSPDV_NODE: process.execPath, POSPDV_DATA_DIR: dir },
    timeout: 45000,
  });
  const reopened = await mainWindow(app);
  await reopened.waitForURL(/login\.html/);
  assert.equal(
    await reopened.evaluate(async () => {
      const { preferences } = await import('/platform.js');
      return preferences.getItem('pospdv-favorites:qa');
    }),
    '["QA"]',
  );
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
