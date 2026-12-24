import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
const dir = mkdtempSync(join(tmpdir(), 'pospdv-browser-')),
  token = 'b'.repeat(40);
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
    child.once('exit', () => {
      clearTimeout(timer);
      reject(Error('Servidor encerrou'));
    });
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
  await command('product.save', { code: '1001', name: 'X-Burger', price: 1200, station: 'Chapa' });
  await command('table.save', { id: 'M1', name: 'Mesa 01', x: 0, y: 0 });
  browser = await chromium.launch({ headless: true });
  const context = await browser.newContext();
  await context.addInitScript(() => {
    const Original = window.WebSocket;
    window.__posSockets = [];
    window.WebSocket = class extends Original {
      constructor(...args) {
        super(...args);
        window.__posSockets.push(this);
      }
    };
  });
  const kds = await context.newPage(),
    mesas = await context.newPage(),
    garcom = await context.newPage();
  const errors = [];
  for (const page of [kds, mesas, garcom]) page.on('pageerror', (e) => errors.push(e.message));
  let stateRequests = 0;
  kds.on('request', (r) => {
    if (new URL(r.url()).pathname === '/api/state') stateRequests++;
  });
  await Promise.all([
    kds.goto(base + '/kds.html'),
    mesas.goto(base + '/mesas.html'),
    garcom.goto(base + '/garcom.html'),
  ]);
  await kds.getByText('Tempo real', { exact: true }).waitFor();
  await mesas.getByText('Conectado • tempo real', { exact: true }).waitFor();
  await mesas.getByRole('button', { name: /Mesa 01/ }).waitFor();
  await garcom.locator('input[name="token"]').fill(token);
  await garcom.getByRole('button', { name: 'Entrar' }).click();
  await garcom.getByText('Tempo real', { exact: true }).waitFor();
  garcom.once('dialog', (d) => d.accept());
  await garcom.getByRole('button', { name: /Mesa 01/ }).click();
  await garcom.getByRole('button', { name: /X-Burger/ }).click();
  await garcom.getByRole('button', { name: 'Adicionar', exact: true }).click();
  await garcom.getByRole('button', { name: 'Enviar à cozinha' }).click();
  await kds.locator('.c-rec .ped').getByText('X-Burger', { exact: false }).waitFor();
  await mesas.getByRole('button', { name: /Mesa 01.*Ocupada/ }).waitFor();
  await garcom.getByRole('button', { name: 'Solicitar fechamento' }).click();
  await mesas.getByRole('button', { name: /Mesa 01.*Fechamento/ }).waitFor();
  await kds.getByRole('button', { name: 'Iniciar preparo' }).click();
  await kds.locator('.c-pre .ped').getByText('X-Burger', { exact: false }).waitFor();
  await kds.waitForTimeout(500);
  const count = stateRequests;
  await kds.waitForTimeout(5500);
  assert.equal(stateRequests, count, 'KDS fez polling HTTP com WebSocket saudável');
  const o = await command('order.open', {});
  await command('order.add', { id: o.id, code: '1001', qty: 2 });
  await kds.evaluate(() => window.__posSockets.at(-1).close());
  await command('order.send', { id: o.id });
  await kds.getByText('Tempo real', { exact: true }).waitFor();
  await kds.locator('.c-rec .ped').getByText('2×', { exact: true }).waitFor();
  // O estado pode chegar pela contingência HTTP antes de o socket voltar.
  await kds.waitForFunction(() => window.__posSockets.length >= 2);
  assert.deepEqual(errors, []);
  console.log('Chromium: garçom → mesa → KDS, fechamento, cronômetro sem polling e reconexão aprovados.');
} finally {
  await browser?.close();
  if (child.exitCode === null) {
    child.kill();
    await once(child, 'exit');
  }
  rmSync(dir, { recursive: true, force: true });
}
