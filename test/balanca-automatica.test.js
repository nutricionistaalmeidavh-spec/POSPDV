import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter, once } from 'node:events';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { comandaCode, readComandaCode } from '../src/comanda-code.js';
import { createWeigher } from '../src/balanca-model.js';
import { createStation, ticketBytes, ticketParts } from '../server/station.js';
import { createScaleManager } from '../server/peripherals/scale-manager.js';
import { createStore } from '../server/store.js';

const root = mkdtempSync(join(tmpdir(), 'pospdv-balanca-'));
test.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
const ok = (grams) => ({ status: 'ok', grams });
const empty = { status: 'empty', grams: 0 };

test('código do cupom: 14 números, confere a leitura e não se confunde com produto ou etiqueta', () => {
  assert.equal(readComandaCode(comandaCode(159)), 159);
  assert.match(comandaCode(159), /^\d{14}$/);
  assert.equal(readComandaCode(' ' + comandaCode(9999999999) + ' '), 9999999999);
  const code = comandaCode(159);
  for (let i = 2; i < 14; i++) {
    const wrong = code.slice(0, i) + ((Number(code[i]) + 1) % 10) + code.slice(i + 1);
    assert.equal(readComandaCode(wrong), null, wrong);
  }
  for (const other of ['7894900011517', '2000792068095', '159', '', null])
    assert.equal(readComandaCode(other), null);
});

test('um prato gera uma comanda só, mesmo parado na balança ou recarregando a tela', () => {
  const w = createWeigher({ min: 50 });
  let at = 0;
  const feed = (s, times = 1) => {
    const out = [];
    for (let i = 0; i < times; i++) out.push(w.push(s, (at += 250)).state);
    return out;
  };
  // Tela aberta com prato em cima: não lança o que pode já ter sido cobrado.
  assert.ok(feed(ok(700), 20).every((s) => s === 'retire'));
  assert.deepEqual(feed(empty), ['vazia']);
  // Mão apoiando e peso subindo: espera parar.
  assert.deepEqual([...feed(ok(300)), ...feed(ok(500)), ...feed(ok(802))], ['pesando', 'pesando', 'pesando']);
  const states = feed(ok(802), 40);
  assert.equal(states.filter((s) => s === 'pronto').length, 1);
  assert.equal(states.at(-1), 'retire');
  assert.equal(feed({ status: 'unstable', grams: 0 })[0], 'retire');
  assert.equal(feed({ status: 'silent', grams: 0 })[0], 'retire');
  assert.equal(w.push({ status: 'silent', grams: 0 }, at).manual, true);
  assert.equal(w.push(ok(802), at).manual, false);
  assert.ok(!feed(ok(650), 20).includes('pronto'), 'trocar sem esvaziar não lança');
  assert.deepEqual(feed({ status: 'negative', grams: 0 }), ['vazia']);
  assert.ok(feed(ok(650), 10).includes('pronto'));
  // Guardanapo ou talher esquecido abaixo do mínimo não vira comanda.
  assert.ok(feed(ok(30), 10).every((s) => s === 'vazia'));
  // Balança que não informa o zero: liberação manual.
  feed(ok(400), 10);
  w.release();
  assert.ok(feed(ok(500), 10).includes('pronto'));
});

test('balança que não avisa quando está vazia: o botão aparece e nunca com o prato em cima', () => {
  for (const status of ['silent', 'unknown', 'unstable']) {
    const w = createWeigher({ min: 50 });
    let at = 0;
    const until = (sample, check) => {
      for (let i = 0; i < 40; i++) {
        const step = w.push(sample, (at += 250));
        if (check(step)) return step;
      }
      assert.fail('não chegou ao estado esperado com ' + status);
    };
    const none = { status, grams: 0 };
    until(none, (s) => s.manual); // ao abrir a tela
    w.release();
    for (let plate = 0; plate < 2; plate++) {
      assert.equal(until(ok(700), (s) => s.state === 'pronto').grams, 700);
      for (let i = 0; i < 20; i++) assert.equal(w.push(ok(700), (at += 250)).manual, false);
      assert.equal(until(none, (s) => s.manual).state, 'retire');
      w.release();
      assert.equal(!!w.push(none, (at += 250)).manual, false, 'depois de liberar o botão some');
    }
  }
});

test('pesagem abre a comanda com o peso; repetir a mesma chave não cobra de novo; cupons se juntam', () => {
  const s = createStore(join(root, 'regras.sqlite'));
  s.command('product.save', {
    code: '1',
    name: 'Self-service',
    price: 8490,
    saleUnit: 'kg',
    station: 'Nenhum',
  });
  s.command('product.save', { code: '2', name: 'Refri', price: 600, stockQty: 9, station: 'Nenhum' });
  s.command('cash.open', { opening: 0 });
  const key = randomUUID();
  const a = s.command('scale.order', { key, code: '1', qty: 0.802 });
  assert.equal(a.total, 6809);
  assert.equal(s.command('scale.order', { key, code: '1', qty: 0.802 }).id, a.id);
  assert.equal(s.read().orders.length, 1);
  assert.throws(() => s.command('scale.order', { key: randomUUID(), code: '2', qty: 1 }), /por quilo/);
  assert.throws(() => s.command('scale.order', { key: 'x', code: '1', qty: 1 }), /inválida/);
  const b = s.command('scale.order', { key: randomUUID(), code: '1', qty: 0.5 });
  const joined = s.command('order.join', { from: b.id, to: a.id });
  assert.equal(joined.total, 6809 + 4245);
  assert.equal(s.read().orders.find((o) => o.id === b.id).status, 'merged');
  assert.throws(() => s.command('order.join', { from: b.id, to: a.id }));
  assert.throws(() => s.command('order.join', { from: a.id, to: a.id }));
  // Só cupom de balança entra em outra conta por este caminho.
  const normal = s.command('order.open', {});
  assert.throws(() => s.command('order.join', { from: normal.id, to: a.id }), /União inválida/);
  const paid = s.command('order.pay', { id: a.id, payments: [{ method: 'cash', amount: joined.total }] });
  assert.equal(paid.status, 'paid');
  s.close?.();
});

test('leitura contínua mostra balança vazia e negativa, com o quadro da Systel', async () => {
  let answer = '0.000';
  class Serial extends EventEmitter {
    isOpen = false;
    open(cb) {
      this.isOpen = true;
      cb();
    }
    close(cb) {
      this.isOpen = false;
      cb?.();
    }
    write(data, cb) {
      cb?.();
      if (data[0] === 5 && answer) this.emit('data', Buffer.from('\x02' + answer + '\x03\n', 'latin1'));
    }
  }
  const m = createScaleManager({ loadSerial: async () => Serial });
  const c = {
    path: 'COM3',
    baud: 9600,
    protocol: 'systel',
    divisor: 1000,
    dataBits: 8,
    stopBits: 1,
    parity: 'none',
  };
  assert.deepEqual(await m.sample(c), { status: 'empty', grams: 0 });
  answer = '-0.714';
  assert.equal((await m.sample(c)).status, 'negative');
  answer = '-----';
  assert.equal((await m.sample(c)).status, 'unstable');
  answer = '0.802';
  assert.deepEqual(await m.sample(c), { status: 'ok', grams: 802 });
  answer = '';
  assert.deepEqual(await m.sample(c), { status: 'silent', grams: 0 });
  await m.disconnect();
});

const order = {
  number: 159,
  createdAt: Date.UTC(2026, 11, 30, 20, 8),
  total: 6809,
  items: [{ name: 'Refeição', qty: 0.802, price: 8490, total: 6809, saleUnit: 'kg' }],
};
test('cupom: peso, preço do quilo, total, itens para anotar e código de barras legível', () => {
  for (const [paper, cols] of [
    ['80mm', 42],
    ['58mm', 32],
  ]) {
    const parts = ticketParts(order, {
      paper,
      business: { name: 'Restaurante Tahiti' },
      lines: ['Refri lata', 'Água mineral com um nome grande demais para caber na linha'],
    });
    for (const p of parts.filter((x) => x.text))
      for (const line of p.text.split('\n')) assert.ok(line.length <= (p.big ? cols / 2 : cols), line);
    const text = parts.map((p) => p.text || '').join('\n');
    assert.match(text, /COMANDA 159/);
    assert.match(text, /0,802 kg x 84,90 +R\$ 68,09/);
    assert.match(text, /Refri lata\.+ ________/);
  }
  const bytes = ticketBytes(ticketParts(order));
  const at = bytes.indexOf(Buffer.from([29, 107, 73]));
  assert.equal(bytes[at + 3], 9);
  assert.deepEqual([...bytes.subarray(at + 4, at + 6)], [123, 67]);
  assert.equal(
    readComandaCode([...bytes.subarray(at + 6, at + 13)].map((n) => String(n).padStart(2, '0')).join('')),
    159,
  );
  assert.deepEqual([...bytes.subarray(-3)], [29, 86, 0]);
});

test('estação imprime na impressora deste computador e explica quando o cupom não sai', async () => {
  const got = [];
  const printer = createServer((s) => s.on('data', (d) => got.push(d))).listen(0, '127.0.0.1');
  await once(printer, 'listening');
  const station = createStation({
    dir: root,
    scale: {},
    scaleConfig: () => null,
    ticket: async () => ({ order, business: { name: 'Tahiti' } }),
  });
  const call = async (method, path, data, admin = true) => {
    let out;
    await station({ method }, path, {
      admin,
      read: async () => data,
      reply: (status, body) => (out = { status, body }),
    });
    return out;
  };
  assert.equal((await call('POST', '/api/station', { code: '1' }, false)).status, 403);
  assert.match((await call('POST', '/api/station/print', { id: 'x' })).body.error, /Escolha a impressora/);
  const profile = { transport: 'tcp', host: '127.0.0.1', port: printer.address().port, paper: '80mm' };
  const config = { code: '1', min: 50, lines: ['Refri', ' '], printer: profile };
  assert.equal((await call('POST', '/api/station', { ...config, min: 1 })).status, 422);
  assert.equal(
    (await call('POST', '/api/station', { ...config, printer: { ...profile, paper: 'a4-half' } })).status,
    422,
  );
  assert.deepEqual((await call('POST', '/api/station', config)).body.lines, ['Refri']);
  assert.equal((await call('POST', '/api/station/print', { id: 'x' }, false)).status, 200);
  await new Promise((r) => setTimeout(r, 50));
  assert.match(Buffer.concat(got).toString('latin1'), /COMANDA 159/);
  await new Promise((r) => printer.close(r));
  assert.match((await call('POST', '/api/station/print', { id: 'x' })).body.error, /O cupom não saiu/);
  assert.match((await call('POST', '/api/station/live', {})).body.error, /Configure a balança/);
});
