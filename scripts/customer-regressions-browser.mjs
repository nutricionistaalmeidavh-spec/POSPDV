import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';

const dir = mkdtempSync(join(tmpdir(), 'pospdv-customer-browser-'));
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
    const timer = setTimeout(() => reject(Error('Servidor QA não iniciou')), 15000);
    child.stdout.on('data', (chunk) => {
      output += chunk;
      const match = output.match(/http:\/\/127\.0\.0\.1:\d+/);
      if (match) {
        clearTimeout(timer);
        resolve(match[0]);
      }
    });
    child.once('exit', () => {
      clearTimeout(timer);
      reject(Error('Servidor encerrou'));
    });
  });
  const cmd = async (action, data) => {
    const response = await fetch(base + '/api/command', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action, data }),
    });
    const json = await response.json();
    assert.equal(response.status, 200, json.error);
    return json.result;
  };
  await cmd('product.save', { code: '00123', name: 'Café', price: 500, station: 'Nenhum', stockQty: 100 });
  await cmd('product.save', { code: '123', name: 'Outro', price: 700, station: 'Nenhum', stockQty: 100 });
  await cmd('cash.open', { opening: 0 });
  browser = await chromium.launch({ headless: true });
  mkdirSync('qa-artifacts/customer-regressions', { recursive: true });
  for (const width of [1024, 1366]) {
    const page = await browser.newPage({ viewport: { width, height: 768 } });
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto(base + '/');
    const barcode = page.locator('#barcode');
    await barcode.waitFor({ state: 'visible' });
    await page.waitForFunction(() => !document.querySelector('#barcode').disabled);
    const box = await barcode.boundingBox();
    assert.ok(box && box.width >= 100 && box.x >= 0 && box.x + box.width <= width + 1);
    await barcode.fill('00123');
    await barcode.press('Enter');
    await page.locator('#itens').getByText('Café', { exact: false }).first().waitFor();
    await barcode.fill('123');
    await barcode.press('Enter');
    await page.locator('#itens').getByText('Outro', { exact: false }).first().waitFor();
    assert.match(await page.locator('#total').innerText(), /12,00/);
    await page.screenshot({ path: 'qa-artifacts/customer-regressions/caixa-' + width + '.png' });
    assert.deepEqual(errors, []);
    await page.close();
  }

  // Exercita o HTML real de impressão, capturando a janela criada por printLabels antes de imprimir.
  // A PDF é renderizada pelo Chromium com o tamanho CSS de página, não por um template de teste.
  const page = await browser.newPage();
  await page.goto(base + '/catalogo.html');
  for (const [width, height] of [
    [50, 30],
    [58, 30],
    [40, 30],
    [60, 40],
    [45, 28],
  ]) {
    const name = 'Coca Cola 2 litros';
    const html = await page.evaluate(
      async ({ name, width, height }) => {
        const { printLabels } = await import('/labels.js');
        let captured;
        const append = document.body.append;
        document.body.append = function (...nodes) {
          append.apply(this, nodes);
          for (const node of nodes) {
            if (node.tagName === 'IFRAME') {
              node.contentWindow.print = () => {
                captured = node.contentDocument.documentElement.outerHTML;
              };
            }
          }
        };
        try {
          printLabels({ name, code: '00123', lines: ['R$ 17,49'], width, height, copies: 2 });
          return captured;
        } finally {
          document.body.append = append;
        }
      },
      { name, width, height },
    );
    assert.ok(html, 'HTML da etiqueta não capturado');
    const printed = await browser.newPage();
    await printed.setContent('<!doctype html>' + html);
    await printed.emulateMedia({ media: 'print' });
    const geometry = await printed.locator('.label').evaluateAll((labels) =>
      labels.map((label) => {
        const rect = label.getBoundingClientRect();
        const children = [...label.children].map((child) => {
          const b = child.getBoundingClientRect();
          return {
            contained: b.top >= rect.top - 1 && b.bottom <= rect.bottom + 1,
            text: child.textContent,
          };
        });
        return { width: rect.width, height: rect.height, children };
      }),
    );
    assert.equal(geometry.length, 2);
    for (const label of geometry) {
      assert.ok(Math.abs(label.width - (width * 96) / 25.4) < 1);
      assert.ok(Math.abs(label.height - (height * 96) / 25.4) < 1);
      assert.ok(
        label.children.every((c) => c.contained),
        'conteúdo extrapola a etiqueta',
      );
      assert.equal(label.children[0].text, name);
      assert.equal(label.children[1].text, 'R$ 17,49');
    }
    const pdf = await printed.pdf({
      path: 'qa-artifacts/customer-regressions/etiqueta-' + width + 'x' + height + '.pdf',
      preferCSSPageSize: true,
      printBackground: true,
    });
    const source = pdf.toString('latin1');
    assert.equal((source.match(/\/Type\s*\/Page\b/g) || []).length, 2, 'uma página por etiqueta');
    const dimensions = [...source.matchAll(/\/MediaBox\s*\[\s*0\s+0\s+([\d.]+)\s+([\d.]+)\s*\]/g)];
    assert.ok(dimensions.length > 0, 'PDF sem MediaBox');
    for (const [, w, h] of dimensions) {
      assert.ok(Math.abs(Number(w) - (width * 72) / 25.4) < 2);
      assert.ok(Math.abs(Number(h) - (height * 72) / 25.4) < 2);
    }
    await printed.close();
  }
  await page.close();
  console.log('QA regressões: leitura literal, resolução compacta e dimensões das etiquetas.');
} finally {
  await browser?.close();
  const ended = once(child, 'exit');
  child.kill();
  if (child.exitCode === null) await ended;
  rmSync(dir, { recursive: true, force: true });
}
