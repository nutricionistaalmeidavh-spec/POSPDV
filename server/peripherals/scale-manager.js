import { ACK, parseScaleFrame, stableCapture, protocols, takeFrame } from './scale.js';
import { validateSerialDevicePath } from './nexus-retail.js';
export function createScaleManager({
  loadSerial = async () => (await import('serialport')).SerialPort,
} = {}) {
  let port = null,
    config = null,
    opening = null,
    pending = null,
    buffer = '',
    last = null,
    error = '',
    feed = stableCapture(),
    sequence = 0;
  const describe = () => ({
    connected: !!port?.isOpen,
    path: config?.path || '',
    protocol: config?.protocol || '',
    last,
    error,
  });
  function rejectPending(err) {
    if (pending) {
      const p = pending;
      pending = null;
      clearInterval(p.poll);
      clearTimeout(p.timer);
      p.reject(err);
    }
  }
  function request() {
    if (!port?.isOpen) return;
    if (config.protocol !== 'stream')
      port.write(Buffer.from([5]), (e) => {
        if (e) {
          error = e.message;
          rejectPending(e);
        }
      });
  }
  function read(chunk) {
    buffer += Buffer.from(chunk).toString('latin1');
    if (buffer.length > 4096) {
      buffer = '';
      error = 'Quadro excedeu limite';
      feed(null);
      return;
    }
    let next;
    while ((next = takeFrame(buffer, config.protocol))) {
      const { frame } = next;
      buffer = next.rest;
      if (!frame.trim()) continue;
      if (config.protocol === 'systel') port?.write(Buffer.from([ACK]), () => {});
      let v;
      try {
        v = parseScaleFrame(frame, config.protocol, config.divisor);
        error = '';
      } catch (e) {
        v = { raw: frame, status: 'unknown', stable: false, grams: 0 };
        error = e.message;
      }
      sequence++;
      last = { ...v, sequence, at: Date.now() };
      const ready = feed(v);
      if (ready && pending && sequence >= pending.start + 2) {
        const p = pending;
        pending = null;
        clearInterval(p.poll);
        clearTimeout(p.timer);
        p.resolve({ ...ready, weight: ready.grams / 1000 });
      }
    }
  }
  function validate(c) {
    if (
      !validateSerialDevicePath(c.path) ||
      ![1200, 2400, 4800, 9600, 19200, 38400, 57600, 115200].includes(c.baud) ||
      !protocols.includes(c.protocol) ||
      ![1, 10, 100, 1000].includes(c.divisor) ||
      ![7, 8].includes(c.dataBits) ||
      ![1, 2].includes(c.stopBits) ||
      !['none', 'even', 'odd'].includes(c.parity)
    )
      throw Error('Configuração de balança inválida');
  }
  async function disconnect() {
    if (opening) await opening.catch(() => {});
    rejectPending(Error('Balança desconectada'));
    const old = port;
    port = null;
    config = null;
    last = null;
    buffer = '';
    feed = stableCapture();
    if (old?.isOpen) await new Promise((resolve, reject) => old.close((e) => (e ? reject(e) : resolve())));
    return describe();
  }
  async function connect(c) {
    validate(c);
    if (opening) await opening;
    if (port?.isOpen && JSON.stringify(config) === JSON.stringify(c)) return describe();
    if (port) await disconnect();
    opening = (async () => {
      const Serial = await loadSerial();
      const candidate = new Serial({
        path: c.path,
        baudRate: c.baud,
        dataBits: c.dataBits,
        stopBits: c.stopBits,
        parity: c.parity,
        autoOpen: false,
      });
      port = candidate;
      config = { ...c };
      candidate.on('data', (v) => {
        if (port === candidate) read(v);
      });
      candidate.on('error', (e) => {
        if (port === candidate) {
          error = e.message;
          rejectPending(e);
        }
      });
      candidate.on('close', () => {
        if (port === candidate) {
          port = null;
          rejectPending(Error('Porta desconectada'));
        }
      });
      await new Promise((resolve, reject) => candidate.open((e) => (e ? reject(e) : resolve())));
      error = '';
      return describe();
    })();
    try {
      return await opening;
    } catch (e) {
      port = null;
      error = e.message;
      throw e;
    } finally {
      opening = null;
    }
  }
  async function capture(c) {
    await connect(c);
    if (pending) throw Error('Balança em uso');
    feed = stableCapture();
    return new Promise((resolve, reject) => {
      pending = { resolve, reject, start: sequence };
      pending.timer = setTimeout(() => {
        error = 'Nenhuma leitura estável recebida';
        rejectPending(Error(error));
      }, 5000);
      if (config.protocol !== 'stream') {
        request();
        if (pending) pending.poll = setInterval(request, 350);
      }
    });
  }
  // Uma leitura na hora, sem esperar estabilizar: mostra também balança vazia, negativa ou em movimento.
  async function sample(c) {
    await connect(c);
    const from = sequence;
    if (!pending) request();
    for (let i = 0; i < 30 && sequence === from && port?.isOpen; i++)
      await new Promise((r) => setTimeout(r, 20));
    if (sequence === from || !last) return { status: 'silent', grams: 0 };
    return { status: last.status, grams: last.grams };
  }
  return { connect, disconnect, capture, sample, validate, status: describe };
}
