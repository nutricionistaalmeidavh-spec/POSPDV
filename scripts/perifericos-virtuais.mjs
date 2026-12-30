// Homologação com periféricos virtuais: o aplicativo de verdade (Electron, tela e servidor) conversa com uma
// impressora ESC/POS, uma gaveta e uma balança simuladas. Não substitui o teste com o equipamento físico.
//   Linux:   node scripts/perifericos-virtuais.mjs            (impressora de rede; balança em pseudo-terminal, exige root)
//   Windows: POSPDV_QA_FILA="Caixa Virtual" node scripts/perifericos-virtuais.mjs   (fila do spooler apontada para a porta QA)
//            POSPDV_QA_BALANCA=COM20,COM21 usa um par de portas virtuais (com0com).
import { _electron as electron } from 'playwright';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

const windows = process.platform === 'win32';
const queue = process.env.POSPDV_QA_FILA || '';
const pair = (process.env.POSPDV_QA_BALANCA || '').split(',').filter(Boolean);
const PORT = Number(process.env.POSPDV_QA_PORTA || 9100);
const scaleOn = windows ? pair.length === 2 : process.getuid() === 0;
const dir = mkdtempSync(join(tmpdir(), 'pospdv-virtuais-'));
const results = [];
const ok = (name) => {
  results.push(name);
  console.log('OK  ' + name);
};
async function until(fn, what, ms = 60000) {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw Error('Tempo esgotado: ' + what);
    await sleep(150);
  }
}

// Impressora térmica: separa texto, corte (GS V 0) e pulso da gaveta (ESC p).
function decode(buffer) {
  const out = { text: '', cuts: 0, pulses: [], init: 0 };
  for (let i = 0; i < buffer.length; i++) {
    const [a, b] = [buffer[i], buffer[i + 1]];
    if (a === 27 && b === 64) (out.init++, i++);
    else if (a === 29 && b === 86) (out.cuts++, (i += 2));
    else if (a === 27 && b === 112) (out.pulses.push([...buffer.subarray(i + 2, i + 5)]), (i += 4));
    else out.text += String.fromCharCode(a);
  }
  return out;
}
const printer = {
  jobs: [],
  server: null,
  async on() {
    this.server = createServer((socket) => {
      const parts = [];
      socket.on('data', (b) => parts.push(b));
      socket.on('error', () => {});
      socket.on('close', () => parts.length && this.jobs.push(decode(Buffer.concat(parts))));
    });
    await new Promise((done, fail) => this.server.once('error', fail).listen(PORT, '127.0.0.1', done));
  },
  off() {
    return new Promise((done) => this.server.close(done));
  },
  async next(what, ms) {
    await until(() => this.jobs.length, what, ms);
    return this.jobs.shift();
  },
};

// Balança: responde ao ENQ no formato Toledo (STX + 6 dígitos + ETX) ou transmite sem parar.
const scale = { path: '', set() {}, stop() {} };
async function startScale() {
  if (windows) {
    const { SerialPort } = await import('serialport');
    const port = new SerialPort({ path: pair[1], baudRate: 9600, autoOpen: false });
    await new Promise((done, fail) => port.open((e) => (e ? fail(e) : done())));
    let reply = '';
    port.on('data', (b) => {
      if (b.includes(5) && reply) port.write(Buffer.from('\x02' + reply + '\x03', 'latin1'));
    });
    port.on('error', () => {});
    scale.path = pair[0];
    scale.set = (v) => (reply = v);
    scale.stop = () => new Promise((done) => port.close(done));
    return;
  }
  const code = `
import os,pty,select,sys,tty
m,s=pty.openpty(); tty.setraw(s); link='/dev/ttyUSB90'
if os.path.islink(link): os.unlink(link)
os.symlink(os.ttyname(s),link); print('pronta',flush=True); r=''
while True:
  for f in select.select([m,0],[],[])[0]:
    if f==0:
      l=sys.stdin.readline()
      if not l: os.unlink(link); sys.exit()
      r=l.strip()
    elif b'\\x05' in os.read(m,64) and r: os.write(m,b'\\x02'+r.encode()+b'\\x03')
`;
  const child = spawn('python3', ['-c', code], { stdio: ['pipe', 'pipe', 'inherit'] });
  await new Promise((done, fail) => (child.stdout.once('data', done), child.once('exit', fail)));
  scale.path = '/dev/ttyUSB90';
  scale.set = (v) => child.stdin.write(v + '\n');
  scale.stop = () => new Promise((done) => (child.once('exit', done), child.stdin.end()));
  // Só a lista de portas do sistema é simulada; abrir, ler e escrever usam o driver serial real.
  mkdirSync(join(dir, 'bin'));
  writeFileSync(
    join(dir, 'bin', 'udevadm'),
    '#!/bin/sh\nprintf "P: /devices/qa\\nN: ttyUSB90\\nE: DEVNAME=/dev/ttyUSB90\\n\\n"\n',
  );
  chmodSync(join(dir, 'bin', 'udevadm'), 0o755);
  process.env.PATH = join(dir, 'bin') + ':' + process.env.PATH;
}

let app;
try {
  await printer.on();
  if (scaleOn) await startScale();
  app = await electron.launch({
    args: ['.', '--no-update-check'],
    env: { ...process.env, POSPDV_NODE: process.execPath, POSPDV_DATA_DIR: join(dir, 'dados') },
    timeout: 60000,
  });
  // A primeira janela é a tela de espera; a principal abre depois.
  let page;
  for (let i = 0; i < 300 && !page; i++) {
    page = app.windows().find((w) => /^http:/.test(w.url()));
    if (!page) await new Promise((resolve) => setTimeout(resolve, 100));
  }
  assert.ok(page, 'A tela principal não abriu');
  page.setDefaultTimeout(30000);
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.waitForURL(/login\.html/);
  await page.fill('input[name=name]', 'Admin QA');
  await page.fill('input[name=username]', 'admin');
  await page.fill('input[name=password]', 'qa-password-1234');
  await page.click('button.btn.primary');
  await page.waitForURL((url) => !url.pathname.endsWith('/login.html'));
  await page.locator('.ob-welcome').getByRole('button', { name: 'Agora não' }).click();
  const base = new URL(page.url()).origin;
  const read = () => page.evaluate(async () => (await fetch('/api/state')).json());
  const command = async (action, data) => {
    const r = await page.evaluate(
      async (body) => {
        const r = await fetch('/api/command', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        });
        return { status: r.status, body: await r.json() };
      },
      { action, data },
    );
    assert.equal(r.status, 200, JSON.stringify(r.body));
    return r.body.result;
  };
  await command('product.save', { code: '10', name: 'Pão de açúcar QA', price: 500, station: 'Nenhum' });
  await command('product.save', {
    code: '20',
    name: 'Self-service QA',
    price: 6990,
    station: 'Nenhum',
    saleUnit: 'kg',
  });
  await command('cash.open', { opening: 10000 });

  // Impressora pela tela de Equipamentos.
  if (queue) {
    const found = await until(async () => (await read()).printers[0], 'impressora detectada sozinha', 30000);
    assert.equal(found.queue, queue);
    assert.equal(found.auto, true);
    ok('Windows: impressora instalada foi encontrada e configurada sozinha');
  }
  const equipment = async (tab) => {
    await page.goto(base + '/index.html');
    await page.goto(base + '/equipamentos.html#aba=' + encodeURIComponent(tab));
  };
  await equipment('Impressoras');
  const form = page.locator('#printer-form');
  if (queue) {
    await page.locator('#profiles').getByRole('button', { name: 'Editar' }).click();
  } else {
    await form.locator('[name=name]').fill('Caixa Virtual');
    await form.locator('[name=transport]').selectOption('tcp');
    await form.locator('[name=host]').fill('127.0.0.1');
    await form.locator('[name=port]').fill(String(PORT));
  }
  await form.locator('[name=drawer]').check();
  await form.locator('button.primary').click();
  await until(async () => (await read()).printers.some((p) => p.drawer && p.auto), 'impressora salva');
  await page.locator('#profiles').getByRole('button', { name: 'Teste', exact: true }).click();
  assert.match((await printer.next('página de teste')).text, /TESTE DE IMPRESSAO/);
  ok('Página de teste impressa');

  const barcode = page.locator('#barcode');
  const cashier = async () => {
    await page.goto(base + '/index.html');
    await page.waitForFunction(() => !document.querySelector('#barcode').disabled);
  };
  const add = async (code, name) => {
    await barcode.fill(code);
    await barcode.press('Enter');
    if (name) await page.locator('#itens').getByText(name).first().waitFor();
  };
  const pay = async (method) => {
    await page.locator('button[data-k="F10"]').click();
    const checkout = page.locator('dialog.advanced-checkout');
    await checkout.getByLabel('Forma de pagamento').selectOption(method);
    const paid = page.waitForResponse(
      (r) => r.url().endsWith('/api/command') && r.request().postDataJSON().action === 'order.pay',
    );
    await checkout.getByRole('button', { name: 'Conferir e receber' }).click();
    await page.locator('dialog.app-confirm [value=ok]').click();
    assert.equal((await paid).status(), 200);
  };
  const toast = (text) => page.getByText(text).last().waitFor({ timeout: 90000 });

  await cashier();
  await add('10', 'Pão de açúcar QA');
  await pay('cash');
  let job = await printer.next('cupom da venda em dinheiro');
  assert.match(job.text, /NAO FISCAL/);
  assert.match(job.text, /Pao de acucar QA/);
  assert.match(job.text, /5,00/);
  assert.ok(job.text.split('\n').every((l) => l.length <= 42));
  assert.equal(job.cuts, 1);
  assert.deepEqual(job.pulses, [[0, 25, 250]]);
  await toast(/Cupom enviado/);
  ok('Venda em dinheiro: cupom não fiscal sai sozinho, corta o papel e abre a gaveta uma vez');

  await page.getByRole('button', { name: 'Imprimir 2ª via' }).last().click();
  job = await printer.next('2ª via');
  assert.match(job.text, /2a VIA/i);
  assert.deepEqual(job.pulses, []);
  ok('2ª via pelo caixa, sem passar pelo histórico e sem abrir a gaveta');

  await cashier();
  await add('10', 'Pão de açúcar QA');
  await pay('debit');
  job = await printer.next('cupom da venda no cartão');
  assert.match(job.text, /NAO FISCAL/);
  assert.deepEqual(job.pulses, []);
  ok('Venda no cartão: cupom sai e a gaveta fica fechada');

  await page.locator('#open-drawer').click();
  job = await printer.next('abertura manual da gaveta');
  assert.deepEqual([job.text.trim(), job.pulses], ['', [[0, 25, 250]]]);
  await toast(/Gaveta acionada/);
  ok('Botão abre a gaveta sem imprimir');

  await command('cash.move', { kind: 'withdrawal', amount: 1000, reason: 'Cofre' });
  assert.deepEqual((await printer.next('gaveta na sangria')).pulses, [[0, 25, 250]]);
  ok('Sangria abre a gaveta');

  // Impressora desligada. No Windows, o próprio spooler guarda o cupom e entrega quando ela volta.
  await printer.off();
  await cashier();
  await add('10', 'Pão de açúcar QA');
  await pay('cash');
  if (!queue) {
    await toast(/O cupom não saiu/);
    ok('Impressora desligada: venda conclui e o caixa é avisado');
  }
  await printer.on();
  job = await printer.next('cupom depois de religar', 180000);
  assert.match(job.text, /NAO FISCAL/);
  await sleep(8000);
  assert.equal(printer.jobs.length, 0, 'cupom duplicado');
  ok('Impressora religada: o cupom pendente sai sozinho, uma única vez');

  if (scaleOn) {
    scale.set('000425');
    await equipment('Balança e gaveta');
    const listed = await page.evaluate(async () => (await fetch('/api/hardware/ports')).json());
    if (listed.ports.some((p) => p.path === scale.path)) {
      await page.locator('#detect-scale').click();
      const confirm = page.locator('dialog.app-confirm');
      await confirm.waitFor({ timeout: 90000 });
      assert.match(await confirm.textContent(), /0,425 kg/);
      await confirm.locator('[value=ok]').click();
      await until(async () => (await read()).settings.scalePort === scale.path, 'balança salva');
      ok('Balança encontrada pelo botão, com o peso do visor');
    } else {
      // Porta virtual que o sistema não lista como adaptador: configuração manual.
      const f = page.locator('#scale-form');
      await f.locator('[name=path]').fill(scale.path);
      await f.locator('[name=baud]').selectOption('9600');
      await f.locator('[name=protocol]').selectOption('toledo');
      await f.locator('button.primary').click();
      await until(async () => (await read()).settings.scalePort === scale.path, 'balança salva');
      await page.locator('#read').evaluate(
        (b) =>
          new Promise((ok) => {
            const check = () => (b.disabled ? setTimeout(check, 100) : ok());
            check();
          }),
      );
      await page.getByRole('tab', { name: 'Uso diário' }).click();
      await page.locator('#read').click();
      await until(async () => (await page.locator('#weight').inputValue()) === '0.425', 'leitura de teste');
      ok('Balança configurada à mão e lida em Equipamentos');
    }

    // A configuração sobrevive: o caixa lê sozinho e ignora peso oscilando.
    await cashier();
    scale.set('IIIIII');
    await add('20');
    const weight = page.locator('dialog input[name=weight]');
    await weight.waitFor();
    await sleep(2500);
    assert.equal(await weight.inputValue(), '');
    scale.set('000750');
    await until(async () => (await weight.inputValue()) === '0,75', 'peso estável no caixa', 30000);
    await page.getByRole('button', { name: 'Adicionar', exact: true }).click();
    await page.locator('#itens').getByText('Self-service QA').first().waitFor();
    await pay('cash');
    job = await printer.next('cupom do produto pesado');
    assert.match(job.text, /0,75/);
    assert.match(job.text, /52,43/);
    ok('Produto por quilo: espera estabilizar, lê 0,750 kg e cobra R$ 52,43 no cupom');

    await scale.stop();
    await cashier();
    await add('20');
    await page
      .locator('dialog .scale-status:not(.reading):not(.ok)')
      .filter({ hasText: /igite o peso/ })
      .waitFor({ timeout: 60000 });
    await weight.fill('0,3');
    await page.getByRole('button', { name: 'Adicionar', exact: true }).click();
    await page.locator('#itens').getByText('Self-service QA').first().waitFor();
    await pay('cash');
    assert.match((await printer.next('cupom com peso digitado')).text, /20,97/);
    ok('Balança desconectada: avisa e aceita o peso digitado');
  } else console.log('--  Balança não simulada neste ambiente');

  const state = await read();
  assert.deepEqual(
    state.printJobs.filter((j) => j.status !== 'sent').map((j) => [j.status, j.error]),
    [],
  );
  assert.deepEqual(errors, []);
  ok('Fila de impressão vazia e nenhuma falha de tela');
  console.log(results.length + ' verificações aprovadas em ' + process.platform);
} finally {
  await app?.close().catch(() => {});
  await Promise.race([scale.stop?.(), sleep(3000)]).catch(() => {});
  printer.server?.close();
  rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
}
process.exit(0);
