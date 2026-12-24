import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:net';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { initial, execute } from '../server/domain.js';
import { createStore } from '../server/store.js';
import { queueWorker, sendJob } from '../server/peripherals/queue.js';
import { detectScale } from '../server/peripherals/scale.js';
import { escpos, receipt } from '../server/hardware.js';

const at = Date.parse('2026-12-10T15:00:00Z');
const run = (s, a, d) => execute(s, a, d, at);
const PRINTER = {
  name: 'Caixa',
  transport: 'tcp',
  host: '127.0.0.1',
  port: 9100,
  paper: '80mm',
  purpose: 'receipt',
};
function shop(printer = {}) {
  const s = initial();
  run(s, 'cash.open', { opening: 10000 });
  run(s, 'product.save', { code: 'A', name: 'Café', price: 500, station: 'Nenhum' });
  const p = run(s, 'printer.save', { ...PRINTER, ...printer });
  return { s, p };
}
function order(s, qty = 1) {
  const o = run(s, 'order.open', {});
  run(s, 'order.add', { id: o.id, code: 'A', qty });
  return o;
}
const pay = (s, o, method = 'cash') =>
  run(s, 'order.pay', { id: o.id, payments: [{ method, amount: o.total }] });

test('impressora nova imprime ao concluir a venda, sem precisar marcar nada', () => {
  const { s, p } = shop();
  assert.equal(p.auto, true);
  pay(s, order(s));
  assert.equal(s.printJobs.length, 1);
  assert.equal(run(s, 'printer.save', { ...p, auto: false }).auto, false);
});

test('imprimir a conta da comanda aberta não impede o cupom da venda', () => {
  const { s, p } = shop();
  const o = order(s);
  const bill = run(s, 'print.manual', { orderId: o.id, printerId: p.id });
  assert.equal(run(s, 'print.manual', { orderId: o.id, printerId: p.id }).id, bill.id);
  run(s, 'order.add', { id: o.id, code: 'A', qty: 1 });
  assert.notEqual(run(s, 'print.manual', { orderId: o.id, printerId: p.id }).id, bill.id);
  pay(s, o);
  const final = s.printJobs.at(-1);
  assert.equal(final.key, 'receipt:' + o.id + ':' + p.id);
  assert.match(final.text, /PAGO/);
});

test('gaveta abre no dinheiro mesmo sem cupom automático, uma única vez, e na sangria', () => {
  const { s, p } = shop({ drawer: true, auto: false });
  assert.equal(s.settings.drawerAuto, true);
  pay(s, order(s), 'pix');
  assert.equal(s.printJobs.length, 0);
  pay(s, order(s));
  assert.equal(s.printJobs.length, 1);
  assert.equal(s.printJobs[0].drawerOnly, true);
  run(s, 'cash.move', { kind: 'withdrawal', amount: 100, reason: 'Cofre' });
  assert.equal(s.printJobs.at(-1).text, 'Sangria');
  run(s, 'printer.save', { ...p, auto: true });
  const before = s.printJobs.length;
  pay(s, order(s));
  assert.equal(s.printJobs.length, before + 1);
  assert.ok(s.printJobs.at(-1).drawer);
});

test('IP salvo em Configurações passa a valer como impressora do caixa', () => {
  const s = initial();
  const save = (printerIp) =>
    run(s, 'settings.save', { printerIp, printerPort: 9100, scalePort: '', scaleBaud: 9600 });
  save('192.168.0.50');
  assert.equal(s.printers.length, 1);
  assert.equal(s.printers[0].auto, true);
  save('192.168.0.60');
  assert.deepEqual(
    s.printers.map((p) => p.host),
    ['192.168.0.60'],
  );
});

test('impressora desligada: a venda segue e o cupom sai sozinho quando ela volta', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'pospdv-print-'));
  const store = createStore(join(dir, 'pos.sqlite'));
  const probe = createServer().listen(0, '127.0.0.1');
  await new Promise((ok) => probe.once('listening', ok));
  const { port } = probe.address();
  await new Promise((ok) => probe.close(ok));
  const received = [];
  const printer = createServer((c) => c.on('data', (b) => received.push(b)));
  const worker = queueWorker(store, () => {}, { send: sendJob, retryMs: [150, 150, 150] });
  t.after(() => {
    worker.stop();
    printer.close();
    store.close();
    rmSync(dir, { recursive: true, force: true });
  });
  store.command('cash.open', { opening: 0 });
  store.command('product.save', { code: 'A', name: 'Café', price: 500, station: 'Nenhum' });
  store.command('printer.save', { ...PRINTER, port });
  const o = store.command('order.open', {});
  store.command('order.add', { id: o.id, code: 'A', qty: 1 });
  store.command('order.pay', { id: o.id, payments: [{ method: 'cash', amount: 500 }] });
  await worker.kick();
  const job = () => store.read().printJobs[0];
  assert.equal(job().status, 'failed');
  assert.match(job().error, /não respondeu/);
  await new Promise((ok) => printer.listen(port, '127.0.0.1', ok));
  for (let i = 0; i < 40 && job().status !== 'sent'; i++) await wait(50);
  assert.equal(job().status, 'sent');
  assert.match(Buffer.concat(received).toString('latin1'), /NAO FISCAL/);
  assert.equal(store.read().printJobs.length, 1);
});

test('cupom respeita a largura do papel e fala português', () => {
  const o = {
    number: 12,
    status: 'paid',
    paidAt: at,
    customer: 'Maria',
    items: [
      {
        name: 'Hambúrguer artesanal da casa com cheddar e bacon',
        qty: 2,
        price: 3690,
        total: 7380,
        options: ['Sem cebola'],
      },
      { name: 'Self-service', qty: 0.425, saleUnit: 'kg', price: 6990, total: 2971 },
    ],
    subtotal: 10351,
    discount: 0,
    total: 10351,
    payments: [{ method: 'cash', amount: 10351 }],
  };
  for (const cols of [32, 42]) {
    const text = receipt(o, {
      cols,
      business: { name: 'Lanchonete do Zé', phone: '16 99999-0000' },
      copy: true,
    });
    assert.ok(
      text.split('\n').every((l) => l.length <= cols),
      text,
    );
    assert.match(text, /Lanchonete do Zé/);
    assert.match(text, /2ª VIA/);
    assert.match(text, /Dinheiro +R\$ 103,51/);
    assert.match(text, /0,425 kg x 69,90/);
    assert.doesNotMatch(text, /CASH|Desconto/);
  }
});

test('detecção de balança pula portas de impressora e devolve o peso para conferência', async () => {
  const tried = [];
  const found = await detectScale({
    ports: [{ path: 'COM1' }, { path: 'COM2' }, { path: 'COM3' }],
    skip: ['COM1'],
    capture: async (c) => {
      tried.push(c.path + c.protocol + c.baud);
      if (c.path === 'COM2') throw Error('Access denied');
      if (c.protocol === 'toledo' && c.baud === 4800) return { grams: 1250 };
      throw Error('Nenhuma leitura estável recebida');
    },
  });
  assert.equal(found.grams, 1250);
  assert.equal(found.config.path, 'COM3');
  assert.deepEqual(tried, ['COM2toledo9600', 'COM3toledo9600', 'COM3toledo4800']);
  assert.equal((await detectScale({ ports: [], capture: async () => {} })).found, false);
});

test('a térmica recebe texto legível: 2ª via, nº, aspas e traços não viram interrogação', () => {
  const sent = escpos('2ª VIA – nº 10 “Pão” d’água • ½').toString('latin1');
  assert.ok(sent.includes('2a VIA - no 10 "Pao" d\'agua * 1/2'), sent);
});
