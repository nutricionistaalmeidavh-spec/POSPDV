import { startLive } from './realtime.js';
import { state, stateRevision, command, escape } from './api.js';
import { paginate } from './kds-model.js';
import { patchHTML, syncOptions, setText } from './dom-patch.js';
const $ = (id) => document.getElementById(id);
const cols = {
  received: ['rec', 'Recebido', 'Há', 'Iniciar preparo'],
  preparing: ['pre', 'Em preparo', 'Em preparo há', 'Marcar como pronto'],
  ready: ['pro', 'Pronto', 'Pronto há', 'Entregar / Servir'],
  overdue: ['atr', 'Atrasado', 'Em preparo há', 'Priorizar agora'],
};
const mmss = (s) => String(Math.floor(s / 60)).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0');
let snapshot = null,
  busy = false,
  filter = '',
  listMode = false,
  receivedAt = 0,
  liveMode = 'fallback';
let ticketsById = new Map();
const pages = { received: 0, preparing: 0, ready: 0, overdue: 0 };
function elapsed(t) {
  return t.elapsed + Math.max(0, Math.floor((performance.now() - receivedAt) / 1000));
}
function column(t) {
  return t.status === 'preparing' && elapsed(t) >= 360 ? 'overdue' : t.column;
}
function render() {
  if (!snapshot) return;
  const tickets = snapshot.board.filter((t) => !filter || t.station === filter);
  $('board').style.gridTemplateColumns = listMode ? '1fr' : '';
  patchHTML(
    $('board'),
    Object.entries(cols)
      .map(([key, [css, name, label, action]]) => {
        const all = tickets.filter((t) => column(t) === key);
        const view = paginate(all, pages[key]);
        pages[key] = view.page;
        const rows = view.rows;
        setText($('n-' + css), all.length);
        return (
          '<section class="col c-' +
          css +
          '"><h2>' +
          name +
          '<span>' +
          all.length +
          '</span></h2><div class="list">' +
          (rows.length ? '' : '<p class="vazio">Nenhum pedido</p>') +
          rows
            .map(
              (t) =>
                '<article class="ped" data-ticket="' +
                escape(t.id) +
                '" data-column="' +
                key +
                '"><div class="ped-h"><b>#' +
                t.number +
                '</b><span>' +
                escape(t.local) +
                ' • ' +
                escape(t.station) +
                '</span></div><div class="tempo">' +
                label +
                ' <b>' +
                mmss(elapsed(t)) +
                '</b>' +
                (t.priority ? ' • Prioritário' : '') +
                '</div>' +
                t.items
                  .map(
                    (i) =>
                      '<div class="it"><b>' +
                      i.qty +
                      '×</b> ' +
                      escape(i.name) +
                      (i.options.length ? ' + ' + escape(i.options.join(', ')) : '') +
                      (i.notes ? '<br><small>' + escape(i.notes) + '</small>' : '') +
                      '</div>',
                  )
                  .join('') +
                '<button class="act" data-id="' +
                escape(t.id) +
                '" data-action="' +
                (key === 'overdue' ? 'priority' : 'advance') +
                '" data-expected="' +
                escape(t.status) +
                '">' +
                action +
                '</button>' +
                (key === 'overdue'
                  ? '<button class="act" data-id="' +
                    escape(t.id) +
                    '" data-action="advance" data-expected="preparing">Marcar como pronto</button>'
                  : '') +
                '</article>',
            )
            .join('') +
          '</div>' +
          (view.pages > 1
            ? '<nav class="pager" aria-label="Páginas de ' +
              name +
              '"><button type="button" data-page-col="' +
              key +
              '" data-page="' +
              (view.page - 1) +
              '"' +
              (view.page === 0 ? ' disabled' : '') +
              ' aria-label="Página anterior">‹ Anterior</button><span aria-live="polite">' +
              view.from +
              '–' +
              view.to +
              ' de ' +
              view.total +
              '</span><button type="button" data-page-col="' +
              key +
              '" data-page="' +
              (view.page + 1) +
              '"' +
              (view.page === view.pages - 1 ? ' disabled' : '') +
              ' aria-label="Próxima página">Próxima ›</button></nav>'
            : '') +
          '</section>'
        );
      })
      .join(''),
  );
  const done = snapshot.tickets.filter((t) => Number.isFinite(t.prepMs));
  $('media').textContent = done.length
    ? mmss(Math.round(done.reduce((s, t) => s + t.prepMs, 0) / done.length / 1000))
    : '—';
}
async function refresh(force = false) {
  if (busy) return;
  busy = true;
  try {
    snapshot = await state('kitchen', force);
    receivedAt = performance.now();
    ticketsById = new Map(snapshot.board.map((t) => [t.id, t]));
    const select = document.querySelector('select[aria-label="Setor"]');
    const stations = [
      ...new Set(
        [...snapshot.products.map((p) => p.station), ...snapshot.tickets.map((t) => t.station)].filter(
          (x) => x !== 'Nenhum',
        ),
      ),
    ];
    if (!stations.includes(filter)) filter = '';
    syncOptions(select, [['', 'Todos os setores'], ...stations.map((s) => [s, s])], filter);
    render();
    $('kds-status').textContent = liveMode === 'live' ? 'Tempo real' : 'Modo alternativo';
  } catch (e) {
    $('kds-status').textContent = e.message;
    throw e;
  } finally {
    busy = false;
  }
}
$('board').addEventListener('click', async (e) => {
  const pager = e.target.closest('button[data-page-col]');
  if (pager) {
    pages[pager.dataset.pageCol] = Number(pager.dataset.page);
    render();
    return;
  }
  const b = e.target.closest('button[data-id]');
  if (!b || busy) return;
  busy = true;
  try {
    await command(b.dataset.action === 'priority' ? 'kds.prioritize' : 'kds.advance', {
      id: b.dataset.id,
      expected: b.dataset.expected,
    });
  } catch (err) {
    alert(err.message);
  } finally {
    busy = false;
    refresh().catch(() => {});
  }
});
document.querySelector('select[aria-label="Setor"]').onchange = (e) => {
  filter = e.target.value;
  for (const key of Object.keys(pages)) pages[key] = 0;
  render();
};
document.querySelectorAll('.seg button').forEach(
  (b, i) =>
    (b.onclick = () => {
      listMode = !!i;
      document.querySelectorAll('.seg button').forEach((x, j) => x.classList.toggle('on', i === j));
      render();
    }),
);
startLive({
  refresh,
  interests: ['orders', 'tickets', 'tables', 'products'],
  snapshotRevision: stateRevision,
  canRefresh: () => !busy,
  status: (s) => {
    liveMode = s;
    $('kds-status').textContent = s === 'live' ? 'Tempo real' : 'Reconectando…';
  },
});
// The countdown is local: no HTTP requests while the socket is healthy.
setInterval(() => {
  if (!snapshot) return;
  const nodes = $('board').querySelectorAll('[data-ticket]');
  for (const node of nodes) {
    const t = ticketsById.get(node.dataset.ticket);
    if (!t) continue;
    if (column(t) !== node.dataset.column) {
      render();
      return;
    }
    const timer = node.querySelector('.tempo b');
    if (timer) setText(timer, mmss(elapsed(t)));
  }
}, 1000);
