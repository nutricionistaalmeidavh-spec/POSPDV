// Cupom depois da venda: imprime, acompanha o envio e oferece o próximo passo sem sair da tela.
import { command } from './api.js';
import { toast } from './toast.js';

export async function hardware(path = '', data) {
  const r = await fetch(
    '/api/hardware' + path,
    data === undefined
      ? { cache: 'no-store' }
      : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) },
  );
  if (r.status === 401) {
    location.replace('/login.html');
    throw Error('Sessão encerrada');
  }
  const v = await r.json();
  if (!r.ok) throw Error(v.error || 'Falha no equipamento');
  return v;
}
const receiptPrinters = (config) =>
  (config.printers || []).filter((p) => p.active && p.purpose === 'receipt');
const jobOf = async (find) => ((await hardware('/jobs')).jobs || []).find(find);
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));

// Sem impressora de cupom: usa a janela de impressão do próprio computador.
export async function browserPrint(orderId) {
  const { text, paper } = await hardware('/receipt?id=' + encodeURIComponent(orderId));
  const frame = document.createElement('iframe');
  frame.setAttribute('aria-hidden', 'true');
  frame.style.cssText = 'position:fixed;width:0;height:0;border:0';
  document.body.append(frame);
  const doc = frame.contentDocument;
  const style = doc.createElement('style');
  style.textContent =
    '@page{margin:2mm}body{margin:0}pre{width:' +
    (paper === '58mm' ? 48 : 72) +
    'mm;margin:0;font:9pt/1.25 monospace;white-space:pre-wrap}';
  const pre = doc.createElement('pre');
  pre.textContent = text;
  doc.head.append(style);
  doc.body.append(pre);
  const done = () => frame.remove();
  frame.contentWindow.onafterprint = done;
  frame.contentWindow.focus();
  frame.contentWindow.print();
  setTimeout(done, 60000);
}

const openEquipment = {
  label: 'Ver em Equipamentos',
  run: () => {
    location.href = 'equipamentos.html';
  },
};

async function follow(note, prefix, jobId, orderId) {
  let job;
  for (let i = 0; i < 24; i++) {
    job = await jobOf((j) => j.id === jobId);
    if (!job || !['pending', 'sending'].includes(job.status)) break;
    await sleep(400);
  }
  const again = { label: 'Imprimir 2ª via', run: (n) => printReceipt(orderId, { reprint: true, note: n }) };
  if (!job || job.status === 'sent')
    return note.update(prefix + 'Cupom enviado' + (job ? ' para ' + job.printerName : '') + '.', {
      actions: [again],
      ms: 7000,
    });
  if (job.status === 'failed')
    return note.update(prefix + 'O cupom não saiu. ' + job.error, {
      error: true,
      ms: 30000,
      actions: [
        { label: 'Tentar de novo', run: (n) => printReceipt(orderId, { note: n }) },
        { label: 'Usar outra impressora', run: () => browserPrint(orderId) },
      ],
    });
  if (job.status === 'uncertain')
    return note.update(prefix + 'Confira se o cupom de ' + job.printerName + ' saiu.', {
      error: true,
      ms: 30000,
      actions: [again, openEquipment],
    });
  note.update(prefix + 'O cupom está na fila de ' + job.printerName + '.', { actions: [openEquipment] });
}

export async function printReceipt(orderId, { reprint = false, note = null, prefix = '' } = {}) {
  note ||= toast('Enviando cupom…', { ms: 0 });
  note.update(prefix + 'Enviando cupom…', { ms: 0 });
  try {
    const config = await hardware();
    if (!receiptPrinters(config).length) {
      await browserPrint(orderId);
      return note.close();
    }
    const job = await hardware('/print', {
      id: orderId,
      reprint,
      reason: reprint ? '2ª via solicitada no atendimento' : '',
    });
    // Já impresso: em vez de recusar, oferece a 2ª via.
    if (!reprint && ['sent', 'uncertain', 'resolved'].includes(job.status))
      return note.update('Este cupom já foi impresso.', {
        actions: [
          { label: 'Imprimir 2ª via', run: (n) => printReceipt(orderId, { reprint: true, note: n }) },
        ],
      });
    await follow(note, prefix, job.id, orderId);
  } catch (e) {
    note.update(e.message, { error: true });
  }
}

// Chamado ao concluir a venda. Nunca impede a próxima: tudo acontece no aviso.
export async function afterSale(orderId, { admin = false } = {}) {
  const done = 'Venda concluída. ';
  const note = toast(done, { ms: 0 });
  try {
    const config = await hardware();
    const job = await jobOf((j) => j.orderId === orderId && j.purpose === 'receipt' && !j.drawerOnly);
    if (job) return await follow(note, done, job.id, orderId);
    const [printer] = receiptPrinters(config);
    const print = {
      label: 'Imprimir cupom',
      run: (n) => printReceipt(orderId, { note: n, prefix: done }),
    };
    if (!printer)
      return note.update(done, {
        actions: [
          print,
          ...(admin
            ? [
                {
                  label: 'Configurar impressora',
                  run: () => {
                    location.href = 'equipamentos.html#aba=Impressoras';
                  },
                },
              ]
            : []),
        ],
      });
    note.update(done, {
      actions: [
        print,
        ...(admin
          ? [
              {
                label: 'Imprimir sempre',
                run: async (n) => {
                  await command('printer.save', { ...printer, auto: true });
                  await printReceipt(orderId, { note: n, prefix: 'Impressão automática ligada. ' });
                },
              },
            ]
          : []),
      ],
    });
  } catch {
    note.update('Venda concluída. Não foi possível consultar a impressora.', { actions: [openEquipment] });
  }
}

export async function openDrawer() {
  const r = await hardware('/drawer', {});
  const note = toast('Abrindo gaveta…', { ms: 0 });
  for (let i = 0; i < 20; i++) {
    const job = await jobOf((j) => j.id === r.id);
    if (job && !['pending', 'sending'].includes(job.status)) {
      if (job.status === 'sent') return note.update('Gaveta acionada.', { ms: 2500 });
      return note.update('A gaveta não abriu. ' + (job.error || ''), {
        error: true,
        actions: [openEquipment],
      });
    }
    await sleep(300);
  }
  note.update('Comando da gaveta na fila.', { actions: [openEquipment] });
}
