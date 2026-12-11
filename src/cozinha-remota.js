import { offerPairing } from './pairing.js';
import { startLive } from './realtime.js';
import { escape, responseRevision } from './api.js';
import { snapshotClient } from './entity-sync.js';
import { patchHTML, setText } from './dom-patch.js';
const $ = (id) => document.getElementById(id);
let token = sessionStorage.getItem('pospdv-kitchen') || '',
  live,
  snapshot,
  receivedAt = 0,
  busy = false;
let snapshotRevision = null;
const client = snapshotClient();
let ticketsById = new Map();
const labels = { received: 'Recebido', preparing: 'Em preparo', ready: 'Pronto', overdue: 'Atrasado' },
  next = {
    received: 'Iniciar preparo',
    preparing: 'Marcar pronto',
    ready: 'Entregar / servir',
    overdue: 'Marcar pronto',
  };
function status(s) {
  $('status').textContent =
    s === 'live' ? 'Tempo real' : s === 'unauthorized' ? 'Credencial inválida' : 'Reconectando';
  if (s === 'unauthorized') logout();
}
function logout() {
  live?.stop();
  live = null;
  token = '';
  client.reset();
  snapshotRevision = null;
  sessionStorage.removeItem('pospdv-kitchen');
  $('login').hidden = false;
  $('board').hidden = true;
  $('logout').hidden = true;
}
async function api(path, data) {
  const res = await fetch('/api/kitchen/' + path, {
    method: data ? 'POST' : 'GET',
    headers: { Authorization: 'Bearer ' + token, ...(data ? { 'Content-Type': 'application/json' } : {}) },
    ...(data ? { body: JSON.stringify(data) } : {}),
  });
  const j = await res.json();
  if (res.status === 401) logout();
  if (!res.ok) throw Error(j.error);
  if (path === 'state') snapshotRevision = responseRevision(res);
  return j;
}
async function refresh(force = false) {
  const current = token;
  const { response, value: s } = await client.read(
    '/api/kitchen/state',
    { Authorization: 'Bearer ' + current },
    force,
  );
  if (current !== token) return;
  if (!response.ok) {
    if (response.status === 401) logout();
    throw Error(s.error);
  }
  snapshotRevision = responseRevision(response);
  if (current !== token) return;
  snapshot = s;
  ticketsById = new Map(s.board.map((t) => [t.id, t]));
  receivedAt = performance.now();
  $('login').hidden = true;
  $('board').hidden = false;
  $('logout').hidden = false;
  render();
}
const elapsed = (t) => t.elapsed + Math.floor((performance.now() - receivedAt) / 1000),
  col = (t) => (t.status === 'preparing' && elapsed(t) >= 360 ? 'overdue' : t.column);
function render() {
  if (!snapshot || $('board').hidden) return;
  patchHTML(
    $('board'),
    Object.entries(labels)
      .map(
        ([key, label]) =>
          '<section class="panel"><h2>' +
          label +
          '</h2>' +
          snapshot.board
            .filter((t) => col(t) === key)
            .map(
              (t) =>
                '<article class="group" data-ticket="' +
                escape(t.id) +
                '" data-column="' +
                key +
                '"><h3>#' +
                t.number +
                ' · ' +
                escape(t.station) +
                '</h3><p>' +
                escape(t.local) +
                ' · <span class="timer">' +
                elapsed(t) +
                '</span>s</p>' +
                t.items
                  .map(
                    (i) =>
                      '<div class="detail-line">' +
                      i.qty +
                      '× ' +
                      escape(i.name) +
                      ' ' +
                      escape(i.options.join(', ')) +
                      ' ' +
                      escape(i.notes || '') +
                      '</div>',
                  )
                  .join('') +
                '<button class="btn primary" data-id="' +
                escape(t.id) +
                '" data-expected="' +
                escape(t.status) +
                '">' +
                next[key] +
                '</button></article>',
            )
            .join('') +
          '</section>',
      )
      .join(''),
  );
}
function connect() {
  live?.stop();
  live = startLive({
    token,
    role: 'kitchen',
    refresh,
    interests: ['orders', 'tickets', 'tables', 'products'],
    snapshotRevision: () => snapshotRevision,
    canRefresh: () => !!token && !busy,
    status,
  });
}
$('login-form').onsubmit = async (e) => {
  e.preventDefault();
  token = new FormData(e.target).get('token').trim();
  try {
    await refresh();
    sessionStorage.setItem('pospdv-kitchen', token);
    connect();
    e.target.reset();
  } catch (err) {
    $('status').textContent = err.message;
  }
};
$('logout').onclick = logout;
$('board').onclick = async (e) => {
  const b = e.target.closest('[data-id]');
  if (!b || busy) return;
  busy = true;
  try {
    await api('command', { action: 'kds.advance', data: { id: b.dataset.id, expected: b.dataset.expected } });
    await refresh();
  } catch (err) {
    $('status').textContent = err.message;
  } finally {
    busy = false;
  }
};
setInterval(() => {
  if (!snapshot) return;
  for (const n of $('board').querySelectorAll('[data-ticket]')) {
    const t = ticketsById.get(n.dataset.ticket);
    if (!t) continue;
    if (col(t) !== n.dataset.column) {
      render();
      break;
    }
    setText(n.querySelector('.timer'), elapsed(t));
  }
}, 1000);
if (token) connect();

offerPairing('kitchen');
