import { $, load, act, feedback, locked, money, escape, button, metric, livePage } from './ui.js';
import { printLabels } from './labels.js';
import { confirmDialog, promptDialog } from './dialogs.js';
import { browserPrint, hardware, openDrawer } from './receipt-actions.js';
let snapshot,
  config,
  editing = null,
  initialized = false;
const links = { windows: 'Windows / USB', tcp: 'Rede', serial: 'Serial' },
  purpose = { receipt: 'Caixa', station: 'Produção', delivery: 'Delivery' },
  states = {
    pending: 'Na fila',
    sending: 'Enviando',
    sent: 'Enviado',
    uncertain: 'Conferir papel',
    failed: 'Não enviado',
    resolved: 'Encerrado',
  };
function options(el, items, label, initial) {
  const current = el.value || initial || '';
  el.replaceChildren(new Option(label, ''), ...items.map(([id, name]) => new Option(name, id)));
  el.value = current;
  if (!el.value && items.length === 1) el.value = items[0][0];
}
function scaleStatus(s) {
  $('scale-status').textContent = s.connected
    ? 'Conectada • ' + s.path + ' • ' + s.protocol
    : config.scale
      ? 'Porta configurada, desconectada'
      : 'Configure uma porta serial';
  $('scale-raw').textContent = s.last
    ? 'Quadro bruto: ' +
      JSON.stringify(s.last.raw) +
      ' | ' +
      s.last.status +
      ' | ' +
      s.last.grams +
      ' g' +
      (s.error ? ' | ' + s.error : '')
    : s.error || '';
}
function fillScale() {
  const s = config,
    form = $('scale-form');
  for (const [k, v] of Object.entries({
    path: s.scalePort,
    baud: s.scaleBaud,
    protocol: s.scaleProtocol || 'stream',
    divisor: s.scaleDivisor ?? 1000,
    dataBits: s.scaleDataBits ?? 8,
    stopBits: s.scaleStopBits ?? 1,
    parity: s.scaleParity || 'none',
    labelMode: s.labelMode || 'weight',
    drawerPin: s.drawerPin ?? 0,
    drawerOn: s.drawerOn ?? 25,
    drawerOff: s.drawerOff ?? 250,
  }))
    form.elements[k].value = v;
  form.elements.drawerCashier.checked = !!s.drawerCashier;
  form.elements.drawerAuto.checked = !!s.drawerAuto;
  form.elements.reprintCashier.checked = !!s.reprintCashier;
  $('terminal-scale').hidden = s.terminal !== true;
  for (const k of [
    'labelMode',
    'drawerPin',
    'drawerOn',
    'drawerOff',
    'drawerCashier',
    'drawerAuto',
    'reprintCashier',
  ])
    form.elements[k].disabled = s.terminal === true;
}
function updateTransport() {
  const f = $('printer-form'),
    t = f.elements.transport.value;
  for (const e of f.querySelectorAll('[data-transport]')) e.hidden = e.dataset.transport !== t;
  f.elements.station.required = f.elements.purpose.value === 'station';
  f.elements.host.required = t === 'tcp';
  f.elements.queue.required = t === 'windows';
  f.elements.path.required = t === 'serial';
}
async function listQueues() {
  const { queues } = await hardware('/queues');
  $('queues').replaceChildren(...queues.map((p) => new Option(p)));
  const input = $('printer-form').elements.queue;
  if (!input.value && queues.length) input.value = queues[0];
  return queues;
}
function edit(p) {
  editing = p?.id || null;
  const f = $('printer-form');
  f.reset();
  if (p) {
    for (const k of [
      'name',
      'purpose',
      'station',
      'transport',
      'paper',
      'host',
      'port',
      'queue',
      'path',
      'baud',
    ])
      f.elements[k].value = p[k] ?? '';
    for (const k of ['auto', 'active', 'drawer']) f.elements[k].checked = !!p[k];
  }
  updateTransport();
  if (!p) f.elements.auto.checked = true;
  f.elements.name.focus();
}
function profiles() {
  const tbody = $('profiles');
  tbody.replaceChildren();
  for (const p of config.printers) {
    const tr = document.createElement('tr');
    tr.innerHTML =
      '<td>' +
      escape(p.name) +
      (p.active ? '' : ' · Inativa') +
      '</td><td>' +
      escape(purpose[p.purpose] || p.purpose) +
      (p.station ? ' · ' + escape(p.station) : '') +
      '</td><td>' +
      escape(links[p.transport] || p.transport) +
      ' / ' +
      escape(p.paper) +
      '</td><td>' +
      (p.auto ? 'Sim' : 'Não') +
      '</td>';
    const cell = document.createElement('td');
    cell.append(
      button('Editar', () => edit(p)),
      button(
        'Teste',
        locked(async () => {
          await act('print.test', { printerId: p.id });
          feedback('Teste enviado. Veja o resultado na aba Fila.');
        }),
      ),
    );
    if (p.drawer && p.active) cell.append(button('Testar gaveta', locked(openDrawer)));
    tr.append(cell);
    tbody.append(tr);
  }
}
async function refresh() {
  snapshot = await load();
  config = await hardware();
  const { jobs } = await hardware('/jobs'),
    admin = snapshot.actor?.role === 'admin';
  document.querySelectorAll('[data-admin]').forEach((el) => (el.hidden = !admin));
  $('metrics').innerHTML =
    metric('Impressoras', config.printers.filter((x) => x.active).length) +
    metric('Na fila', jobs.filter((x) => ['pending', 'sending'].includes(x.status)).length) +
    metric('Não impressos', jobs.filter((x) => ['uncertain', 'failed'].includes(x.status)).length, true) +
    metric('Balança', config.scaleStatus.connected ? 'Conectada' : 'Desconectada');
  const prev = sessionStorage.getItem('pospdv-print-order');
  options(
    $('orders'),
    snapshot.orders
      .slice()
      .reverse()
      .map((o) => [o.id, '#' + o.number + ' · ' + money(o.total)]),
    'Selecione',
    prev,
  );
  if (prev) sessionStorage.removeItem('pospdv-print-order');
  options(
    $('receipt-printer'),
    config.printers.filter((p) => p.active && p.purpose === 'receipt').map((p) => [p.id, p.name]),
    'Selecione',
  );
  options(
    $('label-product'),
    snapshot.products.map((p) => [p.code, p.name]),
    'Selecione',
  );
  $('printer-status').textContent = config.printer
    ? 'Perfis ativos disponíveis'
    : 'Nenhuma impressora configurada';
  scaleStatus(config.scaleStatus);
  $('raw-print').disabled = !config.printer;
  $('drawer').disabled =
    !config.printers.some((p) => p.active && p.drawer) || (!admin && !config.drawerCashier);
  $('read').disabled = !config.scale;
  if (admin) {
    profiles();
    $('stations').replaceChildren(
      ...[...new Set(snapshot.products.map((p) => p.station).filter((x) => x !== 'Nenhum'))].map(
        (x) => new Option(x),
      ),
    );
    if (!initialized) {
      fillScale();
      updateTransport();
      listQueues().catch(() => {});
      initialized = true;
    }
  }
  const tbody = $('jobs');
  tbody.replaceChildren();
  for (const j of jobs) {
    const tr = document.createElement('tr');
    tr.innerHTML =
      '<td>' +
      new Date(j.createdAt).toLocaleString('pt-BR') +
      '</td><td>' +
      escape(j.printerName) +
      '</td><td><b>' +
      escape(states[j.status] || j.status) +
      '</b>' +
      (j.error ? '<br><small>' + escape(j.error) + '</small>' : '') +
      '</td><td>' +
      j.attempts +
      '</td>';
    const a = document.createElement('td');
    if (admin && j.status === 'failed')
      a.append(
        button(
          'Reenviar',
          locked(async () => {
            await act('print.retry', { id: j.id });
            await refresh();
          }),
        ),
        button(
          'Descartar',
          locked(async () => {
            await act('print.resolve', { id: j.id, reason: 'Descartado antes do envio' });
            await refresh();
          }),
        ),
      );
    if (admin && j.status === 'uncertain') {
      a.append(
        button(
          'Reenviar',
          locked(async () => {
            if (
              !confirm(
                'Verifique se o documento ou acionamento já ocorreu. Confirma que deseja tentar novamente?',
              )
            )
              return;
            const reason = await promptDialog('Motivo do reenvio');
            if (reason?.trim()) await act('print.retry', { id: j.id, confirm: true, reason });
          }),
        ),
        button(
          'Encerrar',
          locked(async () => {
            const reason = await promptDialog('Motivo / conferência física');
            if (reason?.trim()) await act('print.resolve', { id: j.id, reason });
          }),
        ),
      );
    }
    tr.append(a);
    tbody.append(tr);
  }
}
$('printer-form').elements.purpose.onchange = updateTransport;
$('printer-form').elements.transport.onchange = () => {
  updateTransport();
  if ($('printer-form').elements.transport.value === 'windows') listQueues().catch(() => {});
};
$('new-printer').onclick = () => edit(null);
$('printer-form').onsubmit = locked(async (e) => {
  const f = e.target,
    v = Object.fromEntries(new FormData(f));
  await act('printer.save', {
    ...v,
    ...(editing ? { id: editing } : {}),
    port: Number(v.port || 9100),
    baud: Number(v.baud || 9600),
    auto: f.elements.auto.checked,
    active: f.elements.active.checked,
    drawer: f.elements.drawer.checked,
  });
  edit(null);
  await refresh();
  feedback('Impressora salva.');
});
$('list-ports').onclick = locked(async () => {
  const { ports } = await hardware('/ports');
  $('ports').replaceChildren(...ports.map((p) => new Option(p.manufacturer || p.path, p.path)));
  feedback(ports.length + ' porta(s) detectada(s).');
});
$('list-queues').onclick = locked(async () => {
  const queues = await listQueues();
  feedback(
    queues.length
      ? queues.length + ' impressora(s) encontrada(s) no Windows.'
      : 'Nenhuma impressora instalada no Windows. Instale o driver do fabricante e tente de novo.',
    !queues.length,
  );
});
$('detect-scale').onclick = locked(async () => {
  const out = $('detect-result');
  out.textContent = 'Procurando… pode levar até um minuto. Mantenha o produto no prato.';
  try {
    const r = await hardware('/scale/detect', {});
    if (!r.found) {
      out.textContent = r.ports
        ? 'Nenhuma balança respondeu em ' +
          r.ports +
          ' porta(s). Confira cabo, energia e se há peso no prato. Se a marca for outra, ajuste os campos abaixo.'
        : 'O Windows não mostra nenhuma porta COM livre. Confira o cabo ou o driver do adaptador USB.';
      return;
    }
    const weight = (r.grams / 1000).toLocaleString('pt-BR', { minimumFractionDigits: 3 });
    out.textContent = 'Encontrada em ' + r.config.path + ': ' + weight + ' kg.';
    const right = await confirmDialog('O visor da balança mostra ' + weight + ' kg?', {
      title: 'Balança encontrada',
      ok: 'Sim, usar esta',
      cancel: 'Não',
    });
    if (!right) {
      out.textContent =
        'Peso diferente do visor: ajuste o divisor ou o protocolo nos campos abaixo antes de vender por peso.';
      return;
    }
    const f = $('scale-form');
    for (const k of ['path', 'baud', 'protocol', 'divisor', 'dataBits', 'stopBits', 'parity'])
      f.elements[k].value = r.config[k];
    f.requestSubmit();
    out.textContent = 'Balança pronta. No caixa, produtos por quilo já leem o peso sozinhos.';
  } catch (e) {
    out.textContent = 'Não foi possível procurar: ' + e.message;
  }
});
$('scale-form').onsubmit = locked(async (e) => {
  const f = e.target,
    v = Object.fromEntries(new FormData(f));
  if (config.terminal) {
    const r = await fetch('/api/terminal/scale', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(v),
    });
    const saved = await r.json();
    if (!r.ok) throw Error(saved.error);
    await refresh();
    feedback(v.path ? 'Balança deste computador salva.' : 'Usando a balança do computador principal.');
    return;
  }
  await act('settings.save', {
    printerIp: config.printerIp || '',
    printerPort: config.printerPort || 9100,
    scalePort: v.path,
    scaleBaud: Number(v.baud),
  });
  await act('settings.peripherals', {
    protocol: v.protocol,
    divisor: Number(v.divisor),
    dataBits: Number(v.dataBits),
    stopBits: Number(v.stopBits),
    parity: v.parity,
    labelMode: v.labelMode,
    drawerPin: Number(v.drawerPin),
    drawerOn: Number(v.drawerOn),
    drawerOff: Number(v.drawerOff),
    drawerCashier: f.elements.drawerCashier.checked,
    drawerAuto: f.elements.drawerAuto.checked,
    reprintCashier: f.elements.reprintCashier.checked,
  });
  await hardware('/scale/disconnect', {});
  await refresh();
  feedback('Configuração salva.');
});
$('connect').onclick = locked(async () => {
  scaleStatus(await hardware('/scale/connect', {}));
  feedback('Balança conectada.');
});
$('disconnect').onclick = locked(async () => {
  scaleStatus(await hardware('/scale/disconnect', {}));
  feedback('Balança desconectada.');
});
$('diagnose').onclick = locked(async () => scaleStatus(await hardware('/scale/status')));
$('read').onclick = locked(async () => {
  const v = await hardware('/weight', {});
  $('weight').value = v.weight;
  $('weight-result').textContent = v.grams + ' g • estável';
  $('scale-raw').textContent = JSON.stringify(v.raw);
});
$('validate').onclick = () => {
  const x = $('weight').value.trim().replace(',', '.');
  $('weight-result').textContent =
    /^\d+(?:\.\d{1,3})?$/.test(x) && Number(x) > 0 && Number(x) <= 1000
      ? 'Peso válido: ' + x + ' kg'
      : 'Peso inválido';
};
const order = () => snapshot?.orders.find((o) => o.id === $('orders').value);
async function queue(reprint = false) {
  const o = order(),
    printerId = $('receipt-printer').value;
  if (!o || !printerId) throw Error('Selecione comanda e impressora');
  let reason = '';
  if (reprint) {
    reason = (await promptDialog('Motivo da reimpressão')) || '';
    if (!reason.trim()) return;
  }
  const j = await hardware('/print', { id: o.id, printerId, reprint, reason });
  feedback('Trabalho ' + j.id.slice(0, 8) + ' · ' + (states[j.status] || 'Na fila'));
}
$('raw-print').onclick = locked(() => queue());
$('reprint').onclick = locked(() => queue(true));
$('drawer').onclick = locked(openDrawer);
$('preview').onclick = locked(async () => {
  const o = order();
  if (!o) throw Error('Selecione comanda');
  await browserPrint(o.id);
});
$('label-form').onsubmit = (e) => {
  e.preventDefault();
  try {
    const p = snapshot.products.find((x) => x.code === $('label-product').value);
    if (!p) throw Error('Selecione produto');
    const v = new FormData(e.target);
    printLabels({
      name: p.name,
      code: p.code,
      lines: [money(p.price) + (p.saleUnit === 'kg' ? '/kg' : '')],
      width: Number(v.get('width')),
      height: Number(v.get('height')),
      copies: Number(v.get('copies')),
    });
  } catch (err) {
    feedback(err.message, true);
  }
};
livePage(refresh, () => !document.querySelector('input:focus,select:focus,textarea:focus'));
