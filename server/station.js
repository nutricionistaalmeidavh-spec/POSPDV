// Balança automática: configuração, leitura contínua e cupom do computador onde a balança está ligada.
// O caixa principal e o segundo computador usam este mesmo módulo, cada um com a própria impressora.
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { comandaCode } from '../src/comanda-code.js';
import { columnsOf, thermalText } from './hardware.js';
import { transmit, validatePrinter } from './peripherals/queue.js';
import { windowsPrinters } from './peripherals/windows-document.js';

const fail = (message, status = 422) => Object.assign(Error(message), { status });
const plain = (v) =>
  String(v ?? '')
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .trim();
const brl = (n) => (n / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

function fold(text, width) {
  const out = [];
  let line = '';
  for (const word of plain(text).split(/\s+/)) {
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
}
const pair = (label, value, cols) =>
  label.slice(0, cols - value.length - 1).padEnd(cols - value.length) + value;

// O cupom é uma lista de trechos; `big` sai em dobro e `barcode` vira código de barras.
export function ticketParts(o, { business = {}, lines = [], paper = '80mm', copy = false } = {}) {
  const cols = columnsOf(paper),
    half = Math.floor(cols / 2),
    rule = '-'.repeat(cols);
  const center = (text, width = cols) =>
    fold(text, width).map((l) => ' '.repeat(Math.floor((width - l.length) / 2)) + l);
  return [
    { text: [...center(business.name || 'POSPDV'), ...(copy ? center('2ª VIA') : []), rule].join('\n') },
    { big: true, text: center('COMANDA ' + o.number, half).join('\n') },
    {
      text: [
        ...center(new Date(o.createdAt).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' })),
        rule,
        ...o.items.flatMap((i) => [
          ...fold(i.name, cols),
          pair(
            '  ' +
              i.qty.toLocaleString('pt-BR', { minimumFractionDigits: i.saleUnit === 'kg' ? 3 : 0 }) +
              (i.saleUnit === 'kg' ? ' kg' : ' un') +
              ' x ' +
              brl(i.price),
            'R$ ' + brl(i.total),
            cols,
          ),
        ]),
        rule,
      ].join('\n'),
    },
    { big: true, text: pair('TOTAL', 'R$ ' + brl(o.total), half) },
    ...(lines.length
      ? [
          {
            text: [
              rule,
              ...lines.map(
                (l) =>
                  plain(l)
                    .slice(0, cols - 11)
                    .padEnd(cols - 10, '.') + ' ________',
              ),
            ].join('\n'),
          },
        ]
      : []),
    { text: rule },
    { barcode: comandaCode(o.number) },
    { text: [...center('Apresente este cupom no caixa'), ...center('Documento não fiscal')].join('\n') },
  ];
}
export function ticketBytes(parts) {
  const out = [Buffer.from([27, 64])];
  for (const p of parts) {
    if (p.barcode) {
      // Code 128, tabela C (pares de números): altura 80, módulo 2, números legíveis embaixo.
      const pairs = p.barcode.match(/\d\d/g).map(Number);
      out.push(
        Buffer.from([27, 97, 1, 29, 104, 80, 29, 119, 2, 29, 72, 2]),
        Buffer.from([29, 107, 73, pairs.length + 2, 123, 67, ...pairs]),
        Buffer.from([10, 27, 97, 0]),
      );
    } else
      out.push(
        Buffer.from([29, 33, p.big ? 0x11 : 0]),
        Buffer.from(thermalText(p.text) + '\n', 'ascii'),
        Buffer.from([29, 33, 0]),
      );
  }
  out.push(Buffer.from('\n\n\n', 'ascii'), Buffer.from([29, 86, 0]));
  return Buffer.concat(out);
}

const defaults = { code: '', min: 50, lines: [], printer: null };
export function createStation({
  dir,
  scale,
  scaleConfig,
  ticket,
  defaultPrinter = () => null,
  send = transmit,
}) {
  const path = join(dir, 'balanca-automatica.json');
  let config = defaults;
  try {
    if (existsSync(path)) config = { ...defaults, ...JSON.parse(readFileSync(path, 'utf8')) };
  } catch {
    // Arquivo danificado: volta ao padrão e pede a configuração de novo na tela.
  }
  function save(p) {
    const lines = Array.isArray(p.lines) ? p.lines.map(plain).filter(Boolean) : [];
    if (typeof p.code !== 'string' || !p.code.trim() || p.code.length > 50)
      throw fail('Escolha o produto vendido por quilo');
    if (!Number.isInteger(p.min) || p.min < 10 || p.min > 5000)
      throw fail('Peso mínimo deve ficar entre 10 g e 5 kg');
    if (lines.length > 20) throw fail('Use até 20 itens para anotar');
    let printer = null;
    if (p.printer) {
      const v = p.printer;
      if (v.paper === 'a4-half') throw fail('Escolha papel de 58 ou 80 mm');
      printer = validatePrinter({
        name: 'Cupom da balança',
        purpose: 'receipt',
        paper: v.paper,
        transport: v.transport,
        ...(v.transport === 'windows' ? { queue: v.queue } : { host: v.host, port: v.port }),
      });
    }
    const next = { code: p.code.trim(), min: p.min, lines: lines.map((l) => l.slice(0, 40)), printer };
    writeFileSync(path + '.tmp', JSON.stringify(next), { mode: 0o600 });
    renameSync(path + '.tmp', path);
    config = next;
    return next;
  }
  function printer() {
    const p = config.printer || defaultPrinter();
    if (!p) throw fail('Escolha a impressora do cupom');
    if (p.paper === 'a4-half') throw fail('O cupom da balança precisa de impressora térmica');
    return p;
  }
  async function print(parts) {
    try {
      await send(printer(), ticketBytes(parts));
    } catch (e) {
      throw fail(
        e.notSent
          ? 'O cupom não saiu. Confira se a impressora está ligada e com papel.'
          : 'Confira se o cupom saiu: ' + e.message,
      );
    }
  }
  // Devolve true quando a rota é da estação. `read` lê o corpo; `reply` responde.
  return async function handle(req, path, { admin, read, reply }) {
    if (!path.startsWith('/api/station')) return false;
    const route = req.method + ' ' + path;
    try {
      if (route === 'GET /api/station')
        reply(200, { ...config, scale: !!scaleConfig()?.path, defaultPrinter: !!defaultPrinter() });
      else if (route === 'POST /api/station/live') {
        await read(req);
        const c = scaleConfig();
        if (!c?.path) throw fail('Configure a balança em Equipamentos');
        reply(200, await scale.sample(c));
      } else if (route === 'POST /api/station/print') {
        const p = await read(req);
        const parts = await ticket(req, String(p.id || ''));
        await print(
          ticketParts(parts.order, {
            business: parts.business,
            lines: config.lines,
            paper: printer().paper,
            copy: p.copy === true,
          }),
        );
        reply(200, { printed: true });
      } else if (!admin) reply(403, { error: 'Acesso exclusivo do administrador' });
      else if (route === 'GET /api/station/queues') reply(200, { queues: await windowsPrinters() });
      else if (route === 'POST /api/station') reply(200, save(await read(req)));
      else if (route === 'POST /api/station/test') {
        await read(req);
        await print(
          ticketParts(
            {
              number: 123,
              createdAt: Date.now(),
              total: 4277,
              items: [{ name: 'TESTE - Self-service', qty: 0.714, price: 5990, total: 4277, saleUnit: 'kg' }],
            },
            { lines: config.lines, paper: printer().paper },
          ),
        );
        reply(200, { printed: true });
      } else reply(404, { error: 'Não encontrado' });
    } catch (e) {
      reply(e.status || 422, { error: e.message });
    }
    return true;
  };
}
