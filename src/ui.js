import { setText, setFlag } from './dom-patch.js';
import { startLive } from './realtime.js';
import { state, stateRevision, command, money, escape } from './api.js';
export const $ = (id) => document.getElementById(id);
export { money, escape };
export function feedback(message, error = false) {
  const dialog = document.querySelector('dialog[open]');
  let el = dialog?.querySelector('.dialog-feedback');
  if (dialog && !el) {
    el = document.createElement('p');
    el.className = 'dialog-feedback';
    el.setAttribute('role', 'alert');
    dialog.prepend(el);
  }
  el = el || $('feedback');
  el.hidden = false;
  el.textContent = message;
  el.classList.toggle('error', error);
}
let activeOperations = 0,
  liveMode = 'fallback';
const statusText = () => (liveMode === 'live' ? 'Conectado • tempo real' : 'Conectado • modo alternativo');
export async function load(scope = '', force = false) {
  try {
    const s = await state(scope, force);
    if (s.actor?.role !== 'admin') {
      for (const a of document.querySelectorAll('.side a'))
        if (
          [
            'catalogo.html',
            'estoque.html',
            'fichas.html',
            'lotes.html',
            'relatorios.html',
            'configuracoes.html',
            'garcom.html',
          ].includes(a.getAttribute('href')) &&
          !(a.getAttribute('href') === 'catalogo.html' && s.actor.catalogAllowed) &&
          !(s.actor.role === 'manager' && a.getAttribute('href') === 'relatorios.html')
        )
          setFlag(a, 'hidden', true);
    }
    setText($('connection'), statusText());
    if (s.actor?.role === 'admin') certificateBanner();
    return s;
  } catch (e) {
    setText($('connection'), 'Sem conexão');
    throw e;
  }
}
export async function act(name, data) {
  return command(name, data);
}
export function metric(label, value, hot = false) {
  return (
    '<div class="metric' +
    (hot ? ' hot' : '') +
    '"><span>' +
    escape(label) +
    '</span><strong>' +
    escape(value) +
    '</strong></div>'
  );
}
export function openCash(id) {
  sessionStorage.setItem('pospdv-order', id);
  location.href = 'index.html';
}
export function button(label, handler, style = '') {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'btn ' + style;
  b.textContent = label;
  b.onclick = handler;
  return b;
}
export function locked(fn) {
  let busy = false;
  return async (...args) => {
    if (args[0]?.type === 'submit') args[0].preventDefault();
    if (busy) return;
    busy = true;
    activeOperations++;
    try {
      await fn(...args);
    } catch (e) {
      feedback(e.message, true);
    } finally {
      busy = false;
      activeOperations--;
    }
  };
}

export function livePage(refresh, extra = () => true, interests = null, snapshotRevision = stateRevision) {
  return startLive({
    refresh,
    interests,
    snapshotRevision,
    canRefresh: () => activeOperations === 0 && !document.querySelector('dialog[open]') && extra(),
    status: (s) => {
      liveMode = s;
      setText($('connection'), s === 'live' ? 'Conectado • tempo real' : 'Reconectando…');
    },
  });
}

// Aviso global ao administrador quando o certificado da rede local está vencendo ou vencido.
let certificateCheckedAt = 0;
let certificatePending = false;
async function certificateBanner() {
  if (certificatePending || Date.now() - certificateCheckedAt < 60000) return;
  certificatePending = true;
  try {
    const r = await fetch('/api/lan');
    if (!r.ok) return;
    certificateCheckedAt = Date.now();
    const c = await r.json(),
      cert = c.certificate;
    const existing = document.getElementById('cert-banner');
    if (!c.enabled || !cert || !(cert.expired || cert.expiringSoon)) {
      existing?.remove();
      return;
    }
    const b = existing || document.createElement('a');
    b.id = 'cert-banner';
    b.href = 'configuracoes.html';
    b.setAttribute('role', 'alert');
    b.style.cssText =
      'display:block;padding:10px 16px;background:#fdeee2;color:#8a3a06;font-weight:600;text-decoration:none;border-bottom:1px solid #f3c7a5';
    b.textContent = cert.expired
      ? 'Certificado da rede local VENCIDO: tablets e telas da cozinha não conectam. Clique para renovar.'
      : 'Certificado da rede local vence em ' + cert.daysLeft + ' dias. Clique para renovar.';
    if (!existing) document.body.prepend(b);
  } catch {
  } finally {
    certificatePending = false;
  }
}
