import { canonicalLabel, stationsOf } from '../canonical.js';
import { randomUUID } from 'node:crypto';
import { RuleError } from '../domain.js';
import { privatePrinter, receipt, escpos } from '../hardware.js';
import { validatePrinterQueueName, transmitWindowsRaw } from './windows-raw-printer.js';
import { transmitSerial, validateSerialDevicePath } from './nexus-retail.js';
import { createConnection } from 'node:net';
import { windowsDocument } from './windows-document.js';
const check = (v, m) => {
  if (!v) throw new RuleError(m);
};
const txt = (v, max = 120) => typeof v === 'string' && v.trim() && v.length <= max;
export function validatePrinter(p) {
  check(
    txt(p.name) &&
      ['tcp', 'windows', 'serial'].includes(p.transport) &&
      ['58mm', '80mm', 'a4-half'].includes(p.paper) &&
      ['receipt', 'station', 'delivery', 'label'].includes(p.purpose),
    'Perfil de impressora inválido',
  );
  check(p.paper !== 'a4-half' || p.transport === 'windows', 'A4 exige fila Windows (impressão pelo driver)');
  if (p.transport === 'tcp')
    check(
      privatePrinter(p.host) && Number.isInteger(p.port) && p.port > 0 && p.port <= 65535,
      'IP/porta inválidos',
    );
  if (p.transport === 'windows') check(validatePrinterQueueName(p.queue), 'Fila Windows inválida');
  if (p.transport === 'serial')
    check(
      validateSerialDevicePath(p.path) && [9600, 19200, 38400, 57600, 115200].includes(p.baud),
      'Serial inválida',
    );
  if (p.purpose === 'station') check(txt(p.station, 40), 'Estação obrigatória');
  return p;
}
const clean = (v) => String(v ?? '').replace(/[\x00-\x1f\x7f]/g, ' ');
export function ticketText(s, t) {
  return [
    'POSPDV | PRODUÇÃO',
    '#' + t.number + ' - ' + clean(t.station),
    ...(() => {
      const o = s.orders.find((x) => x.id === t.orderId);
      const place = s.tables.find((x) => x.id === o?.table)?.name;
      return [
        clean(
          [o?.card ? 'COMANDA ' + o.card : '', place || (o?.card ? '' : o?.channel)]
            .filter(Boolean)
            .join(' / '),
        ),
      ];
    })(),
    ...t.items.flatMap((i) => [
      i.qty + ' x ' + clean(i.name),
      ...i.options.map(clean),
      ...(i.notes ? [clean(i.notes)] : []),
    ]),
    '',
  ].join('\n');
}
export function enqueue(s, printer, key, text, now, meta = {}) {
  if (s.printJobs.some((j) => j.key === key)) return null;
  const job = {
    id: randomUUID(),
    key,
    printerId: printer.id,
    printer: JSON.parse(JSON.stringify(printer)),
    text,
    status: 'pending',
    attempts: 0,
    createdAt: now,
    ...meta,
  };
  s.printJobs.push(job);
  return job;
}
export function enqueueTicket(s, t, now) {
  for (const p of s.printers.filter(
    (p) => p.active && p.auto && p.purpose === 'station' && p.station === t.station,
  ))
    enqueue(s, p, 'ticket:' + t.id + ':' + p.id, ticketText(s, t), now, {
      orderId: t.orderId,
      ticketId: t.id,
    });
}
export function enqueueReceipt(s, o, now) {
  for (const p of s.printers.filter(
    (p) =>
      p.active &&
      p.auto &&
      (p.purpose === 'receipt' || (p.purpose === 'delivery' && o.channel === 'Delivery')),
  ))
    enqueue(
      s,
      p,
      'receipt:' + o.id + ':' + p.id,
      receipt(o) +
        (p.purpose === 'delivery' && o.delivery
          ? '\n' + clean(o.delivery.address) + '\n' + clean(o.delivery.phone)
          : ''),
      now,
      {
        orderId: o.id,
        drawer:
          p.purpose === 'receipt' &&
          p.drawer &&
          s.settings.drawerAuto === true &&
          o.payments.some((x) => x.method === 'cash')
            ? {
                pin: s.settings.drawerPin ?? 0,
                on: s.settings.drawerOn ?? 25,
                off: s.settings.drawerOff ?? 250,
              }
            : null,
      },
    );
}
export function printOperation(s, a, p, now) {
  if (a === 'printer.save') {
    validatePrinter(p);
    const old = p.id ? s.printers.find((x) => x.id === p.id) : null;
    check(!p.id || old, 'Impressora inexistente');
    check(
      !p.drawer ||
        (p.purpose === 'receipt' &&
          p.paper !== 'a4-half' &&
          !s.printers.some((x) => x.id !== p.id && x.active && x.drawer)),
      'Somente uma gaveta ativa na impressora do caixa',
    );
    const v = {
      id: old?.id || randomUUID(),
      name: p.name,
      transport: p.transport,
      host: p.host || '',
      port: p.port || 9100,
      queue: p.queue || '',
      path: p.path || '',
      baud: p.baud || 9600,
      paper: p.paper,
      purpose: p.purpose,
      station: p.station ? canonicalLabel(stationsOf(s), p.station) : '',
      auto: p.auto === true,
      active: p.active !== false,
      drawer: p.drawer === true && p.paper !== 'a4-half',
    };
    if (old) Object.assign(old, v);
    else s.printers.push(v);
    return old || v;
  }
  if (a === 'print.drawer') {
    const printer = s.printers.find(
      (x) => x.id === p.printerId && x.active && x.drawer && x.paper !== 'a4-half',
    );
    check(printer, 'Gaveta não configurada');
    return enqueue(s, printer, 'drawer:' + randomUUID(), 'Acionamento manual', now, {
      drawerOnly: true,
      drawer: {
        pin: s.settings.drawerPin ?? 0,
        on: s.settings.drawerOn ?? 25,
        off: s.settings.drawerOff ?? 250,
      },
      actor: p.actor || 'Administrador',
    });
  }
  if (a === 'print.test') {
    const printer = s.printers.find((x) => x.id === p.printerId && x.active);
    check(printer, 'Impressora inválida');
    return enqueue(
      s,
      printer,
      'test:' + randomUUID(),
      'POSPDV | TESTE DE IMPRESSÃO\n' + printer.name + '\n' + new Date(now).toISOString(),
      now,
    );
  }
  if (a === 'print.manual') {
    const printer = s.printers.find((x) => x.id === p.printerId && x.active),
      o = s.orders.find((x) => x.id === p.orderId);
    check(printer && o && printer.purpose === 'receipt', 'Comanda/impressora inválida');
    const existing = s.printJobs.find((j) => j.key === 'receipt:' + o.id + ':' + printer.id);
    if (existing && !p.reprint) return existing;
    check(!p.reprint || txt(p.reason, 500), 'Informe motivo da reimpressão');
    return enqueue(
      s,
      printer,
      p.reprint ? 'reprint:' + randomUUID() : 'receipt:' + o.id + ':' + printer.id,
      receipt(o),
      now,
      { orderId: o.id, reprint: !!p.reprint, reason: p.reason || '' },
    );
  }
  const j = s.printJobs.find((x) => x.id === p.id);
  check(j, 'Trabalho inexistente');
  if (a === 'print.claim') {
    check(j.status === 'pending', 'Trabalho indisponível');
    j.status = 'sending';
    j.attempts++;
    j.startedAt = now;
  } else if (a === 'print.finish') {
    check(j.status === 'sending', 'Trabalho indisponível');
    j.status = p.ok ? 'sent' : 'uncertain';
    j.finishedAt = now;
    j.error = String(p.error || '').slice(0, 300);
  } else if (a === 'print.retry') {
    check(
      j.status === 'uncertain' && p.confirm === true && txt(p.reason, 500),
      'Confirme conferência física antes de reenviar',
    );
    j.status = 'pending';
    j.retryReason = p.reason;
    if (!j.drawerOnly) j.drawer = null;
  } else if (a === 'print.resolve') {
    check(j.status === 'uncertain' && txt(p.reason, 500), 'Trabalho indisponível');
    j.status = 'resolved';
    j.resolution = p.reason;
  } else throw new RuleError('Operação desconhecida');
  return j;
}
export function tcpBytes(host, port, bytes) {
  return new Promise((resolve, reject) => {
    if (!privatePrinter(host)) return reject(Error('IP privado obrigatório'));
    const s = createConnection({ host, port });
    s.setTimeout(3000);
    s.once('error', reject);
    s.once('timeout', () => s.destroy(Error('Tempo excedido')));
    s.once('connect', () => s.end(bytes));
    s.once('close', (err) => {
      if (!err) resolve();
    });
  });
}
function wrap(text, cols) {
  return text
    .split('\n')
    .flatMap((l) => {
      const out = [];
      while (l.length > cols) {
        out.push(l.slice(0, cols));
        l = l.slice(cols);
      }
      out.push(l);
      return out;
    })
    .join('\n');
}
export async function transmit(p, bytes) {
  validatePrinter(p);
  if (p.transport === 'tcp') return tcpBytes(p.host, p.port, bytes);
  if (p.transport === 'serial') return transmitSerial(p.path, p.baud, bytes);
  return transmitWindowsRaw(p.queue, bytes);
}
export async function sendJob(j) {
  if (j.printer.paper === 'a4-half') return windowsDocument(j.printer.queue, j.text);
  if (j.drawerOnly)
    return transmit(j.printer, Buffer.from([27, 112, j.drawer.pin, j.drawer.on, j.drawer.off]));
  const bytes = escpos(wrap(j.text, j.printer.paper === '58mm' ? 32 : 42));
  return transmit(
    j.printer,
    j.drawer
      ? Buffer.concat([bytes, Buffer.from([27, 112, j.drawer.pin, j.drawer.on, j.drawer.off])])
      : bytes,
  );
}
export function queueWorker(store, notify, { send = sendJob, canSend = () => true } = {}) {
  let running = false,
    stopped = false;
  for (const j of store.read().printJobs.filter((j) => j.status === 'sending'))
    store.command('print.finish', {
      id: j.id,
      ok: false,
      error: 'Envio interrompido; confira o papel antes de repetir',
    });
  async function kick() {
    if (running || stopped || !canSend()) return;
    running = true;
    try {
      for (;;) {
        if (stopped || !canSend()) break;
        const j = store.read().printJobs.find((j) => j.status === 'pending');
        if (!j) break;
        const job = store.command('print.claim', { id: j.id });
        notify();
        let error;
        try {
          await send(job);
        } catch (e) {
          error = e.message;
        }
        store.command('print.finish', { id: j.id, ok: !error, error });
        notify();
      }
    } finally {
      running = false;
    }
  }
  return {
    kick,
    stop() {
      stopped = true;
    },
    busy: () => running,
  };
}
