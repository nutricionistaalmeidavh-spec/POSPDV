import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';

const dir = mkdtempSync(join(tmpdir(), 'pospdv-lucro-'));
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
  const shots = process.env.POSPDV_QA_SHOTS;
  browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 1366, height: 768 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('dialog', (d) => d.accept());
  const shot = async (name, selector) => {
    if (!shots) return;
    if (selector) await page.locator(selector).screenshot({ path: join(shots, name + '.png') });
    else await page.screenshot({ path: join(shots, name + '.png'), fullPage: true });
  };

  // Cadastro: o lucro aparece enquanto digita e o custo é salvo.
  await cmd('product.save', { code: 'X', name: 'Refrigerante sem custo', price: 700, station: 'Nenhum' });
  await page.goto(base + '/catalogo.html');
  await page.locator('#cost-field').waitFor();
  await page.locator('input[name=name]').fill('Cerveja long neck');
  await page.locator('input[name=price]').fill('10');
  await page.locator('input[name=cost]').fill('6');
  await page.locator('#cost-info', { hasText: 'Lucro por unidade: R$ 4,00 (40,0%)' }).waitFor();
  await page.locator('input[name=stockQty]').fill('50');
  await page.locator('#advanced summary').click();
  await page.locator('input[name=code]').fill('BEER');
  await page.locator('input[name=station]').fill('Nenhum');
  await shot('cadastro');
  await page.locator('#form button[type=submit]').click();
  await page.locator('#products', { hasText: 'Custo R$ 6,00' }).waitFor();
  await page.goto(base + '/catalogo.html?filtro=sem-custo');
  await page.locator('#products', { hasText: 'Falta: Refrigerante sem custo' }).waitFor();
  assert.equal(await page.locator('#products tr').count(), 1);
  await shot('sem-custo');

  // Vendas: à vista, fiado e uma sem custo.
  await cmd('cash.open', { opening: 0 });
  const sell = async (code, fiado) => {
    const o = await cmd('order.open', {});
    const added = await cmd('order.add', { id: o.id, code, qty: 1 });
    if (!fiado) return cmd('order.pay', { id: o.id, payments: [{ method: 'cash', amount: added.total }] });
    const c = await cmd('order.customer', { id: o.id, customer: 'Ana Souza', phone: '16999999999' });
    return cmd('order.pay', {
      id: o.id,
      checkout: {
        rows: [{ method: 'fiado', amount: added.total }],
        customerId: c.customerId,
        creditDue: '2099-01-05',
        expectedTotal: added.total,
        expectedFeeTotal: 0,
        expectedBase: added.total,
      },
    });
  };
  await sell('BEER');
  await sell('BEER', true);
  await sell('X');

  await page.goto(base + '/relatorios.html');
  const profit = page.locator('#sale-profit');
  await profit.locator('tbody tr').nth(2).waitFor();
  const text = (await profit.innerText()).replace(/\u00a0/g, ' ');
  assert.match(text, /Lucro das vendas com custo informado\s*R\$ 8,00/);
  assert.match(text, /Lucro do fiado a receber\s*R\$ 4,00/);
  assert.match(text, /1 venda ficou fora do lucro/);
  assert.match(text, /Falta custo: Refrigerante sem custo/);
  await shot('relatorio-lucro', '#sale-profit');
  await page.locator('#profit-filter').selectOption('credit');
  assert.equal(await profit.locator('tbody tr').count(), 1);
  await shot('relatorio');

  await page.goto(base + '/financeiro.html');
  await page.locator('#shift-profit', { hasText: 'R$ 8,00 (sem contar 1 venda sem custo)' }).waitFor();
  await shot('caixa');
  await page.getByRole('tab', { name: 'Fiado por cliente' }).click();
  await page.locator('#credit-metrics', { hasText: /Lucro a receber\s*R\$\s4,00/ }).waitFor();
  await page.getByRole('button', { name: 'Ver conta' }).click();
  await page.locator('#credit-detail', { hasText: /Lucro previsto\s*R\$\s4,00/ }).waitFor();
  await shot('fiado');
  const state = await (await fetch(base + '/api/state')).json();
  const account = state.accounts.find((a) => a.category === 'sale_credit');
  await cmd('finance.settle', { id: account.id, method: 'pix', amount: 500 });
  await page.locator('#credit-detail', { hasText: /Lucro já recebido\s*R\$\s2,00/ }).waitFor();

  // No celular, os blocos novos cabem na tela.
  await page.setViewportSize({ width: 390, height: 844 });
  for (const [path, selector] of [
    ['catalogo.html', '#cost-field'],
    ['relatorios.html', '#sale-profit'],
  ]) {
    await page.goto(base + '/' + path);
    await page.locator(selector).waitFor();
    await page.waitForTimeout(500);
    const box = await page.locator(selector).boundingBox();
    assert.ok(box.x >= 0 && box.x + box.width <= 391, selector + ' estoura a largura no celular');
    if (path === 'relatorios.html') await shot('relatorio-celular', selector);
  }

  await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto(base + '/financeiro.html');
  await page.getByRole('tab', { name: 'Caixa', exact: true }).click();
  await page.getByRole('button', { name: 'Fechar caixa' }).click();
  await page.locator('#cash-form input[name=amount]').fill('17');
  await page.locator('#cash-form button[type=submit], #cash-form .btn.primary').first().click();
  await page.locator('#feedback', { hasText: 'Lucro das vendas do turno: R$ 8,00' }).waitFor();
  assert.deepEqual(errors, []);
  console.log('Lucro: cadastro, relatório, fiado e fechamento OK');
} finally {
  await browser?.close();
  if (child.exitCode === null) {
    child.kill();
    await once(child, 'exit');
  }
  rmSync(dir, { recursive: true, force: true });
}
