import { snapshotClient } from './entity-sync.js';
const snapshots = new Map();
const catalogSnapshots = new Map();
export async function queryProducts(
  { q = '', page = 0, type = 'all', active = false, codes, exclude = '', cost = false } = {},
  token = null,
) {
  const params = new URLSearchParams({
    q,
    page: String(page),
    type,
    active: active ? '1' : '0',
    exclude,
    cost: cost ? '1' : '0',
  });
  for (const code of codes || []) params.append('code', code);
  if (codes && !codes.length) return { products: [], total: 0, page: 0 };
  const path = (token ? '/api/waiter/products?' : '/api/products?') + params;
  const headers = token ? { Authorization: 'Bearer ' + token } : {};
  let response, value;
  if (codes) {
    response = await fetch(path, { cache: 'no-store', headers });
    value = await response.json();
  } else {
    const key = (token || '') + ':' + path;
    if (!catalogSnapshots.has(key)) {
      if (catalogSnapshots.size >= 8) catalogSnapshots.delete(catalogSnapshots.keys().next().value);
      catalogSnapshots.set(key, snapshotClient());
    }
    ({ response, value } = await catalogSnapshots.get(key).read(path, headers));
  }
  if (!response.ok) throw Error(value.error || 'Falha na consulta de produtos');
  return value;
}
let latestStateRevision = null;
let latestCommandRevision = null;
let commandSequence = 0;
export const commandStatus = () => ({ sequence: commandSequence, revision: latestCommandRevision });
export const stateRevision = () => latestStateRevision;
export function responseRevision(response) {
  const value = response.headers.get('X-POSPDV-Revision');
  return value !== null && Number.isSafeInteger(Number(value)) ? Number(value) : null;
}
export async function state(scope = '', force = false) {
  const path = '/api/state' + (scope ? '?' + new URLSearchParams({ scope }) : '');
  const compact = !!scope;
  if (compact && !snapshots.has(scope)) snapshots.set(scope, snapshotClient());
  const result = compact ? await snapshots.get(scope).read(path, {}, force) : null;
  const r = result?.response || (await fetch(path, { cache: 'no-store' }));
  if (r.status === 401) {
    location.replace('/login.html');
    throw Error('Sessão encerrada');
  }
  const value = result ? result.value : await r.json();
  if (r.status === 403 && value.code === 'LICENSE_REQUIRED') {
    location.replace('/login.html');
    throw Error('Ative sua licença');
  }
  if (!r.ok) throw Error(value.error || 'Servidor local indisponível');
  latestStateRevision = responseRevision(r);
  return value;
}
// Busca de comandas no servidor (paginada e indexada), sem depender do estado completo.
export async function searchOrders({ q = '', status = 'all', limit = 30, before = null } = {}) {
  const u = new URLSearchParams({ q, status, limit: String(limit) });
  if (before != null) u.set('before', String(before));
  const r = await fetch('/api/orders?' + u, { cache: 'no-store' });
  if (r.status === 401) {
    location.replace('/login.html');
    throw Error('Sessão encerrada');
  }
  if (!r.ok) throw Error((await r.json().catch(() => ({}))).error || 'Falha na busca');
  return r.json();
}
// Pede login e senha de um administrador num diálogo próprio (senha mascarada).
function askApproval(reason) {
  return new Promise((resolve) => {
    const d = document.createElement('dialog');
    d.className = 'approval-dialog';
    d.innerHTML =
      '<form method="dialog"><h2>Aprovação do administrador</h2><p></p>' +
      '<label class="field">Login<input name="username" required autocomplete="off" /></label>' +
      '<label class="field">Senha<input name="password" type="password" required autocomplete="off" /></label>' +
      '<div class="formrow"><button value="cancel" class="btn" formnovalidate>Cancelar</button>' +
      '<button value="ok" class="btn primary">Aprovar</button></div></form>';
    d.querySelector('p').textContent = reason;
    document.body.append(d);
    d.addEventListener('close', () => {
      const f = d.querySelector('form');
      const ok = d.returnValue === 'ok';
      const v = ok ? { username: f.username.value, password: f.password.value } : null;
      d.remove();
      resolve(v);
    });
    d.showModal();
  });
}
export async function command(action, data = {}) {
  for (;;) {
    const r = await fetch('/api/command', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action, data }),
    });
    if (r.status === 401) {
      location.replace('/login.html');
      throw Error('Sessão encerrada');
    }
    const v = await r.json();
    if (r.status === 403 && v.code === 'LICENSE_REQUIRED') {
      location.replace('/login.html');
      throw Error('Ative sua licença');
    }
    if (r.status === 403 && v.approval) {
      if (data.approval) alert(v.error);
      const approval = await askApproval(v.error);
      if (!approval) throw Error('Operação não aprovada');
      data = { ...data, approval };
      continue;
    }
    if (!r.ok) throw Error(v.error || 'Falha na operação');
    latestCommandRevision = responseRevision(r);
    commandSequence++;
    return v.result;
  }
}
export const money = (n) => (n / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
export const escape = (s) =>
  String(s).replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  );
