// QA Chromium com autenticação local LIGADA: setup, login pela tela, escopo do caixa e aprovação do admin.
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
const dir = mkdtempSync(join(tmpdir(), 'pospdv-auth-qa-')),
  child = spawn(process.execPath, ['server/index.js'], {
    env: { ...process.env, POSPDV_LOCAL_AUTH: '1', PORT: '0', POSPDV_DATA_DIR: dir },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
let browser;
try {
  const base = await new Promise((resolve, reject) => {
    let out = '';
    const timer = setTimeout(() => reject(Error('timeout')), 10000);
    child.stdout.on('data', (b) => {
      out += b;
      const m = out.match(/http:\/\/127\.0\.0\.1:\d+/);
      if (m) {
        clearTimeout(timer);
        resolve(m[0]);
      }
    });
    child.once('exit', () => reject(Error('server exited')));
  });
  browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));

  // 1. Primeiro acesso: sem sessão vai para o login, que oferece o cadastro do administrador.
  await page.goto(base + '/');
  await page.waitForURL(/login\.html/);
  await page.fill('input[name=name]', 'Dona');
  await page.fill('input[name=username]', 'admin');
  await page.fill('input[name=password]', 'password-admin');
  await page.click('button.btn.primary');
  await page.waitForURL((u) => !u.pathname.endsWith('/login.html'));
  const adminCmd = (action, data) =>
    page.evaluate(async ([action, data]) => (await import('/api.js')).command(action, data), [action, data]);
  await adminCmd('user.create', {
    name: 'Caixa',
    username: 'caixa',
    password: 'password-caixa',
    role: 'cashier',
  });
  await adminCmd('product.save', { code: 'X', name: 'Lanche', price: 10000, station: 'Chapa' });

  // 2. Login do caixa pela tela.
  await page.context().clearCookies();
  await page.goto(base + '/login.html');
  await page.fill('input[name=username]', 'caixa');
  await page.fill('input[name=password]', 'password-caixa');
  await page.click('button.btn.primary');
  await page.waitForURL((u) => !u.pathname.endsWith('/login.html'));
  const raw = (action, data) =>
    page.evaluate(
      async ([action, data]) => {
        const r = await fetch('/api/command', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action, data }),
        });
        return { status: r.status, body: await r.json() };
      },
      [action, data],
    );

  // 3. Escopo: caixa não executa ação de administrador.
  assert.equal((await raw('user.create', {})).status, 403);
  assert.equal((await raw('settings.cashier', { cashierDiscountPct: 100 })).status, 403);

  // 4. Desconto acima do limite abre o diálogo de aprovação; senha do admin libera.
  await raw('cash.open', { opening: 0 });
  const o = (await raw('order.open', {})).body.result;
  await raw('order.add', { id: o.id, code: 'X', qty: 1 });
  const pending = page.evaluate(
    async (id) =>
      (await import('/api.js')).command('order.discount', { id, amount: 3000, reason: 'Reclamação' }),
    o.id,
  );
  const dialog = page.locator('dialog.approval-dialog');
  await dialog.waitFor();
  await dialog.locator('input[name=username]').fill('admin');
  await dialog.locator('input[name=password]').fill('password-admin');
  await dialog.locator('button[value=ok]').click();
  const res = await pending;
  assert.equal(res.discount, 3000);
  assert.equal(res.approvedBy, 'Dona');

  // 5. Cancelar a aprovação interrompe a operação.
  await raw('order.send', { id: o.id });
  const refused = page.evaluate(async (id) => {
    try {
      await (await import('/api.js')).command('order.cancel', { id, reason: 'Erro' });
      return 'executou';
    } catch (e) {
      return e.message;
    }
  }, o.id);
  await dialog.waitFor();
  await dialog.locator('button[value=cancel]').click();
  assert.equal(await refused, 'Operação não aprovada');

  assert.deepEqual(errors, []);
  console.log('Chromium com login: setup, login do caixa, escopo e aprovação do administrador aprovados.');
} finally {
  await browser?.close();
  child.kill();
  await once(child, 'exit').catch(() => {});
  rmSync(dir, { recursive: true, force: true });
}
