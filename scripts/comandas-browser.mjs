// Chromium: comanda sem mesa (garçom por cartão), busca global do caixa (F3) e busca paginada em Comandas.
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
const dir = mkdtempSync(join(tmpdir(), 'pospdv-comandas-')),
  token = 'c'.repeat(40);
const child = spawn(process.execPath, ['server/index.js'], {
  env: {
    ...process.env,
    POSPDV_LOCAL_AUTH: '0',
    NODE_ENV: 'test',
    PORT: '0',
    POSPDV_DATA_DIR: dir,
    POSPDV_LAN: '0',
    POSPDV_WAITERS: JSON.stringify({ Ana: token }),
  },
  stdio: ['ignore', 'pipe', 'inherit'],
});
let browser;
try {
  const base = await new Promise((resolve, reject) => {
    let output = '';
    const timer = setTimeout(() => reject(Error('Servidor não iniciou')), 7000);
    child.stdout.on('data', (b) => {
      output += b;
      const m = output.match(/http:\/\/127\.0\.0\.1:\d+/);
      if (m) {
        clearTimeout(timer);
        resolve(m[0]);
      }
    });
    child.once('exit', () => reject(Error('Servidor encerrou')));
  });
  const command = async (action, data) => {
    const r = await fetch(base + '/api/command', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action, data }),
    });
    const j = await r.json();
    assert.equal(r.status, 200, j.error);
    return j.result;
  };
  await command('product.save', { code: '1001', name: 'Chopp', price: 1200, station: 'Nenhum' });
  await command('cash.open', { opening: 0 });
  await command('settings.service', { serviceBps: 1000, serviceMode: 'individual' });
  await command('settings.service', { serviceBps: 1000, serviceMode: 'individual' });
  // Histórico: 120 pedidos pagos para exercitar a paginação.
  for (let i = 0; i < 120; i++) {
    const o = await command('order.open', { customer: 'Hist ' + i });
    await command('order.add', { id: o.id, code: '1001', qty: 1 });
    await command('order.pay', { id: o.id, payments: [{ method: 'pix', amount: 1200 }] });
  }
  browser = await chromium.launch({ headless: true });
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));

  // Garçom abre a comanda 33 sem mesa e lança um item.
  await page.goto(base + '/garcom.html');
  await page.locator('input[name="token"]').fill(token);
  await page.locator('#login-form button').click();
  await page.locator('#card-form input[name="card"]').fill('33');
  page.once('dialog', (d) => d.accept());
  await page.locator('#card-form button').click();
  await page.locator('#order-title', { hasText: 'Comanda 33' }).waitFor();
  await page.locator('[data-product="1001"]').click();
  await page.locator('#item-form button.primary, #item-form button:not([type])').first().click();
  await page.locator('#items', { hasText: 'Chopp' }).waitFor();
  await page.locator('#cards [data-order]', { hasText: 'Comanda 33' }).waitFor();

  // Caixa: F3 busca a comanda 33 e a retoma; também abre a 34 direto pela busca.
  await page.goto(base + '/index.html');
  await page.locator('#comanda-atual').waitFor();
  await page.keyboard.press('F3');
  const dlg = page.locator('dialog.order-search');
  await dlg.locator('input[name="q"]').fill('33');
  await dlg.locator('[data-i="0"]', { hasText: 'Comanda 33' }).click();
  await page.locator('#comanda-atual', { hasText: 'Comanda 33' }).waitFor();
  await page.keyboard.press('F3');
  await dlg.locator('input[name="q"]').fill('34');
  await dlg.locator('button[name="new"]', { hasText: 'Abrir comanda 34' }).click();
  await page.locator('#comanda-atual', { hasText: 'Comanda 34' }).waitFor();

  // Verifica taxa, saldo e repasse via interface em banco isolado.
  await page.goto(base + '/comandas.html');
  await page.locator('#orders tr', { hasText: 'Comanda 33' }).click();
  await page.locator('#details', { hasText: 'Ana' }).waitFor();
  const state = await (await fetch(base + '/api/state')).json();
  const serviceOrder = state.orders.find((o) => o.card === '33');
  assert.equal(serviceOrder.serviceFee, 120);
  await command('order.pay', { id: serviceOrder.id, payments: [{ method: 'cash', amount: 1320 }] });
  await page.goto(base + '/financeiro.html');
  await page.locator('#service-balances', { hasText: 'Ana' }).waitFor();
  await page.locator('#service-balances').getByRole('button', { name: 'Repassar' }).click();
  await page.locator('#service-payout-form input[name="reason"]').fill('Teste de repasse');
  await page.locator('#service-payout-form select[name="method"]').selectOption('cash');
  page.once('dialog', (d) => d.dismiss());
  await page.locator('#service-payout-form').getByRole('button', { name: 'Confirmar repasse' }).click();
  await page.locator('#service-payouts', { hasText: 'Ana' }).waitFor();
  const after = await (await fetch(base + '/api/state')).json();
  const fee = after.accounts.find((a) => a.service?.orderId === serviceOrder.id);
  assert.equal(fee.settlements[0].amount, 120);
  const receipt = await fetch(base + '/api/service/receipt.pdf?id=' + fee.settlements[0].payoutId);
  assert.equal(receipt.status, 200);
  assert.equal(receipt.headers.get('content-type'), 'application/pdf');

  // Verifica taxa, saldo e repasse via interface em banco isolado.
  await page.goto(base + '/comandas.html');
  await page.locator('#orders tr', { hasText: 'Comanda 33' }).click();
  await page.locator('#details', { hasText: 'Ana' }).waitFor();
  const state = await (await fetch(base + '/api/state')).json();
  const serviceOrder = state.orders.find((o) => o.card === '33');
  assert.equal(serviceOrder.serviceFee, 120);
  await command('order.pay', { id: serviceOrder.id, payments: [{ method: 'cash', amount: 1320 }] });
  await page.goto(base + '/financeiro.html');
  await page.locator('#service-balances', { hasText: 'Ana' }).waitFor();
  await page.locator('#service-balances').getByRole('button', { name: 'Repassar' }).click();
  await page.locator('#service-payout-form input[name="reason"]').fill('Teste de repasse');
  await page.locator('#service-payout-form select[name="method"]').selectOption('cash');
  page.once('dialog', (d) => d.dismiss());
  await page.locator('#service-payout-form').getByRole('button', { name: 'Confirmar repasse' }).click();
  await page.locator('#service-payouts', { hasText: 'Ana' }).waitFor();
  const after = await (await fetch(base + '/api/state')).json();
  const fee = after.accounts.find((a) => a.service?.orderId === serviceOrder.id);
  assert.equal(fee.settlements[0].amount, 120);
  const receipt = await fetch(base + '/api/service/receipt.pdf?id=' + fee.settlements[0].payoutId);
  assert.equal(receipt.status, 200);
  assert.equal(receipt.headers.get('content-type'), 'application/pdf');

  // Comandas: busca no servidor pelo histórico e "Carregar mais".
  await page.goto(base + '/comandas.html');
  await page.selectOption('#filter', 'paid');
  await page.locator('#search').fill('Hist');
  await page.locator('#search').fill('Hist');
  await page.locator('#orders tr', { hasText: 'Hist 119' }).waitFor();
  assert.equal(await page.locator('#orders tr', { hasText: 'Hist' }).count(), 50);
  await page.getByRole('button', { name: 'Carregar mais' }).click();
  await page.locator('#orders tr', { hasText: 'Hist 69' }).waitFor();
  await page.locator('#search').fill('Hist 7');
  await page.locator('#orders tr', { hasText: 'Hist 7' }).first().waitFor();
  await page.waitForFunction(() =>
    [...document.querySelectorAll('#orders tr')].every((r) => /Hist 7/.test(r.textContent)),
  );
  assert.deepEqual(errors, []);
  console.log(
    'Chromium: comanda por cartão (garçom), busca F3 no caixa e busca paginada de comandas aprovadas.',
  );
} finally {
  await browser?.close();
  if (child.exitCode === null) {
    child.kill();
    await once(child, 'exit');
  }
  rmSync(dir, { recursive: true, force: true });
}
