export async function state() {
  const r = await fetch('/api/state', { cache: 'no-store' });
  if (r.status === 401) {
    location.replace('/login.html');
    throw Error('Sessão encerrada');
  }
  if (!r.ok) throw Error('Servidor local indisponível');
  return r.json();
}
export async function command(action, data = {}) {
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
  if (!r.ok) throw Error(v.error || 'Falha na operação');
  return v.result;
}
export const money = (n) => (n / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
export const escape = (s) =>
  String(s).replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  );
