import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { captureScale, detectScale, takeFrame } from '../server/peripherals/scale.js';
import { createScaleManager } from '../server/peripherals/scale-manager.js';

// Porta de mentira: responde ao pedido de peso como a balança e registra o que o sistema enviou.
function fakeSerial(answer) {
  const sent = [];
  class Serial extends EventEmitter {
    constructor(options) {
      super();
      this.options = options;
      this.isOpen = false;
    }
    open(cb) {
      this.isOpen = true;
      cb();
    }
    close(cb) {
      this.isOpen = false;
      cb?.();
    }
    write(data, cb) {
      sent.push(...data);
      cb?.();
      if (data[0] === 5)
        for (const part of answer(this.options)) this.emit('data', Buffer.from(part, 'latin1'));
    }
  }
  return { Serial, sent };
}
const config = {
  path: 'COM3',
  baud: 9600,
  protocol: 'systel',
  divisor: 1000,
  dataBits: 8,
  stopBits: 1,
  parity: 'none',
};
// O byte depois do ETX é a conferência da Systel e pode ter qualquer valor, até o de um caractere de controle.
const checks = ['\x00', '\x02', '\x03', '\x05', '\n', '\r', '-', '7', 'Z', '\xff'];

test('Systel: lê o peso com o byte de conferência depois do quadro e confirma o recebimento', async () => {
  for (const crc of checks)
    for (const weight of ['0.714', '00.714', '00714', ' 0,714']) {
      const { Serial, sent } = fakeSerial(() => ['\x02' + weight + '\x03' + crc]);
      const manager = createScaleManager({ loadSerial: async () => Serial });
      const read = await manager.capture(config);
      assert.equal(read.weight, 0.714, JSON.stringify([crc, weight]));
      assert.ok(sent.includes(6), 'faltou o ACK');
      await manager.disconnect();
    }
});
test('Systel: quadro partido em pedaços e espera pedida pela balança', async () => {
  let n = 0;
  const { Serial } = fakeSerial(() => (n++ ? ['\x021.2', '50', '\x03', '\n'] : ['\x11']));
  const manager = createScaleManager({ loadSerial: async () => Serial });
  assert.equal((await manager.capture(config)).grams, 1250);
  await manager.disconnect();
});
test('Systel: peso negativo por tara não entra na venda', async () => {
  const { Serial } = fakeSerial(() => ['\x02-0.714\x03A']);
  await assert.rejects(captureScale({ ...config, timeout: 1000 }, Serial), /Nenhuma leitura estável/);
});
test('Encontrar balança acha a Systel e o modo Toledo tolera o byte de conferência', async () => {
  const { Serial, sent } = fakeSerial((o) => (o.baudRate === 9600 ? ['\x020.714\x03K'] : []));
  const capture = (c) => captureScale(c, Serial);
  const found = await detectScale({ ports: [{ path: 'COM3' }], capture });
  assert.equal(found.grams, 714);
  assert.equal(found.config.protocol, 'toledo');
  assert.equal(sent.includes(6), false, 'ACK é só da Systel');
  // Balança que só volta a responder depois do ACK: apenas o modo Systel serve.
  let waiting = false;
  class Strict extends Serial {
    write(data, cb) {
      if (data[0] === 6) waiting = false;
      if (data[0] === 5 && waiting) return cb?.();
      if (data[0] === 5) waiting = this.options.baudRate === 9600;
      super.write(data, cb);
    }
    open(cb) {
      waiting = false;
      super.open(cb);
    }
  }
  const strict = await detectScale({ ports: [{ path: 'COM3' }], capture: (c) => captureScale(c, Strict) });
  assert.deepEqual([strict.grams, strict.config.protocol], [714, 'systel']);
});
test('quadros das outras balanças continuam separados como antes', () => {
  assert.deepEqual(takeFrame('\x0201234\x03\x0201235\x03', 'toledo'), {
    frame: '\x0201234\x03',
    rest: '\x0201235\x03',
  });
  assert.deepEqual(takeFrame('ST,GS, 1.250kg\r\n', 'stream'), { frame: 'ST,GS, 1.250kg\r', rest: '\n' });
  assert.equal(takeFrame('1.25', 'stream'), null);
  assert.equal(takeFrame('\x020.7', 'systel'), null);
});
