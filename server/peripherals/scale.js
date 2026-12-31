// Protocols adapted from PDVNexus Windows 10 balanca module and Nexus 2.0 scale-capture.
import { decodeScaleLabel, validateSerialDevicePath } from './nexus-retail.js';
import { eanCheck } from '../../src/barcode.js';
export const protocols = ['toledo', 'filizola', 'request', 'stream', 'ramuza-generic', 'systel'];
export function parseScaleFrame(raw, protocol = 'stream', divisor = 1000) {
  if (
    typeof raw !== 'string' ||
    raw.length > 256 ||
    !protocols.includes(protocol) ||
    ![1, 10, 100, 1000].includes(divisor)
  )
    throw Error('Quadro/configuração inválidos');
  let payload = raw
      .replace(/^[\x02\x05]+/, '')
      .replace(/[\x03\r\n]+$/, '')
      .trim(),
    div = divisor;
  if (protocol === 'toledo' && raw.length > 20 && /^\d{6}$/.test(raw.slice(2, 8))) {
    payload = raw.slice(2, 8);
    div = raw.charCodeAt(8) & 8 ? 100 : 1000;
  }
  if (!payload) return { raw, stable: false, status: 'empty', grams: 0 };
  const bad = payload.toUpperCase();
  if (/^(?:I|US|UNSTABLE|N|NEG|S|OL|OVERLOAD)(?:$|[\s,])/.test(bad) || bad.includes('?') || /^-/.test(bad))
    return {
      raw,
      stable: false,
      // Traços sem número são a balança em movimento, não um peso negativo.
      status: /^(N|NEG|-.*\d)/.test(bad)
        ? 'negative'
        : /^(S|OL|OVERLOAD)/.test(bad)
          ? 'overload'
          : 'unstable',
      grams: 0,
    };
  payload = payload.replace(/^ST[,:]\s*(?:GS[,:]\s*)?/i, '');
  const m = payload.match(/^(\+?\d{1,9}(?:[.,]\d{1,3})?)\s*(kg|g)?$/i);
  if (!m) throw Error('Quadro de peso não reconhecido');
  const v = Number(m[1].replace(',', '.')),
    g =
      m[2]?.toLowerCase() === 'g'
        ? v
        : m[2] || m[1].includes('.') || m[1].includes(',')
          ? v * 1000
          : (v * 1000) / div;
  if (!Number.isSafeInteger(Math.round(g)) || g <= 0 || g > 1000000)
    return { raw, stable: false, status: 'empty', grams: 0 };
  return { raw, stable: true, status: 'ok', grams: Math.round(g) };
}
// Separa o próximo quadro completo. Bytes de conferência que algumas balanças mandam depois do quadro
// ficam antes do STX seguinte e são descartados. Na Systel (STX peso ETX conferência) esse byte pode ter
// qualquer valor, então só STX e ETX delimitam.
export function takeFrame(buffer, protocol) {
  if (protocol === 'systel') {
    const start = buffer.indexOf('\x02');
    const end = start < 0 ? -1 : buffer.indexOf('\x03', start);
    if (end < 0) return null;
    return { frame: buffer.slice(buffer.lastIndexOf('\x02', end), end + 1), rest: buffer.slice(end + 1) };
  }
  const end = buffer.search(/[\r\n\x03]/);
  if (end < 0) return null;
  const frame = buffer.slice(0, end + 1);
  return { frame: frame.slice(Math.max(0, frame.lastIndexOf('\x02'))), rest: buffer.slice(end + 1) };
}
export const ACK = 6;
export function stableCapture(tolerance = 2) {
  let last = null;
  return (frame) => {
    if (!frame?.stable || frame.grams <= 0) {
      last = null;
      return null;
    }
    const result = last !== null && Math.abs(last - frame.grams) <= tolerance ? frame : null;
    last = frame.grams;
    return result;
  };
}
export function decodeWeightedLabel(code, mode = 'weight') {
  if (!/^2\d{12}$/.test(code) || eanCheck(code.slice(0, -1)) !== Number(code.at(-1)))
    throw Error('Etiqueta pesável inválida');
  if (
    !['weight', 'price', 'extended', 'legacy', 'legacy-weight', 'nexus2-weight', 'nexus2-price'].includes(
      mode,
    )
  )
    throw Error('Perfil inválido');
  const extended = mode === 'extended';
  if (extended && !code.startsWith('20')) throw Error('Prefixo inválido');
  if (mode.startsWith('nexus2-')) {
    const v = decodeScaleLabel(code, { mode: mode.endsWith('weight') ? 'weight' : 'price' });
    if (!(v.weightGrams || v.priceCents)) throw Error('Etiqueta sem valor');
    return { productCode: v.plu, ...(v.weightGrams ? { grams: v.weightGrams } : { cents: v.priceCents }) };
  }
  if (mode === 'legacy' || mode === 'legacy-weight') {
    const value = Number(code.slice(7, 12));
    if (!value) throw Error('Etiqueta legada inválida');
    return { productCode: code.slice(1, 6), ...(mode === 'legacy' ? { cents: value } : { grams: value }) };
  }
  const productCode = code.slice(extended ? 2 : 1, 6),
    value = Number(code.slice(6, 12));
  if (value <= 0) throw Error('Etiqueta sem valor');
  return mode === 'weight' ? { productCode, grams: value } : { productCode, cents: value };
}
export function resolveWeightedLabel(products, code, mode) {
  const v = decodeWeightedLabel(code, mode);
  const matches = products.filter(
    (p) =>
      p.active &&
      p.saleUnit === 'kg' &&
      (p.code === v.productCode || (/^\d+$/.test(p.code) && Number(p.code) === Number(v.productCode))),
  );
  if (matches.length !== 1) throw Error('Produto da etiqueta não encontrado ou ambíguo');
  const p = matches[0];
  if (v.cents && p.price <= 0) throw Error('Preço por kg inválido');
  const grams = v.grams ?? Math.round((v.cents * 1000) / p.price);
  if (grams <= 0 || grams > 1000000 || (v.cents && Math.round((p.price * grams) / 1000) !== v.cents))
    throw Error('Preço da etiqueta incompatível com o cadastro');
  return { code: p.code, qty: grams / 1000, grams, label: code };
}
export async function listPorts() {
  const { SerialPort } = await import('serialport');
  return (await SerialPort.list()).map(({ path, manufacturer, serialNumber, vendorId, productId }) => ({
    path,
    manufacturer,
    serialNumber,
    vendorId,
    productId,
  }));
}
// Combinações usuais das balanças de balcão, da mais comum para a menos comum.
const CANDIDATES = [
  ['toledo', 9600],
  ['toledo', 4800],
  ['toledo', 2400],
  ['stream', 9600],
  ['stream', 4800],
  ['filizola', 9600],
  ['request', 9600],
  ['systel', 9600],
];
// Procura a balança nas portas livres. O operador confirma o peso lido antes de salvar.
export async function detectScale({ ports, skip = [], capture = captureScale }) {
  for (const { path } of ports.filter((p) => validateSerialDevicePath(p.path) && !skip.includes(p.path)))
    for (const [protocol, baud] of CANDIDATES) {
      const config = { path, protocol, baud, divisor: 1000, dataBits: 8, stopBits: 1, parity: 'none' };
      try {
        const { grams } = await capture({ ...config, timeout: 1200 });
        return { found: true, grams, config };
      } catch (e) {
        // Porta ocupada ou sem permissão não muda trocando o protocolo.
        if (/access|denied|busy|open|cannot|negado|em uso/i.test(e.message)) break;
      }
    }
  return { found: false };
}
const locks = new Set();
export async function captureScale(
  {
    path,
    baud = 9600,
    protocol = 'stream',
    divisor = 1000,
    dataBits = 8,
    stopBits = 1,
    parity = 'none',
    timeout = 5000,
  },
  Serial,
) {
  if (
    !validateSerialDevicePath(path) ||
    ![1200, 2400, 4800, 9600, 19200, 38400, 57600, 115200].includes(baud) ||
    !protocols.includes(protocol) ||
    ![1, 10, 100, 1000].includes(divisor) ||
    ![7, 8].includes(dataBits) ||
    ![1, 2].includes(stopBits) ||
    !['none', 'even', 'odd'].includes(parity) ||
    !Number.isInteger(timeout) ||
    timeout < 1000 ||
    timeout > 10000
  )
    throw Error('Configuração serial inválida');
  if (locks.has(path)) throw Error('Balança em uso');
  locks.add(path);
  try {
    const SerialPort = Serial || (await import('serialport')).SerialPort;
    return await new Promise((resolve, reject) => {
      const port = new SerialPort({ path, baudRate: baud, dataBits, stopBits, parity, autoOpen: false });
      let buffer = '',
        finished = false,
        poll,
        timer;
      const feed = stableCapture();
      function finish(err, value) {
        if (finished) return;
        finished = true;
        clearInterval(poll);
        clearTimeout(timer);
        if (port.isOpen) port.close(() => {});
        err ? reject(err) : resolve(value);
      }
      port.on('error', (e) => finish(e));
      port.on('data', (chunk) => {
        buffer += Buffer.from(chunk).toString('latin1');
        if (buffer.length > 4096) return finish(Error('Quadro serial excedeu limite'));
        let next;
        while ((next = takeFrame(buffer, protocol))) {
          const { frame } = next;
          buffer = next.rest;
          if (!frame.trim()) continue;
          if (protocol === 'systel') port.write(Buffer.from([ACK]), () => {});
          try {
            const result = feed(parseScaleFrame(frame, protocol, divisor));
            if (result) return finish(null, { ...result, weight: result.grams / 1000 });
          } catch {
            feed(null);
          }
        }
      });
      timer = setTimeout(() => finish(Error('Nenhuma leitura estável recebida')), timeout);
      port.open((err) => {
        if (err) return finish(err);
        if (finished) {
          port.close(() => {});
          return;
        }
        if (protocol !== 'stream') {
          const request = () => {
            if (!finished)
              port.write(Buffer.from([5]), (e) => {
                if (e) finish(e);
              });
          };
          request();
          poll = setInterval(request, 350);
        }
      });
    });
  } finally {
    locks.delete(path);
  }
}
