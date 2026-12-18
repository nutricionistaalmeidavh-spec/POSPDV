import { openExternal } from './platform.js';
import { createNotices } from './notice-ui.js';

// O caixa abre direto na venda. Por isso o popup só aparece nas telas de gestão; nas demais fica o ícone.
const POPUP_PAGES = new Set(['financeiro.html', 'relatorios.html', 'configuracoes.html']);

async function call(path = '', data) {
  const r = await fetch('/api/announcements' + path, {
    method: data ? 'POST' : 'GET',
    headers: data ? { 'Content-Type': 'application/json' } : {},
    body: data ? JSON.stringify(data) : undefined,
  });
  if (!r.ok) throw Error('Avisos indisponíveis');
  return r.json();
}

export async function installAnnouncements() {
  const bar = document.querySelector('.app .top, .shell .topbar');
  if (!bar || bar.querySelector('.notice-host')) return;
  const status = await fetch('/api/auth/status').then((r) => r.json());
  if (!status.user) return;
  const css = document.createElement('link');
  css.rel = 'stylesheet';
  css.href = 'notice-ui.css';
  document.head.append(css);
  const host = document.createElement('span');
  host.className = 'notice-host';
  const settings = bar.querySelector(':scope > [aria-label="Configurações"]');
  if (settings) settings.before(host);
  else bar.append(host);
  const page = location.pathname.split('/').pop();
  createNotices({
    host,
    manager: () => status.user.role === 'admin',
    canPopup: () =>
      POPUP_PAGES.has(page) &&
      !document.querySelector(
        'dialog[open], [aria-modal="true"], .ob-panel:not([hidden]), .ob-welcome:not([hidden])',
      ),
    onError: (message) => {
      const feedback = document.getElementById('feedback');
      if (!feedback) return;
      feedback.hidden = false;
      feedback.textContent = message;
    },
    bridge: {
      state: () => call(),
      read: (ids) => call('/read', { ids }),
      popupShown: (id) => call('/popup', { id }),
      dismiss: (id) => call('/dismiss', { id }),
      setOffers: (enabled) => call('/offers', { enabled }),
      interest: async (id) => {
        const next = await call('/interest', { id });
        await openExternal(next.url);
        return next;
      },
    },
  });
}
