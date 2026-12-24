import { toast } from './toast.js';

export async function state({ compact = false } = {}) {
  const r = await fetch('/api/state' + (compact ? '?view=pos' : ''), { cache: 'no-store' });
  if (r.status === 401) {
    location.replace('/login.html');
    throw Error('Sessão encerrada');
  }
  const value = await r.json();
  if (r.status === 403 && value.code === 'LICENSE_REQUIRED') {
    location.replace('/login.html');
    throw Error('Ative sua licença');
  }
  if (!r.ok) throw Error(value.error || 'Servidor local indisponível');
  return value;
}
export async function searchProducts({
  q = '',
  codes = [],
  limit = 20,
  browse = false,
  offset = 0,
  section = '',
  sections = false,
  background = false,
} = {}) {
  const params = new URLSearchParams({ q, limit: String(limit) });
  if (codes.length) params.set('codes', codes.join(','));
  if (browse) params.set('browse', '1');
  if (offset) params.set('offset', String(offset));
  if (section) params.set('section', section);
  if (sections) params.set('sections', '1');
  const r = await fetch('/api/products?' + params, { cache: 'no-store' });
  if (r.status === 401 && !background) {
    location.replace('/login.html');
    throw Error('Sessão encerrada');
  }
  if (!r.ok) throw Error((await r.json().catch(() => ({}))).error || 'Falha na busca de produtos');
  return r.json();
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
      if (data.approval) toast(v.error, { error: true });
      const approval = await askApproval(v.error);
      if (!approval) throw Error('Operação não aprovada');
      data = { ...data, approval };
      continue;
    }
    if (!r.ok) throw Error(v.error || 'Falha na operação');
    return v.result;
  }
}
export const money = (n) => (n / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
export const escape = (s) =>
  String(s).replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  );
