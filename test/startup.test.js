import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import startup from '../desktop/startup.cjs';
const { classify, startServer, readyWithin, redact, describe, record, saveDiagnostics } = startup;

const run = (code, onExit) =>
  startServer({ command: process.execPath, args: ['-e', code], options: { env: process.env }, onExit });
const folder = (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'pospdv-partida-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
};

test('partida: abertura lenta não derruba o servidor e termina bem', async () => {
  const a = run(
    "console.log('POSPDV etapa: abrindo os dados');setTimeout(()=>console.log('POSPDV: http://127.0.0.1:4321'),900);setInterval(()=>{},1000)",
  );
  assert.equal(await readyWithin(a.ready, 200), false);
  assert.equal(a.child.exitCode, null);
  assert.equal(await readyWithin(a.ready, 15000), true);
  assert.equal(await a.ready, 'http://127.0.0.1:4321');
  assert.equal(a.info().stage, 'abrindo os dados');
  await a.stop();
});

test('partida: falha traz o motivo inteiro, mesmo com texto longo', async () => {
  const a = run("console.error('SqliteError: file is not a database'+' x'.repeat(2000));process.exitCode=1");
  await assert.rejects(readyWithin(a.ready, 15000), (e) => e.problem.kind === 'database');
  assert.match(a.info().error, /not a database/);
  await a.stop();
});

test('partida: executável ausente vira instalação incompleta', async () => {
  const a = startServer({ command: join(tmpdir(), 'nao-existe.exe'), args: [], options: {} });
  await assert.rejects(a.ready, (e) => e.problem.kind === 'incomplete');
  await a.stop();
});

test('partida: queda durante o uso avisa; parada pedida não', async () => {
  let exits = 0;
  const line = "console.log('POSPDV: http://127.0.0.1:1');";
  const crash = await new Promise((resolve) => {
    run(line + 'setTimeout(()=>process.exit(3),100)', resolve);
  });
  assert.equal(crash, 3);
  const a = run(line + 'setInterval(()=>{},1000)', () => exits++);
  await a.ready;
  await a.stop();
  assert.equal(exits, 0);
});

test('partida: causas conhecidas têm explicação própria e só as passageiras se repetem', () => {
  for (const [text, kind, retry] of [
    ['Error: Esta base foi atualizada por uma versão mais nova do POSPDV.', 'newer-data', false],
    ['Error: ENOSPC: no space left on device', 'disk-full', false],
    ['errcode: 26 file is not a database', 'database', false],
    ['Error: EPERM: operation not permitted', 'blocked', true],
    ["Error [ERR_MODULE_NOT_FOUND]: Cannot find package 'ws'", 'incomplete', true],
    ['qualquer outra coisa', 'unknown', true],
  ]) {
    const p = classify(text);
    assert.deepEqual([p.kind, p.retry], [kind, retry], text);
    assert.doesNotMatch(p.message + p.detail, /servidor|SQLite|stderr/i);
  }
});

test('partida: diagnóstico esconde usuário e e-mail, tem limite e usa a primeira pasta possível', (t) => {
  const dir = folder(t);
  const entry = describe({
    version: '9.9.9',
    result: 'Falhou',
    elapsed: 1500,
    stage: 'abrindo os dados',
    error: join(homedir(), 'x.js') + ' cliente@loja.com.br',
  });
  assert.doesNotMatch(entry, /cliente@loja/);
  if (homedir().length > 1) assert.equal(entry.includes(homedir()), false);
  assert.match(entry, /1\.5 s/);
  assert.equal(redact('a b@c.com d'), 'a [e-mail] d');
  for (let i = 0; i < 300; i++) record(dir, entry);
  assert.ok(readFileSync(join(dir, 'partida.log'), 'utf8').length <= 61000);
  const file = saveDiagnostics(dir, [join(dir, 'nao-existe'), dir]);
  assert.equal(file, join(dir, 'POSPDV-diagnostico.txt'));
  assert.match(readFileSync(file, 'utf8'), /POSPDV 9\.9\.9/);
  record(join(dir, 'nao-existe'), entry);
});

test('partida: Excel, PDF e certificado só carregam no primeiro uso', (t) => {
  const dir = folder(t);
  const probe = join(dir, 'probe.mjs');
  writeFileSync(
    probe,
    `import Module from 'node:module';
    process.on('exit',()=>{const n=Object.keys(Module._cache).filter(f=>/node_modules[\\\\/](exceljs|pdfkit|node-forge)[\\\\/]/.test(f));console.log('PESADOS '+n.length)});
    for (const f of ['reports','spreadsheets','lan']) await import(new URL('server/'+f+'.js', ${JSON.stringify(new URL('../', import.meta.url).href)}));`,
  );
  const r = spawnSync(process.execPath, [probe], { encoding: 'utf8' });
  assert.match(r.stdout, /PESADOS 0/, r.stderr);
});

test('partida: manual acompanha o instalador', () => {
  assert.ok(existsSync('docs/manual/Manual-Instalacao-POSPDV.pdf'));
  assert.match(readFileSync('electron-builder.yml', 'utf8'), /Manual-Instalacao-POSPDV\.pdf/);
});
