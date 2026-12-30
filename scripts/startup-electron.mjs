// Partida real no Electron: normal, demorada, com dados danificados e com queda durante o uso.
import { _electron as electron } from 'playwright';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';

const root = mkdtempSync(join(tmpdir(), 'pospdv-partida-electron-'));
// Responde aos avisos nativos e registra o que a pessoa veria.
const stub = join(root, 'stub.cjs');
writeFileSync(
  stub,
  `const { appendFileSync } = require('node:fs');
const cp = require('node:child_process');
const { dialog, shell, app } = require('electron');
const note = (v) => appendFileSync(process.env.QA_LOG, JSON.stringify(v) + '\\n');
const spawn = cp.spawn;
cp.spawn = (...a) => { const c = spawn(...a); note({ pid: c.pid }); return c; };
app.setPath('desktop', process.env.QA_DESKTOP);
shell.showItemInFolder = () => {};
const answers = JSON.parse(process.env.QA_ANSWERS);
dialog.showErrorBox = (title, detail) => note({ message: title, detail });
dialog.showMessageBox = async (...a) => {
  const o = a.at(-1);
  note({ message: o.message, detail: o.detail, buttons: o.buttons });
  if (o.signal) {
    if (!o.signal.aborted) await new Promise((r) => o.signal.addEventListener('abort', r, { once: true }));
    return { response: o.cancelId };
  }
  return { response: answers.shift() ?? o.cancelId };
};
`,
);
let n = 0;
function scenario(answers, extra = {}) {
  const dir = join(root, 'caso-' + ++n);
  const desktop = join(dir, 'desktop');
  const data = join(dir, 'data');
  mkdirSync(desktop, { recursive: true });
  mkdirSync(data);
  const log = join(dir, 'log');
  writeFileSync(log, '');
  return {
    data,
    desktop,
    notes: () => readFileSync(log, 'utf8').split('\n').filter(Boolean).map(JSON.parse),
    args: ['-r', stub, '.', '--no-update-check'],
    env: {
      ...process.env,
      POSPDV_NODE: process.execPath,
      POSPDV_DATA_DIR: data,
      QA_LOG: log,
      QA_DESKTOP: desktop,
      QA_ANSWERS: JSON.stringify(answers),
      ...extra,
    },
  };
}
async function mainPage(app) {
  for (let i = 0; i < 300; i++) {
    const page = app.windows().find((w) => /login\.html/.test(w.url()));
    if (page) return page;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw Error('A tela de acesso não abriu');
}
const messages = (s) => s.notes().filter((x) => x.message);
const bin = createRequire(import.meta.url)('electron');
const exitOf = (s) =>
  new Promise((resolve, reject) => {
    const child = spawn(bin, [...(process.getuid?.() === 0 ? ['--no-sandbox'] : []), ...s.args], {
      env: s.env,
    });
    const timer = setTimeout(() => {
      child.kill();
      reject(Error('O programa não fechou'));
    }, 40000);
    child.once('exit', (code) => {
      clearTimeout(timer);
      resolve(code);
    });
  });

try {
  // Normal: tela de espera primeiro, depois só a janela principal.
  let s = scenario([]);
  let app = await electron.launch({ args: s.args, env: s.env, timeout: 45000 });
  const splash = await app.firstWindow();
  if (/splash\.html/.test(splash.url()))
    assert.match(await splash.content().catch(() => 'Preparando o sistema'), /Preparando o sistema/);
  await mainPage(app);
  for (let i = 0; i < 100 && app.windows().length > 1; i++) await new Promise((r) => setTimeout(r, 100));
  assert.equal(app.windows().length, 1);
  assert.equal(messages(s).length, 0);
  await app.close();
  assert.match(readFileSync(join(s.data, 'partida.log'), 'utf8'), /Resultado: Aberto/);

  // Demorada: avisa, continua esperando e o aviso some sozinho quando abre.
  s = scenario([], { POSPDV_STARTUP_SLOW_MS: '20' });
  app = await electron.launch({ args: s.args, env: s.env, timeout: 45000 });
  await mainPage(app);
  assert.equal(messages(s)[0].message, 'O POSPDV está demorando para abrir');
  assert.equal(messages(s)[0].buttons[1], 'Tentar de novo');
  assert.equal(s.notes().filter((x) => x.pid).length, 1);
  await app.close();

  // Dados danificados: explica, salva o diagnóstico, tenta de novo, não mexe no arquivo.
  s = scenario([1, 0, 0, 2]);
  const bad = Buffer.alloc(8192, 7);
  writeFileSync(join(s.data, 'pos.sqlite'), bad);
  assert.equal(await exitOf(s), 1);
  assert.deepEqual(
    messages(s).map((x) => x.message),
    [
      'O arquivo de dados do POSPDV está danificado',
      'Diagnóstico salvo',
      'O arquivo de dados do POSPDV está danificado',
      'O arquivo de dados do POSPDV está danificado',
    ],
  );
  assert.equal(s.notes().filter((x) => x.pid).length, 2);
  assert.ok(existsSync(join(s.desktop, 'POSPDV-diagnostico.txt')));
  assert.match(readFileSync(join(s.desktop, 'POSPDV-diagnostico.txt'), 'utf8'), /Falhou: database/);
  assert.deepEqual(readFileSync(join(s.data, 'pos.sqlite')), bad);

  // Queda durante o uso.
  s = scenario([2]);
  app = await electron.launch({ args: s.args, env: s.env, timeout: 45000 });
  await mainPage(app);
  const closed = app.waitForEvent('close');
  process.kill(s.notes().find((x) => x.pid).pid);
  await closed;
  assert.equal(messages(s)[0].message, 'O POSPDV parou de responder');
  console.log('Partida no Electron: normal, demorada, dados danificados e queda OK');
} finally {
  rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}
