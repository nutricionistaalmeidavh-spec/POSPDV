import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';

const dir = mkdtempSync(join(tmpdir(), 'pospdv-plus-'));
const child = spawn(process.execPath, ['server/index.js'], {
  env: {
    ...process.env,
    POSPDV_LOCAL_AUTH: '0',
    NODE_ENV: 'test',
    PORT: '0',
    POSPDV_DATA_DIR: dir,
    POSPDV_LAN: '0',
  },
  stdio: ['ignore', 'pipe', 'inherit'],
});
let browser;
try {
  const base = await new Promise((resolve, reject) => {
    let output = '';
    const timer = setTimeout(() => reject(Error('Servidor não iniciou')), 10000);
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
  const cmd = async (action, data) => {
    const r = await fetch(base + '/api/command', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action, data }),
    });
    const j = await r.json();
    assert.equal(r.status, 200, j.error);
    return j.result;
  };
  const read = async () => (await fetch(base + '/api/state')).json();
  await cmd('product.save', { code: 'A', name: 'Lanche A', price: 1000, station: 'Nenhum' });
  await cmd('product.save', { code: 'B', name: 'Suco B', price: 800, station: 'Nenhum' });
  await cmd('cash.open', { opening: 0 });
  browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('dialog', (d) => d.accept());

  await page.goto(base + '/configuracoes.html');
  await page.getByRole('tab', { name: 'Vendas e caixa' }).click();
  await page.locator('#promotion-list', { hasText: 'Nenhuma promoção' }).waitFor();
  await page.locator('#promotion-new').click();
  const promo = page.locator('#promotion-form');
  await promo.locator('[name="name"]').fill('Dois lanches');
  await promo.locator('#promotion-items select').selectOption('A');
  await promo.locator('#promotion-items input').fill('2');
  await promo.locator('[name="price"]').fill('15');
  await promo.getByRole('button', { name: 'Salvar promoção' }).click();
  await page.locator('#promotion-list', { hasText: 'Dois lanches' }).waitFor();
  await page.locator('#promotion-new').click();
  await promo.locator('[name="name"]').fill('Lanche e suco');
  await promo.locator('[name="kind"]').selectOption('bundle');
  await promo.locator('#promotion-items select').nth(0).selectOption('A');
  await promo.locator('#promotion-items select').nth(1).selectOption('B');
  await promo.locator('[name="price"]').fill('12');
  await promo.getByRole('button', { name: 'Salvar promoção' }).click();
  await page.locator('#promotion-list', { hasText: 'Lanche e suco' }).waitFor();
  await page.getByRole('tab', { name: 'Pagamentos' }).click();
  await page.locator('[name="creditBps"]').fill('5');
  await page.locator('#payment-fees-form').getByRole('button', { name: 'Salvar taxas de cartão' }).click();
  await page.locator('#feedback', { hasText: 'Taxas salvas' }).waitFor();

  let o = await cmd('order.open', {});
  o = await cmd('order.customer', { id: o.id, customer: 'Cliente Teste', phone: '16999999999' });
  await cmd('order.add', { id: o.id, code: 'A', qty: 2 });
  o = await cmd('order.add', { id: o.id, code: 'B', qty: 1 });
  assert.equal(o.total, 2200);
  assert.equal(o.promotionDiscount, 600);
  await page.goto(base + '/index.html');
  await page.evaluate((id) => sessionStorage.setItem('pospdv-order', id), o.id);
  await page.reload();
  await page.locator('#comanda-atual', { hasText: '#' + o.number }).waitFor();
  await page.locator('[data-k="F10"]').click();
  const payment = page.locator('dialog.advanced-checkout');
  await payment.waitFor();
  await payment.locator('[name="mode"]').selectOption('items');
  await payment.locator('[data-item] select').nth(0).selectOption('credit');
  await payment.locator('[data-item] select').nth(1).selectOption('fiado');
  await payment.locator('[data-submit]').click();
  await page.locator('dialog.app-confirm [value=ok]').click();
  await payment.waitFor({ state: 'hidden' });
  await page.waitForFunction(() => !sessionStorage.getItem('pospdv-order'));
  let state = await read();
  const paid = state.orders.find((x) => x.id === o.id);
  assert.equal(paid.status, 'paid');
  assert.ok(paid.deferredAmount > 0);
  assert.ok(paid.feeTotal > 0);
  assert.equal(
    paid.itemPayments.reduce((n, p) => n + p.amount, 0),
    paid.total,
  );
  assert.equal(state.accounts.find((a) => a.orderId === paid.id).amount, paid.deferredAmount);

  await page.goto(base + '/financeiro.html');
  await page.getByRole('tab', { name: 'Contas' }).click();
  await page.locator('#new-account').click();
  const form = page.locator('#account-form');
  await form.locator('[name="name"]').fill('Energia variável');
  await form.locator('[name="amount"]').fill('100');
  await form.locator('[name="due"]').fill('2027-01-10');
  await form.locator('[name="competence"]').fill('2027-01-01');
  await form.locator('[name="repeat"]').fill('2');
  await form.locator('[name="customMonths"]').check();
  await form.locator('[data-amount]').nth(1).fill('125');
  await form.locator('[data-due]').nth(1).fill('2027-02-15');
  await form.getByRole('button', { name: 'Salvar conta' }).click();
  await page.locator('#account-dialog').waitFor({ state: 'hidden' });
  state = await read();
  const accounts = state.accounts.filter((a) => a.name === 'Energia variável');
  assert.deepEqual(
    accounts.map((a) => a.amount),
    [10000, 12500],
  );
  assert.equal(accounts[1].due, '2027-02-15');

  const customerId = paid.customerId;
  await page.getByRole('tab', { name: 'Fiado por cliente' }).click();
  await page.locator('#credit-customers').getByRole('button', { name: 'Ver conta' }).click();
  await page.locator('#credit-day-form [name="creditDay"]').fill('5');
  await page.getByRole('button', { name: 'Salvar dia' }).click();
  await page.locator('#feedback', { hasText: 'vencem no dia 5' }).waitFor();
  assert.equal((await read()).customers.find((c) => c.id === customerId).creditDay, 5);

  const second = await cmd('order.open', {});
  await cmd('order.add', { id: second.id, code: 'B', qty: 1 });
  await cmd('order.customer', { id: second.id, customerId });
  const base2 = (await read()).orders.find((x) => x.id === second.id).total;
  await cmd('order.pay', {
    id: second.id,
    checkout: {
      rows: [{ method: 'fiado', amount: base2 }],
      customerId,
      creditDue: '2099-01-05',
      expectedTotal: base2,
      expectedFeeTotal: 0,
      expectedBase: base2,
    },
  });
  await page.reload();
  await page.getByRole('tab', { name: 'Fiado por cliente' }).click();
  await page.locator('#credit-customers').getByRole('button', { name: 'Ver conta' }).click();
  if (process.env.QA_SHOT)
    await page.screenshot({ path: process.env.QA_SHOT + '-conta.png', fullPage: true });
  await page.locator('#credit-detail').getByRole('button', { name: 'Receber tudo ou parte' }).click();
  if (process.env.QA_SHOT) await page.screenshot({ path: process.env.QA_SHOT + '-receber.png' });
  await page.getByRole('button', { name: 'Confirmar recebimento' }).click();
  await page.locator('#feedback', { hasText: 'Conta quitada' }).waitFor();
  state = await read();
  const credits = state.accounts.filter((a) => a.category === 'sale_credit' && a.customerId === customerId);
  assert.equal(credits.length, 2);
  assert.ok(credits.every((a) => a.settlements.reduce((n, x) => n + x.amount, 0) === a.amount));

  // Dia padrão da loja: vale para cliente sem dia próprio; o do cliente tem prioridade.
  await page.locator('#credit-default-form [name="creditDay"]').fill('10');
  await page.getByRole('button', { name: 'Salvar padrão' }).click();
  await page.locator('#feedback', { hasText: 'vencem no dia 10' }).waitFor();
  if (process.env.QA_SHOT)
    await page.screenshot({ path: process.env.QA_SHOT + '-padrao.png', fullPage: true });
  const other = await cmd('customer.save', { name: 'Sem dia próprio', phone: '16988888888' });
  const third = await cmd('order.open', {});
  await cmd('order.add', { id: third.id, code: 'B', qty: 1 });
  await cmd('order.customer', { id: third.id, customerId });
  const [due, defaultDue] = await page.evaluate(
    async ({ id, other }) => {
      const { advancedPayment } = await import('/checkout-ui.js');
      const s = await (await fetch('/api/state')).json();
      advancedPayment(
        s.orders.find((o) => o.id === id),
        s,
      );
      const form = document.querySelector('.advanced-checkout form').elements;
      const own = form.creditDue.value;
      form.customerId.value = other;
      form.customerId.dispatchEvent(new Event('change', { bubbles: true }));
      return [own, form.creditDue.value];
    },
    { id: third.id, other: other.id },
  );
  const [y, m] = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' })
    .format(new Date())
    .split('-')
    .map(Number);
  assert.equal(due, new Date(Date.UTC(y, m, 5)).toISOString().slice(0, 10));
  assert.equal(defaultDue, new Date(Date.UTC(y, m, 10)).toISOString().slice(0, 10));
  await page.goto(base + '/configuracoes.html');
  await page.getByRole('tab', { name: 'Equipe' }).click();
  await page.locator('#service-form [name="serviceCreditPayout"]').selectOption('sale');
  await page.locator('#service-form [name="servicePercent"]').fill('10');
  if (process.env.QA_SHOT)
    await page.locator('#service-form').screenshot({ path: process.env.QA_SHOT + '-taxa.png' });
  await page.getByRole('button', { name: 'Salvar taxa' }).click();
  await page.locator('#feedback', { hasText: 'Taxa de serviço salva' }).waitFor();
  assert.equal((await read()).settings.serviceCreditPayout, 'sale');
  assert.deepEqual(errors, []);
  console.log(
    'Chromium Plus: promoções, fiado, conta do cliente, rateio, cartão e recorrência personalizada aprovados.',
  );
} finally {
  await browser?.close();
  if (child.exitCode === null) {
    child.kill();
    await once(child, 'exit');
  }
  rmSync(dir, { recursive: true, force: true });
}
