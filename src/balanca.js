import { livePage, $, load, act, feedback, locked, money } from './ui.js';
import { createWeigher } from './balanca-model.js';
import { confirmDialog } from './dialogs.js';
const POLL_MS = 250;
let config,
  products = [],
  running = false,
  weigher = null,
  lastOrder = null;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const kilos = (grams) => (grams / 1000).toLocaleString('pt-BR', { minimumFractionDigits: 3 }) + ' kg';
async function api(path = '', data) {
  const r = await fetch('/api/station' + path, {
    cache: 'no-store',
    ...(data === undefined
      ? {}
      : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) }),
  });
  if (r.status === 401) {
    location.replace('/login.html');
    throw Error('Entre no POSPDV');
  }
  const v = await r.json().catch(() => ({}));
  if (!r.ok) throw Error(v.error || 'Falha no computador da balança');
  return v;
}
const product = () => products.find((p) => p.code === config.code);
function show(state, message, { grams = 0, total = '' } = {}) {
  $('station').dataset.state = state;
  if ($('station-message').textContent !== message) $('station-message').textContent = message;
  $('station-weight').textContent = grams ? kilos(grams) : '';
  $('station-total').textContent = total;
}
async function print(copy = false) {
  $('again').hidden = true;
  try {
    await api('/print', { id: lastOrder.id, copy });
    return true;
  } catch (e) {
    show('erro', 'Comanda ' + lastOrder.number + ': ' + e.message, { total: money(lastOrder.total) });
    $('again').hidden = false;
    return false;
  }
}
// A mesma chave vale até o lançamento ser confirmado: se a rede cair no meio, repetir não cobra duas vezes.
async function register(grams) {
  const key = crypto.randomUUID();
  const qty = grams / 1000;
  for (;;) {
    try {
      return await act('scale.order', { key, code: config.code, qty });
    } catch (e) {
      if (!running) throw e;
      show('erro', 'Aguarde, não retire o prato. ' + e.message, { grams });
      await wait(2000);
      if (!running) throw e;
    }
  }
}
const messages = {
  vazia: ['vazia', 'Coloque o prato na balança'],
  pesando: ['vazia', 'Pesando…'],
  retire: ['retire', 'Retire o prato'],
  excesso: ['erro', 'Peso acima do limite da balança'],
  'sem-sinal': ['vazia', 'Aguardando a balança…'],
};
async function loop() {
  let failed = false;
  while (running) {
    try {
      const step = weigher.push(await api('/live', {}), performance.now());
      if (!running) break;
      // Só quando a balança para de responder: com o prato em cima, liberar cobraria duas vezes.
      $('release').hidden = !step.silent;
      if (step.state === 'pronto') {
        const p = product();
        show('vazia', 'Lançando…', { grams: step.grams });
        lastOrder = await register(step.grams);
        $('station-last').textContent =
          'Última: comanda ' + lastOrder.number + ' · ' + kilos(step.grams) + ' · ' + money(lastOrder.total);
        const printed = await print();
        failed = !printed;
        if (printed)
          show('retire', 'Pegue o cupom ' + lastOrder.number + ' e retire o prato', {
            grams: step.grams,
            total: money(lastOrder.total || Math.round(p.price * (step.grams / 1000))),
          });
      } else if (step.state === 'vazia') {
        // O aviso de cupom que não saiu fica na tela até alguém resolver ou o próximo prato.
        if (!failed) show(...messages.vazia);
      } else if (step.state === 'retire' && lastOrder) {
        // Mantém a mensagem com o número do cupom enquanto o prato não sai.
      } else {
        if (step.state === 'pesando') failed = false;
        const [state, message] = messages[step.state];
        if (!failed)
          show(state, message, {
            grams: step.grams,
            total: step.grams ? money(Math.round(product().price * (step.grams / 1000))) : '',
          });
      }
    } catch (e) {
      if (running) show('erro', e.message);
      await wait(1500);
    }
    await wait(POLL_MS);
  }
}
$('start').onclick = locked(async () => {
  if (!product()) throw Error('Escolha e salve o produto vendido por quilo.');
  weigher = createWeigher({ min: config.min });
  lastOrder = null;
  running = true;
  $('station-last').textContent = '';
  $('again').hidden = true;
  $('station-product').textContent = product().name + ' · ' + money(product().price) + ' por kg';
  show(...messages.retire);
  $('station').hidden = false;
  document.documentElement.requestFullscreen?.().catch(() => {});
  void loop();
});
$('stop').onclick = async () => {
  if (
    !(await confirmDialog('A pesagem automática para neste computador.', {
      title: 'Encerrar?',
      ok: 'Encerrar',
    }))
  )
    return;
  running = false;
  $('station').hidden = true;
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
};
$('release').onclick = () => weigher.release();
$('again').onclick = async () => {
  if (await print()) show('retire', 'Pegue o cupom ' + lastOrder.number, { total: money(lastOrder.total) });
};
const form = $('form');
function fill() {
  const f = form.elements;
  f.code.replaceChildren(
    new Option('Selecione', ''),
    ...products.map((p) => new Option(p.name + ' · ' + money(p.price) + '/kg', p.code)),
  );
  f.code.value = product() ? config.code : '';
  f.min.value = config.min;
  f.lines.value = config.lines.join('\n');
  f.paper.value = config.printer?.paper || '80mm';
  queues([]);
}
function queues(names) {
  const saved = config.printer?.queue;
  const list = [...new Set([...(saved ? [saved] : []), ...names])];
  form.elements.queue.replaceChildren(
    new Option(config.defaultPrinter ? 'Impressora do caixa' : 'Selecione', ''),
    ...list.map((n) => new Option(n, n)),
  );
  form.elements.queue.value = saved || '';
}
async function save() {
  const f = form.elements;
  await api('', {
    code: f.code.value,
    min: Number(f.min.value),
    lines: f.lines.value.split('\n'),
    printer: f.queue.value ? { transport: 'windows', queue: f.queue.value, paper: f.paper.value } : null,
  });
  await refresh();
}
form.onsubmit = locked(async (e) => {
  e.preventDefault();
  await save();
  feedback('Configuração salva neste computador.');
});
$('test').onclick = locked(async () => {
  if (!form.reportValidity()) return;
  await save();
  await api('/test', {});
  feedback('Cupom de teste enviado. Confira o papel.');
});
let filled = false;
async function refresh() {
  const s = await load();
  products = s.products.filter((p) => p.active && p.saleUnit === 'kg' && !p.groups?.some((g) => g.min));
  if (running) return;
  config = await api();
  $('scale-missing').hidden = config.scale;
  $('start').disabled = !config.scale || !product();
  const admin = s.actor?.role === 'admin';
  $('setup').hidden = !admin;
  if (!admin || filled) return;
  filled = true;
  fill();
  if (!products.length)
    feedback('Cadastre em Produtos e combos um produto com a unidade de venda Quilo (kg).', true);
  try {
    queues((await api('/queues')).queues.map((q) => q.name || q));
  } catch (e) {
    feedback('Impressoras: ' + e.message, true);
  }
}
livePage(refresh);
