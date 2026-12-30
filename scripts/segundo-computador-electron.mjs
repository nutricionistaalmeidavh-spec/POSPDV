// Dois aplicativos reais: o principal gera o código na tela, o segundo digita só o código e vende no mesmo banco.
import { _electron as electron } from 'playwright';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';

const root = mkdtempSync(join(tmpdir(), 'pospdv-segundo-electron-'));
const shots = process.env.QA_SHOTS || 'qa-artifacts';
mkdirSync(shots, { recursive: true });
const probe = createServer().listen(0, '127.0.0.1');
await once(probe, 'listening');
const port = String(probe.address().port);
await new Promise((r) => probe.close(r));
const open = [];
async function launch(name) {
  const app = await electron.launch({
    // Cada aplicativo é um computador: perfil próprio, senão o segundo seria barrado como repetido.
    args: ['.', '--no-update-check', '--user-data-dir=' + join(root, name + '-perfil')],
    env: {
      ...process.env,
      NODE_ENV: 'test',
      POSPDV_NODE: process.execPath,
      POSPDV_DATA_DIR: join(root, name),
      POSPDV_TERMINAL_PORT: port,
      POSPDV_TERMINAL_HOSTS: '127.0.0.1',
    },
    timeout: 45000,
  });
  open.push(app);
  for (let i = 0; i < 300; i++) {
    const page = app.windows().find((w) => /^http:/.test(w.url()));
    if (page) return { app, page };
    await new Promise((r) => setTimeout(r, 100));
  }
  throw Error('A janela principal não abriu');
}
const shot = (page, name) => page.screenshot({ path: join(shots, name + '.png') });
try {
  const main = await launch('principal');
  await main.page.fill('[name=name]', 'Dono da loja');
  await main.page.fill('#form [name=username]', 'dono');
  await main.page.fill('#form [name=password]', 'senha-do-dono');
  await main.page.click('#form button');
  await main.page.waitForURL(/index\.html/);
  const base = new URL(main.page.url()).origin;
  await main.page.goto(base + '/configuracoes.html#aba=Rede e aparelhos');
  await main.page.evaluate(() => document.querySelector('dialog[open]')?.close());
  await main.page.locator('#second-computer').scrollIntoViewIfNeeded();
  await main.page.click('#terminal-code');
  await main.page.waitForFunction(
    () => document.querySelector('#terminal-code-value').textContent.length === 7,
  );
  const code = await main.page.textContent('#terminal-code-value');
  await shot(main.page, 'segundo-1-codigo');

  let second = await launch('segundo');
  await second.page.click('#second-open');
  await second.page.fill('#second [name=code]', code);
  await shot(second.page, 'segundo-2-digitar');
  // O reinício de verdade abre outro processo; aqui basta registrar que foi pedido.
  await second.app.evaluate(({ app }) => {
    app.relaunch = () => (globalThis.relaunched = true);
    app.quit = () => {};
  });
  await second.page.click('#second .primary');
  for (let i = 0; i < 100; i++) {
    if (await second.app.evaluate(() => globalThis.relaunched === true)) break;
    await new Promise((r) => setTimeout(r, 100));
  }
  assert.equal(await second.app.evaluate(() => globalThis.relaunched), true);
  await second.app.evaluate(({ app }) => app.exit(0)).catch(() => {});

  second = await launch('segundo');
  await second.page.waitForFunction(() =>
    /Segundo computador/.test(document.querySelector('#intro')?.textContent || ''),
  );
  await shot(second.page, 'segundo-3-entrar');
  await second.page.fill('#form [name=username]', 'dono');
  await second.page.fill('#form [name=password]', 'senha-do-dono');
  await second.page.click('#form button');
  await second.page.waitForURL(/index\.html/);
  const there = new URL(second.page.url()).origin;
  const command = (page, action, data) =>
    page.evaluate(
      async ([action, data]) => {
        const r = await fetch('/api/command', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action, data }),
        });
        return { status: r.status, ...(await r.json()) };
      },
      [action, data],
    );
  assert.equal(
    (await command(second.page, 'product.save', { code: '7', name: 'Marmita', price: 2500 })).status,
    200,
  );
  const seen = await main.page.evaluate(async () => (await fetch('/api/products?codes=7')).json());
  assert.equal(seen.products[0].name, 'Marmita');
  await shot(second.page, 'segundo-4-caixa');
  // Telas do segundo: sem erro de carga e com o aviso certo.
  const errors = [];
  second.page.on('pageerror', (e) => errors.push(e.message));
  for (const page of [
    'index',
    'mesas',
    'catalogo',
    'financeiro',
    'relatorios',
    'equipamentos',
    'configuracoes',
  ]) {
    await second.page.goto(there + '/' + page + '.html');
    await second.page.waitForTimeout(500);
  }
  assert.deepEqual(errors, []);
  assert.equal(await second.page.locator('#second-main').getAttribute('hidden'), '');
  await second.page.goto(there + '/equipamentos.html');
  await second.page.waitForFunction(() => document.querySelector('#terminal-scale')?.hidden === false);
  await main.page.waitForFunction(() => document.querySelector('#terminal-list').children.length === 1);
  assert.equal(await main.page.locator('#terminal-code-box').getAttribute('hidden'), '');
  await main.page.locator('#second-computer').scrollIntoViewIfNeeded();
  await shot(main.page, 'segundo-5-lista');

  // Principal fecha: a tela do segundo explica e volta sozinha.
  await main.app.close();
  await second.page.goto(there + '/index.html');
  assert.match(await second.page.textContent('h1'), /Procurando o computador principal/);
  await shot(second.page, 'segundo-6-sem-principal');
  await launch('principal');
  await second.page.waitForURL(/login\.html/, { timeout: 30000 });
  console.log('Segundo computador no Electron: código, venda no mesmo banco e volta do principal OK');
} finally {
  for (const app of open) await app.close().catch(() => {});
  rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}
