// Self-service de ponta a ponta: a balança e a impressora ficam no segundo computador, o caixa no principal.
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { comandaCode } from '../src/comanda-code.js';

const root = mkdtempSync(join(tmpdir(), 'pospdv-balanca-browser-'));
const shots = process.env.QA_SHOTS || 'qa-artifacts';
mkdirSync(shots, { recursive: true });
// Porta serial de mentira que responde como a Systel com o peso escrito no arquivo.
const weight = join(root, 'peso.txt');
const put = (v) => writeFileSync(weight, v);
put('0.000');
const serial = join(root, 'serial.mjs');
writeFileSync(
  serial,
  `import { EventEmitter } from 'node:events'; import { readFileSync } from 'node:fs';
export class SerialPort extends EventEmitter { isOpen = false;
 open(cb){this.isOpen=true;cb()} close(cb){this.isOpen=false;cb?.()}
 write(d,cb){cb?.(); if(d[0]===5) this.emit('data',Buffer.from('\\x02'+readFileSync(${JSON.stringify(weight)},'utf8')+'\\x03K','latin1'))} }`,
);
const preload = join(root, 'preload.mjs');
writeFileSync(
  preload,
  `import { registerHooks } from 'node:module';
registerHooks({ resolve(s, c, next) { return s === 'serialport' ? { url: ${JSON.stringify(pathToFileURL(serial).href)}, shortCircuit: true } : next(s, c); } });`,
);
const printed = [];
const printer = createServer((s) => {
  const chunks = [];
  s.on('data', (d) => chunks.push(d));
  s.on('end', () => printed.push(Buffer.concat(chunks).toString('latin1')));
}).listen(0, '127.0.0.1');
await once(printer, 'listening');
const probe = createServer().listen(0, '127.0.0.1');
await once(probe, 'listening');
const port = String(probe.address().port);
await new Promise((r) => probe.close(r));
const children = [];
async function start(script, dir) {
  const child = spawn(process.execPath, ['--import', pathToFileURL(preload).href, 'server/' + script], {
    env: {
      ...process.env,
      NODE_ENV: 'test',
      PORT: '0',
      POSPDV_DATA_DIR: dir,
      POSPDV_TERMINAL_PORT: port,
      POSPDV_TERMINAL_HOSTS: '127.0.0.1',
    },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  children.push(child);
  let out = '';
  return new Promise((resolve, reject) => {
    child.stdout.on('data', (b) => {
      const m = (out += b).match(/http:\/\/127\.0\.0\.1:\d+/);
      if (m) resolve({ base: m[0], child });
    });
    child.once('exit', () => reject(Error('servidor encerrado')));
  });
}
const post = async (base, path, data, cookie = '') => {
  const r = await fetch(base + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: cookie },
    body: JSON.stringify(data),
  });
  const body = await r.json();
  assert.equal(r.status, 200, path + ' ' + JSON.stringify(body));
  return { body, cookie: r.headers.get('set-cookie')?.split(';')[0] };
};
const browser = await chromium.launch();
try {
  const main = await start('index.js', join(root, 'principal'));
  const user = { username: 'dono', password: 'senha-do-dono' };
  const { cookie } = await post(main.base, '/api/auth/setup', { name: 'Dono', ...user });
  const command = async (action, data) =>
    (await post(main.base, '/api/command', { action, data }, cookie)).body.result;
  await command('product.save', {
    code: '1',
    name: 'Self-service',
    price: 8490,
    saleUnit: 'kg',
    stockMode: 'none',
    station: 'Nenhum',
  });
  await command('cash.open', { opening: 0 });
  const { code } = (await post(main.base, '/api/terminals/code', {}, cookie)).body;
  const dir = join(root, 'segundo');
  const fresh = await start('index.js', dir);
  await post(fresh.base, '/api/terminal/connect', { code });
  fresh.child.kill();
  await once(fresh.child, 'exit');
  const second = await start('terminal.js', dir);
  const there = (await post(second.base, '/api/auth/login', user)).cookie;
  await post(
    second.base,
    '/api/terminal/scale',
    {
      path: 'COM3',
      baud: '9600',
      protocol: 'systel',
      divisor: '1000',
      dataBits: '8',
      stopBits: '1',
      parity: 'none',
    },
    there,
  );
  const profile = { transport: 'tcp', host: '127.0.0.1', port: printer.address().port, paper: '80mm' };
  const config = {
    code: '1',
    min: 50,
    lines: ['Refri lata', 'Refri 600 ml', 'Agua mineral'],
    printer: profile,
  };

  const open = async (base, value, path) => {
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const [name, token] = value.split('=');
    await context.addCookies([{ name, value: token, url: base }]);
    await context.addInitScript(() => {
      Element.prototype.requestFullscreen = async () => {};
    });
    const page = await context.newPage();
    page.on('pageerror', (e) => assert.fail(e.message));
    await page.goto(base + path);
    return page;
  };
  const scale = await open(second.base, there, '/balanca.html');
  await scale.waitForFunction(() => document.querySelector('#form').elements.code.options.length === 2);
  await scale.selectOption('[name=code]', '1');
  await scale.screenshot({ path: join(shots, 'balanca-1-configurar.png'), fullPage: true });
  await scale.click('#form .primary');
  await scale.waitForFunction(() => !document.querySelector('#start').disabled);
  await post(second.base, '/api/station', config, there);
  await scale.reload();
  await scale.waitForFunction(() => !document.querySelector('#start').disabled);

  put('0.650'); // prato esquecido antes de iniciar não pode ser lançado
  await scale.click('#start');
  const message = (text) =>
    scale.waitForFunction((t) => document.querySelector('#station-message').textContent.includes(t), text, {
      timeout: 10000,
    });
  await message('Retire o prato');
  await scale.waitForTimeout(1800);
  assert.equal(printed.length, 0);
  put('0.000');
  await message('Coloque o prato');
  await scale.screenshot({ path: join(shots, 'balanca-2-vazia.png') });
  const plate = async (kg, number) => {
    put(kg);
    await message('Pegue o cupom ' + number);
    await scale.waitForTimeout(1500);
    assert.equal(printed.length, number, 'um cupom por prato');
  };
  await plate('0.802', 1);
  assert.equal(await scale.isVisible('#release'), false);
  await scale.screenshot({ path: join(shots, 'balanca-3-cupom.png') });
  assert.match(printed[0], /COMANDA 1/);
  assert.match(printed[0], /0,802 kg x 84,90 +R\$ 68,09/);
  put('0.000');
  await message('Coloque o prato');
  await plate('0.500', 2);

  // Balança que não avisa o zero: a tela libera pelo botão, uma vez por prato.
  put('---');
  await scale.waitForSelector('#release', { timeout: 10000 });
  await scale.screenshot({ path: join(shots, 'balanca-7-liberar.png') });
  await scale.click('#release');
  await scale.waitForSelector('#release', { state: 'hidden' });
  put('0.000');
  await message('Coloque o prato');

  // Caixa, no principal: o leitor digita o código e dá Enter.
  const cash = await open(main.base, cookie, '/index.html');
  await cash.evaluate(() => document.querySelector('dialog[open]')?.close());
  const scan = async (number) => {
    await cash.fill('#barcode', comandaCode(number));
    await cash.press('#barcode', 'Enter');
  };
  await cash.waitForFunction(() => !document.querySelector('#barcode').disabled);
  await scan(1);
  await cash.waitForFunction(() => document.body.textContent.includes('Comanda #1'));
  await scan(2);
  await cash.waitForSelector('.app-confirm');
  await cash.screenshot({ path: join(shots, 'balanca-4-juntar.png') });
  await cash.keyboard.press('Enter');
  await cash.waitForFunction(() => /110,54/.test(document.body.textContent));
  await cash.screenshot({ path: join(shots, 'balanca-5-caixa.png') });
  await scan(2);
  await cash.waitForFunction(() => document.body.textContent.includes('já entrou em outra conta'));

  // Impressora desligada: a venda fica registrada e a tela oferece imprimir de novo.
  await new Promise((r) => printer.close(r));
  put('0.000');
  await message('Coloque o prato');
  put('0.300');
  await message('O cupom não saiu');
  await scale.screenshot({ path: join(shots, 'balanca-6-sem-papel.png') });
  assert.equal(await scale.isVisible('#again'), true);
  console.log('Balança automática: pesagem, cupom, leitor no caixa, contas juntas e falha de impressora OK');
} finally {
  await browser.close();
  printer.close();
  for (const c of children)
    if (c.exitCode === null) {
      c.kill();
      await once(c, 'exit');
    }
  rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}
