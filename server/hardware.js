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
export function receipt(o) {
  const line = '------------------------------------------';
  const itemLines = (o.items || []).flatMap((i) => [
    safe(i.name),
    String(i.qty) + (i.saleUnit === 'kg' ? ' kg' : ' un') + ' x R$ ' + brl(i.price) + ' = R$ ' + brl(i.total),
    ...(i.options || []).map((v) => '  + ' + safe(v)),
    ...(i.notes ? ['  Obs.: ' + safe(i.notes)] : []),
  ]);
  return [
    '==========================================',
    '                 POSPDV',
    '           COMPROVANTE NÃO FISCAL',
    '==========================================',
    'Comanda #' + o.number + '                         ' + (o.status === 'paid' ? 'PAGO' : 'EM ABERTO'),
    ...(o.waiter ? ['Garçom: ' + safe(o.waiter)] : []),
    line,
    ...itemLines,
    line,
    'Subtotal                         R$ ' + brl(o.subtotal),
    'Desconto                        -R$ ' + brl(o.discount),
    ...(o.promotionDiscount ? ['Promoções                      -R$ ' + brl(o.promotionDiscount)] : []),
    ...(o.delivery?.fee ? ['Entrega                         R$ ' + brl(o.delivery.fee)] : []),
    ...(o.serviceFee ? ['Taxa de serviço                  R$ ' + brl(o.serviceFee)] : []),
    ...(o.cardPlan ? ['Crédito: ' + o.cardPlan.installments + 'x'] : []),
    ...(o.passedFees ? ['Taxas/juros                      R$ ' + brl(o.passedFees)] : []),
    line,
    'TOTAL                            R$ ' + brl(o.total),
    ...(o.payments || []).map(
      (p) => safe(p.method).toUpperCase() + '                           R$ ' + brl(p.amount),
    ),
    '==========================================',
    '        Obrigado pela preferência!',
    '',
  ].join('\n');
}
export function escpos(text) {
  const clean = String(text)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^\x20-\x7e\n]/g, '?');
  return Buffer.concat([
    Buffer.from([27, 64]),
    Buffer.from(clean + '\n\n\n', 'ascii'),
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
