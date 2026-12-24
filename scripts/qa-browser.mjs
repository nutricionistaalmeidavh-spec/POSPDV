import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
const dir = mkdtempSync(join(tmpdir(), 'pospdv-qa-')),
  child = spawn(process.execPath, ['server/index.js'], {
    env: { ...process.env, POSPDV_LOCAL_AUTH: '0', NODE_ENV: 'test', PORT: '0', POSPDV_DATA_DIR: dir },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
let browser;
try {
  const base = await new Promise((resolve, reject) => {
    let output = '';
    const timer = setTimeout(() => reject(Error('timeout')), 10000);
    child.stdout.on('data', (b) => {
      output += b;
      const m = output.match(/http:\/\/127\.0\.0\.1:\d+/);
      if (m) {
        clearTimeout(timer);
        resolve(m[0]);
      }
    });
    child.once('exit', () => {
      clearTimeout(timer);
      reject(Error('server exited'));
    });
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
  browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(base + '/catalogo.html');
  await page.locator('#metrics').getByText('Produtos cadastrados').waitFor();
  await page.locator('input[name=name]').fill('Café expresso');
  await page.locator('input[name=price]').fill('5.50');
  await page.locator('input[name=stockQty]').fill('10');
  const [savedCoffee] = await Promise.all([
    page.waitForResponse((r) => r.url().endsWith('/api/command') && r.request().method() === 'POST'),
    page.getByRole('button', { name: 'Salvar no cardápio' }).click(),
  ]);
  assert.equal(savedCoffee.status(), 200, await savedCoffee.text());
  await page.locator('#feedback').waitFor();
  assert.equal(await page.locator('#feedback').innerText(), 'Produto disponível no cardápio.');
  const catalog = await (await fetch(base + '/api/state')).json();
  const coffee = catalog.products.find((p) => p.name === 'Café expresso');
  assert.ok(coffee.code);
  assert.equal(coffee.price, 550);
  assert.equal(coffee.stockQty, 10);
  assert.equal(coffee.active, true);
  await page.getByRole('button', { name: '+ Novo produto' }).click();
  await page.locator('input[name=name]').fill('Suco natural');
  await page.locator('input[name=price]').fill('8.00');
  await page.locator('input[name=stockQty]').fill('12');
  const photo = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 640;
    const ctx = canvas.getContext('2d');
    const data = ctx.createImageData(640, 640);
    let seed = 12345;
    for (let i = 0; i < data.data.length; i += 4) {
      for (let j = 0; j < 3; j++) {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        data.data[i + j] = seed >>> 24;
      }
      data.data[i + 3] = 255;
    }
    ctx.putImageData(data, 0, 0);
    return canvas.toDataURL('image/png').split(',')[1];
  });
  await page.locator('#foto-input').setInputFiles({
    name: 'foto.png',
    mimeType: 'image/png',
    buffer: Buffer.from(photo, 'base64'),
  });
  await page.waitForFunction(() =>
    document.querySelector('#foto-prev').style.backgroundImage.includes('data:'),
  );
  await page.getByRole('button', { name: 'Salvar no cardápio' }).click();
  await page.waitForFunction(
    () => document.querySelector('#editor-title').textContent === 'Editar Suco natural',
  );
  const juice = (await (await fetch(base + '/api/state')).json()).products.find(
    (p) => p.name === 'Suco natural',
  );
  assert.equal(juice.stockQty, 12);
  const picture = await fetch(base + juice.image);
  assert.equal(picture.headers.get('content-type'), 'image/jpeg');
  const photoBytes = (await picture.arrayBuffer()).byteLength;
  assert.ok(photoBytes > 49000 && photoBytes <= 300000);
  await page.goto(base + '/financeiro.html');
  await page.getByRole('button', { name: 'Abrir caixa' }).click();
  await page.locator('#cash-form input[name=amount]').fill('100');
  await page.locator('#cash-form').getByRole('button', { name: 'Confirmar' }).click();
  await page.getByRole('button', { name: 'Fechar caixa' }).waitFor();
  await cmd('product.save', { code: '1001', name: 'X-Burger', price: 1200, station: 'Chapa' });
  await cmd('table.save', { id: 'M1', name: 'Mesa 01', x: 0, y: 0 });
  await cmd('ingredient.save', { code: 'I', name: 'Pão', unit: 'un', min: 1000, cost: 100 });
  await cmd('stock.move', { code: 'I', kind: 'purchase', qty: 50000, cost: 100, reason: 'Compra' });
  await cmd('recipe.save', { code: '1001', yield: 1, items: [{ code: 'I', qty: 1000 }] });
  const o = await cmd('order.open', {});
  await cmd('order.add', { id: o.id, code: '1001', qty: 1 });
  const parallel = await Promise.all(
    Array.from({ length: 20 }, () =>
      fetch(base + '/api/command', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'order.pay',
          data: { id: o.id, payments: [{ method: 'cash', amount: 1200 }] },
        }),
      }),
    ),
  );
  assert.equal(parallel.filter((r) => r.status === 200).length, 1);
  assert.equal(parallel.filter((r) => r.status === 422).length, 19);
  await page.goto(base + '/relatorios.html');
  await page.locator('#metrics').getByText('Faturamento', { exact: true }).waitFor();
  await page.locator('#trend .trend-bar').first().waitFor();
  await page.locator('#trend .trend-bar').first().click();
  assert.equal(await page.locator('#report-details').evaluate((d) => d.open), true);
  await page.locator('#details-close').click();
  assert.equal(await page.locator('#heatmap .heat-cell').count(), 168);
  await page.locator('#menu-rows').getByText('X-Burger').waitFor();
  assert.equal(await page.locator('.matrix-card').count(), 4);
  await page.locator('.matrix-card.star').click();
  await page.locator('#report-details').waitFor();
  await page.locator('#details-close').click();
  const nav = page.getByRole('button', { name: 'Recolher menu lateral' });
  await nav.click();
  assert.equal(await page.locator('.shell').evaluate((e) => e.classList.contains('sidebar-collapsed')), true);
  await page.reload();
  await page.getByRole('button', { name: 'Expandir menu lateral' }).click();
  assert.match(await page.locator('#metrics').innerText(), /12,00/);
  const [pdf] = await Promise.all([page.waitForEvent('download'), page.locator('#pdf').click()]);
  assert.equal(pdf.suggestedFilename(), 'POSPDV-relatorio.pdf');
  const [xlsx] = await Promise.all([page.waitForEvent('download'), page.locator('#xlsx').click()]);
  assert.equal(xlsx.suggestedFilename(), 'POSPDV-relatorio.xlsx');
  await page.goto(base + '/configuracoes.html');
  const tab = (name) => page.getByRole('tab', { name, exact: true }).click();
  await tab('Rede e aparelhos');
  await page.getByText('Rede local HTTPS/WSS', { exact: true }).waitFor();
  const toggle = page.getByRole('button', { name: 'Recolher Rede local HTTPS/WSS' });
  await toggle.click();
  assert.equal(await page.locator('#lan-form').isVisible(), false);
  await page.getByRole('button', { name: 'Expandir Rede local HTTPS/WSS' }).click();
  await page.locator('#setup-network').click();
  await page.locator('#setup-dialog').waitFor();
  await page.locator('#setup-next').click();
  await page.locator('#setup-title').getByText('Conectar dispositivo · 2/3').waitFor();
  await page.locator('#setup-next').click();
  await page.locator('#setup-title').getByText('Conectar dispositivo · 3/3').waitFor();
  await page.locator('#setup-close').click();
  await tab('Loja');
  await page.locator('#business-form input[name=name]').fill('Restaurante QA');
  await page.locator('#business-form').getByRole('button', { name: 'Salvar identidade' }).click();
  await page.getByText('Identidade salva.', { exact: true }).waitFor();
  await tab('Backup');
  await page.locator('#backup-now').click();
  await page.getByText('Cópia de hoje criada', { exact: false }).waitFor();
  await tab('Rede e aparelhos');
  await page.locator('#device-form input[name=name]').fill('Cozinha 1');
  await page.locator('#device-form select[name=role]').selectOption('kitchen');
  await page.getByRole('button', { name: 'Criar credencial' }).click();
  await page.locator('#token-box').waitFor();
  assert.equal((await page.locator('#token').inputValue()).length, 64);
  await page.getByRole('button', { name: 'Ocultar' }).click();
  mkdirSync('qa-artifacts', { recursive: true });
  for (const name of [
    'index',
    'catalogo',
    'mesas',
    'comandas',
    'kds',
    'estoque',
    'fichas',
    'lotes',
    'delivery',
    'financeiro',
    'relatorios',
    'equipamentos',
    'configuracoes',
    'garcom',
    'cozinha-remota',
  ]) {
    await page.goto(base + '/' + name + '.html');
    await page.waitForTimeout(300);
    assert.equal(
      await page.locator('body').evaluate((e) => e.scrollWidth <= innerWidth + 2),
      true,
      name + ' overflow horizontal',
    );
    await page.screenshot({ path: 'qa-artifacts/' + name + '.png', fullPage: true });
  }
  assert.deepEqual(errors, []);
  console.log(
    'QA Chromium: 15 telas, caixa, exportação, credenciais e 20 pagamentos concorrentes (1 confirmado).',
  );
} finally {
  await browser?.close();
  if (child.exitCode === null) {
    child.kill();
    await once(child, 'exit');
  }
  rmSync(dir, { recursive: true, force: true });
}
