import { canonicalLabel, stationsOf } from '../canonical.js';
import { createHash, randomUUID } from 'node:crypto';
import { RuleError } from '../domain.js';
import { privatePrinter, receipt, escpos, columnsOf } from '../hardware.js';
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
      const o = s.orders.findLast((x) => x.id === t.orderId);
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
const pulse = (s) => ({
  pin: s.settings.drawerPin ?? 0,
  on: s.settings.drawerOn ?? 25,
  off: s.settings.drawerOff ?? 250,
});
export const receiptFor = (s, o, paper, copy = false) =>
  receipt(o, {
    business: s.settings?.business || {},
    table: s.tables.find((t) => t.id === o.table)?.name || '',
    cols: columnsOf(paper),
    copy,
  });
// Abre a gaveta por si só: não depende de o cupom sair automaticamente.
export function enqueueDrawer(s, now, reason, meta = {}) {
  if (s.settings.drawerAuto !== true) return null;
  const printer = s.printers.find((p) => p.active && p.drawer && p.purpose === 'receipt');
  if (!printer) return null;
  return enqueue(s, printer, 'drawer:' + randomUUID(), reason, now, {
    drawerOnly: true,
    drawer: pulse(s),
    ...meta,
  });
}
export function enqueueReceipt(s, o, now) {
  const cash = o.payments.some((x) => x.method === 'cash');
  let opened = false;
  for (const p of s.printers.filter(
    (p) =>
      p.active &&
      p.auto &&
      (p.purpose === 'receipt' || (p.purpose === 'delivery' && o.channel === 'Delivery')),
  )) {
    const drawer = p.purpose === 'receipt' && p.drawer && s.settings.drawerAuto === true && cash;
    const job = enqueue(
      s,
      p,
      'receipt:' + o.id + ':' + p.id,
      receiptFor(s, o, p.paper) +
        (p.purpose === 'delivery' && o.delivery
          ? '\n' + clean(o.delivery.address) + '\n' + clean(o.delivery.phone)
          : ''),
      now,
      {
        orderId: o.id,
        drawer: drawer ? pulse(s) : null,
      },
    );
    if (job && drawer) opened = true;
  }
  if (cash && !opened) enqueueDrawer(s, now, 'Venda #' + o.number, { orderId: o.id });
}
function requeue(j, automatic = false) {
  j.status = 'pending';
  j.error = '';
  if (!automatic) j.attempts = 0;
  // A gaveta só acompanha a primeira repetição; depois disso o cliente já foi atendido.
  if (!j.drawerOnly && (!automatic || j.attempts > 1)) j.drawer = null;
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
      auto: p.auto === undefined ? (old?.auto ?? true) : p.auto === true,
      active: p.active !== false,
      drawer: p.drawer === true && p.paper !== 'a4-half',
    };
    // Quem informa que há gaveta espera que ela abra na venda em dinheiro.
    if (v.drawer && s.settings.drawerAuto === undefined) s.settings.drawerAuto = true;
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
      drawer: pulse(s),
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
      o = s.orders.findLast((x) => x.id === p.orderId);
    check(printer && o && printer.purpose === 'receipt', 'Comanda/impressora inválida');
    const text = receiptFor(s, o, printer.paper, !!p.reprint);
    // A conta de uma comanda aberta tem chave própria: imprimi-la não pode impedir o cupom da venda.
    const key =
      o.status === 'open'
        ? 'bill:' + createHash('sha256').update(text).digest('hex').slice(0, 24) + ':' + printer.id
        : 'receipt:' + o.id + ':' + printer.id;
    const existing = s.printJobs.find((j) => j.key === key);
    if (existing && !p.reprint) {
      if (existing.status === 'failed') requeue(existing);
      return existing;
    }
    check(!p.reprint || txt(p.reason, 500), 'Informe motivo da reimpressão');
    return enqueue(s, printer, p.reprint ? 'reprint:' + randomUUID() : key, text, now, {
      orderId: o.id,
      reprint: !!p.reprint,
      reason: p.reason || '',
    });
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
    // 'failed': nada chegou à impressora, pode repetir sem conferir papel.
    j.status = p.ok ? 'sent' : p.notSent === true ? 'failed' : 'uncertain';
    j.finishedAt = now;
    j.error = String(p.error || '').slice(0, 300);
  } else if (a === 'print.requeue' || (a === 'print.retry' && j.status === 'failed')) {
    check(j.status === 'failed', 'Trabalho indisponível');
    requeue(j, a === 'print.requeue');
  } else if (a === 'print.retry') {
    check(
      j.status === 'uncertain' && p.confirm === true && txt(p.reason, 500),
      'Confirme conferência física antes de reenviar',
    );
    j.status = 'pending';
    j.retryReason = p.reason;
    if (!j.drawerOnly) j.drawer = null;
  } else if (a === 'print.resolve') {
    check(['uncertain', 'failed'].includes(j.status) && txt(p.reason, 500), 'Trabalho indisponível');
    j.status = 'resolved';
    j.resolution = p.reason;
  } else throw new RuleError('Operação desconhecida');
  return j;
}
export const notSent = (e) => Object.assign(e, { notSent: true });
export function tcpBytes(host, port, bytes) {
  return new Promise((resolve, reject) => {
    if (!privatePrinter(host)) return reject(notSent(Error('IP privado obrigatório')));
    const s = createConnection({ host, port });
    let connected = false;
    s.setTimeout(3000);
    s.once('error', (e) =>
      reject(
        connected ? e : notSent(Error('A impressora não respondeu. Confira se está ligada e na mesma rede.')),
      ),
    );
    s.once('timeout', () => s.destroy(Error('Tempo excedido')));
    s.once('connect', () => {
      connected = true;
      s.end(bytes);
    });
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
const RETRY_MS = [4000, 12000, 30000];
export function queueWorker(
  store,
  notify,
  { send = sendJob, canSend = () => true, retryMs = RETRY_MS } = {},
) {
  let running = false,
    stopped = false;
  const timers = new Set();
  // Só repete sozinho quando é certo que nada saiu (impressora desligada, cabo solto, porta ocupada).
  function retryLater(job) {
    const wait = retryMs[job.attempts - 1];
    if (wait === undefined || job.drawerOnly) return;
    const timer = setTimeout(() => {
      timers.delete(timer);
      if (stopped || store.read().printJobs.find((j) => j.id === job.id)?.status !== 'failed') return;
      store.command('print.requeue', { id: job.id });
      kick().catch((e) => console.error('Fila de impressão:', e.message));
    }, wait);
    timer.unref?.();
    timers.add(timer);
  }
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
          error = e;
        }
        const unsent = error?.notSent === true;
        store.command('print.finish', { id: j.id, ok: !error, error: error?.message, notSent: unsent });
        if (unsent) retryLater(job);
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
      for (const t of timers) clearTimeout(t);
    },
    busy: () => running,
  };
}
