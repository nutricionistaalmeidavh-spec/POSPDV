// Gera docs/manual/Manual-Instalacao-POSPDV.pdf com as telas reais de ativação e primeiro acesso.
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { generateKeyPairSync } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const folder = fileURLToPath(new URL('../docs/manual/', import.meta.url));
const browser = await chromium.launch();
async function shot(name, env) {
  const dir = mkdtempSync(join(tmpdir(), 'pospdv-manual-'));
  const child = spawn(process.execPath, ['server/index.js'], {
    env: {
      ...process.env,
      NODE_ENV: 'test',
      PORT: '0',
      POSPDV_LAN: '0',
      POSPDV_LOCAL_AUTH: '1',
      POSPDV_DATA_DIR: dir,
      ...env,
    },
  });
  try {
    let errors = '';
    child.stderr.on('data', (b) => (errors += b));
    const base = await new Promise((resolve, reject) => {
      child.stdout.on('data', (b) => {
        const m = String(b).match(/http:\/\/127\S+/);
        if (m) resolve(m[0]);
      });
      child.once('exit', () => reject(Error('Servidor encerrou: ' + errors)));
    });
    const page = await browser.newPage({ viewport: { width: 520, height: 720 }, deviceScaleFactor: 2 });
    await page.goto(base + '/login.html');
    await page.waitForTimeout(700);
    await page.locator('main.panel').screenshot({ path: join(folder, name) });
    await page.close();
  } finally {
    if (child.exitCode === null) {
      child.kill();
      await once(child, 'exit');
    }
    rmSync(dir, { recursive: true, force: true });
  }
}
try {
  const { publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const key = join(mkdtempSync(join(tmpdir(), 'pospdv-manual-chave-')), 'key.json');
  writeFileSync(key, JSON.stringify(publicKey.export({ format: 'jwk' })));
  await shot('ativacao.png', {
    POSPDV_COMMERCIAL_REQUIRED: '1',
    POSPDV_TEST_COMMERCIAL_KEY: key,
  });
  await shot('acesso.png', {});
  const page = await browser.newPage();
  await page.goto(pathToFileURL(join(folder, 'manual.html')).href);
  await page.pdf({
    path: join(folder, 'Manual-Instalacao-POSPDV.pdf'),
    preferCSSPageSize: true,
    printBackground: true,
  });
} finally {
  await browser.close();
}
