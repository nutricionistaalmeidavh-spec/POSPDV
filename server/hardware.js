import { createConnection, isIP } from 'node:net';
const brl = (n) => (n / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const safe = (v) =>
  String(v ?? '')
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .trim();
export function parseWeight(raw) {
  const m = String(raw)
    .trim()
    .match(/^(\d{1,4}(?:[.,]\d{1,3})?)\s*(?:kg)?$/i);
  if (!m) throw Error('Peso não reconhecido; protocolo não suportado');
  const n = Number(m[1].replace(',', '.'));
  if (n <= 0 || n > 1000) throw Error('Peso fora do limite');
  return n;
}
const METHODS = {
  cash: 'Dinheiro',
  pix: 'Pix',
  credit: 'Crédito',
  debit: 'Débito',
  other: 'Outro',
  fiado: 'Fiado',
};
export const columnsOf = (paper) => (paper === '58mm' ? 32 : 42);
// Comprovante montado na largura do papel: valor sempre alinhado à direita e texto quebrado por palavra.
export function receipt(o, { business = {}, table = '', cols = 42, copy = false } = {}) {
  const rule = '-'.repeat(cols);
  const fold = (text, width = cols) => {
    const out = [];
    let line = '';
    for (const word of safe(text).split(/\s+/)) {
      let rest = word;
      if (line && line.length + 1 + rest.length > width) {
        out.push(line);
        line = '';
      }
      while (rest.length > width) {
        out.push(rest.slice(0, width));
        rest = rest.slice(width);
      }
      line = line ? line + ' ' + rest : rest;
    }
    return line ? [...out, line] : out;
  };
  const center = (text) => fold(text).map((l) => ' '.repeat(Math.floor((cols - l.length) / 2)) + l);
  const pair = (label, value) => {
    const room = cols - value.length - 1;
    const lines = fold(label, room);
    const last = lines.pop() || '';
    return [...lines, last.padEnd(cols - value.length) + value];
  };
  const amount = (label, cents, sign = '') => pair(label, sign + 'R$ ' + brl(cents));
  const at = o.paidAt || o.createdAt;
  const number = (n) => n.toLocaleString('pt-BR', { maximumFractionDigits: 3 });
  return [
    ...center(business.name || 'POSPDV'),
    ...(business.address ? center(business.address) : []),
    ...(business.phone ? center('Tel. ' + business.phone) : []),
    ...center('COMPROVANTE NÃO FISCAL'),
    ...(copy ? center('2ª VIA') : []),
    rule,
    ...pair('Comanda #' + o.number, o.status === 'paid' ? 'PAGO' : 'EM ABERTO'),
    ...(at ? [new Date(at).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' })] : []),
    ...(table || o.card ? fold([table, o.card ? 'Comanda ' + o.card : ''].filter(Boolean).join(' / ')) : []),
    ...(o.customer ? fold('Cliente: ' + o.customer) : []),
    ...(o.waiter ? fold('Garçom: ' + o.waiter) : []),
    rule,
    ...(o.items || []).flatMap((i) => [
      ...fold(i.name),
      ...amount('  ' + number(i.qty) + (i.saleUnit === 'kg' ? ' kg' : ' un') + ' x ' + brl(i.price), i.total),
      ...(i.options || []).flatMap((v) => fold('  + ' + safe(v))),
      ...(i.notes ? fold('  Obs.: ' + i.notes) : []),
    ]),
    rule,
    ...amount('Subtotal', o.subtotal),
    ...(o.discount ? amount('Desconto', o.discount, '-') : []),
    ...(o.promotionDiscount ? amount('Promoções', o.promotionDiscount, '-') : []),
    ...(o.delivery?.fee ? amount('Entrega', o.delivery.fee) : []),
    ...(o.serviceFee ? amount('Taxa de serviço', o.serviceFee) : []),
    ...(o.cardPlan ? ['Crédito: ' + o.cardPlan.installments + 'x'] : []),
    ...(o.passedFees ? amount('Taxas/juros', o.passedFees) : []),
    ...amount('TOTAL', o.total),
    ...((o.payments || []).length ? [rule] : []),
    ...(o.payments || []).flatMap((p) => amount(METHODS[p.method] || safe(p.method), p.amount)),
    rule,
    ...center('Obrigado pela preferência!'),
    '',
  ].join('\n');
}
// A térmica só recebe ASCII: acento sai sem o sinal, ª/º viram a/o e aspas ou traços viram os simples.
export const thermalText = (text) =>
  String(text)
    .replace(/[“”„]/g, '"')
    .replace(/[‘’]/g, "'")
    .replace(/[–—−]/g, '-')
    .replace(/[•·]/g, '*')
    .normalize('NFKD')
    .replace(/\u2044/g, '/')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^\x20-\x7e\n]/g, '?');
export function escpos(text) {
  return Buffer.concat([
    Buffer.from([27, 64]),
    Buffer.from(thermalText(text) + '\n\n\n', 'ascii'),
    Buffer.from([29, 86, 0]),
  ]);
}
export function privatePrinter(host) {
  if (isIP(host) !== 4) return false;
  const [a, b] = host.split('.').map(Number);
  return a === 10 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31) || a === 127;
}
async function sendRaw(host, payload, port = 9100) {
  if (!privatePrinter(host) || !Number.isInteger(port) || port < 1 || port > 65535)
    throw Error('Configure IP privado e porta da impressora');
  return new Promise((resolve, reject) => {
    const s = createConnection({ host, port });
    s.setTimeout(3000);
    s.once('error', reject);
    s.once('timeout', () => {
      s.destroy(new Error('Impressora sem resposta'));
    });
    s.once('connect', () => s.end(payload));
    s.once('close', (hadError) => {
      if (!hadError) resolve({ sent: true });
    });
  });
}
export async function readSerial(path, baudRate = 9600) {
  if (!path) throw Error('Porta serial não configurada');
  let SerialPort;
  try {
    ({ SerialPort } = await import('serialport'));
  } catch {
    throw Error('Adaptador serial opcional não instalado; use leitor teclado ou peso manual');
  }
  return new Promise((resolve, reject) => {
    let buffer = '',
      done = false,
      timer;
    const port = new SerialPort({ path, baudRate, autoOpen: false });
    const finish = (err, value) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      if (port.isOpen) port.close(() => {});
      err ? reject(err) : resolve(value);
    };
    port.on('error', (e) => finish(e));
    port.on('data', (chunk) => {
      buffer += chunk.toString();
      if (buffer.length > 4096) return finish(Error('Resposta serial muito longa'));
      const lines = buffer.split(/[\r\n]+/);
      buffer = lines.pop();
      for (const line of lines) {
        try {
          return finish(null, parseWeight(line));
        } catch {}
      }
    });
    timer = setTimeout(() => finish(Error('Sem peso estável reconhecido')), 4000);
    port.open((err) => {
      if (err) finish(err);
      else if (done) port.close(() => {});
    });
  });
}

export const printRaw = (host, text, port = 9100) => sendRaw(host, escpos(text), port);
export const openDrawer = (host, port = 9100) => sendRaw(host, Buffer.from([27, 112, 0, 25, 250]), port);
