import { preferences } from './platform.js';
import { installTabs } from './tabs.js';
const routes = {
  'index.html': 'M3 3h2l3 13h11l2-9H6 M9 21h.01 M18 21h.01',
  'catalogo.html': 'M3 7l9-5 9 5v10l-9 5-9-5z M3 7l9 5 9-5 M12 12v10',
  'mesas.html': 'M3 9h18 M5 9v12 M19 9v12 M7 5h10v4',
  'comandas.html': 'M8 4H5v17h14V4h-3 M8 2h8v5H8z M8 12h8 M8 16h8',
  'kds.html': 'M6 12a4 4 0 1 1 2-7 4 4 0 0 1 8 0 4 4 0 1 1 2 7v8H6z M6 16h12',
  'estoque.html': 'M3 3h8v8H3z M13 3h8v8h-8z M3 13h8v8H3z M13 13h8v8h-8z',
  'fichas.html': 'M4 3h13a3 3 0 0 1 3 3v15H6a2 2 0 0 1-2-2z M8 7h8 M8 11h8 M8 15h5',
  'lotes.html': 'M4 5h16v16H4z M4 9h16 M8 2v6 M16 2v6 M12 12v4l3 2',
  'delivery.html': 'M3 5h12v13H3z M15 9h4l3 5v4h-7 M7 21h.01 M18 21h.01',
  'garcom.html':
    'M16 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2 M10 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8 M20 21v-2a4 4 0 0 0-3-4',
  'financeiro.html': 'M3 5h18v15H3z M3 10h18 M15 15h3',
  'relatorios.html': 'M4 3v18h17 M8 16v-5 M13 16V7 M18 16V4',
  'balanca.html': 'M4 6h16 M6 6l1 4h10l1-4 M5 10h14v11H5z M12 13v3 M9 18h6',
  'equipamentos.html': 'M6 8V3h12v5 M6 17H3V8h18v9h-3 M6 13h12v8H6z',
  'configuracoes.html':
    'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8 M12 2v3 M12 19v3 M2 12h3 M19 12h3 M5 5l2 2 M17 17l2 2 M5 19l2-2 M17 7l2-2',
};
const read = (key) => {
  try {
    return preferences.getItem(key);
  } catch {
    return null;
  }
};
const save = (key, value) => {
  try {
    preferences.setItem(key, value);
  } catch {}
};
function icon(path) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.8');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  const p = document.createElementNS(svg.namespaceURI, 'path');
  p.setAttribute('d', path);
  svg.append(p);
  return svg;
}
function sidebar() {
  const side = document.querySelector('.shell .side');
  const menu = document.querySelector('.app #menu');
  const nav = side || menu;
  if (!nav) return;
  const parent = side ? side.closest('.shell') : menu.closest('.app');
  const current = location.pathname.split('/').pop() || 'index.html';
  if (side && !side.querySelector('[href="lotes.html"]') && side.querySelector('[href="estoque.html"]')) {
    const a = document.createElement('a');
    a.href = 'lotes.html';
    a.textContent = 'Lotes e validade';
    side.querySelector('[href="estoque.html"]').after(a);
    if (current !== 'lotes.html') {
      fetch('/api/auth/status')
        .then((r) => r.json())
        .then((s) => {
          if (s.user?.role === 'cashier') a.hidden = true;
        })
        .catch(() => {});
    }
  }
  for (const a of nav.querySelectorAll('a')) {
    const label = a.textContent.trim();
    const href = a.getAttribute('href');
    const text = document.createElement('span');
    text.className = 'nav-label';
    text.textContent = label;
    a.replaceChildren(icon(routes[href] || routes['comandas.html']), text);
    a.title = label;
    a.setAttribute('aria-label', label);
    if (href === current) {
      a.classList.add('on');
      a.setAttribute('aria-current', 'page');
    }
  }
  const key = 'pospdv-sidebar-collapsed';
  const toggle = document.createElement('button');
  toggle.type = 'button';
  toggle.className = 'sidebar-toggle';
  const update = (closed) => {
    parent.classList.toggle('sidebar-collapsed', closed);
    toggle.replaceChildren(icon(closed ? 'M9 5l7 7-7 7' : 'M15 5l-7 7 7 7'));
    toggle.setAttribute('aria-label', closed ? 'Expandir menu lateral' : 'Recolher menu lateral');
    toggle.setAttribute('aria-expanded', String(!closed));
    toggle.title = toggle.getAttribute('aria-label');
    save(key, closed ? '1' : '0');
  };
  if (side) {
    nav.prepend(toggle);
    nav.setAttribute('aria-label', 'Menu lateral');
  } else {
    const permanent = document.createElement('nav');
    permanent.className = 'pdv-sidebar';
    permanent.setAttribute('aria-label', 'Menu lateral');
    permanent.append(toggle);
    for (const a of menu.querySelectorAll('a')) permanent.append(a.cloneNode(true));
    parent.append(permanent);
    const sync = () => {
      for (const a of permanent.querySelectorAll('a')) {
        a.hidden = menu.querySelector('[href="' + a.getAttribute('href') + '"]').hidden;
      }
    };
    new MutationObserver(sync).observe(menu, {
      attributes: true,
      subtree: true,
      attributeFilter: ['hidden'],
    });
    sync();
  }
  toggle.addEventListener('click', () => update(!parent.classList.contains('sidebar-collapsed')));
  update(read(key) === '1' || (read(key) === null && innerWidth < 1150));
  fetch('/api/auth/status')
    .then((r) => r.json())
    .then((s) => {
      if (s.user?.role !== 'cashier') return;
      const allowed = new Set([
        'index.html',
        'mesas.html',
        'comandas.html',
        'kds.html',
        'delivery.html',
        'equipamentos.html',
        'balanca.html',
        'financeiro.html',
      ]);
      for (const a of parent.querySelectorAll('.side a, #menu a, .pdv-sidebar a'))
        if (!allowed.has(a.getAttribute('href'))) a.hidden = true;
    })
    .catch(() => {});
  document.addEventListener('keydown', (e) => {
    if (e.altKey && e.key.toLowerCase() === 'm') {
      e.preventDefault();
      toggle.click();
    }
  });
}

let helpIndex = 0;
function help(text) {
  const wrapper = document.createElement('span');
  wrapper.className = 'context-help';
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'help-trigger';
  button.textContent = '?';
  button.setAttribute('aria-label', 'Ajuda contextual');
  const tip = document.createElement('span');
  tip.id = 'help-card-' + ++helpIndex;
  tip.className = 'help-card';
  tip.setAttribute('role', 'tooltip');
  tip.textContent = text;
  tip.hidden = true;
  button.setAttribute('aria-describedby', tip.id);
  button.setAttribute('aria-expanded', 'false');
  let pinned = false;
  const show = () => {
    tip.hidden = false;
    button.setAttribute('aria-expanded', 'true');
    const r = button.getBoundingClientRect();
    const w = Math.min(310, innerWidth - 24);
    tip.style.width = w + 'px';
    tip.style.left = Math.max(12, Math.min(r.left, innerWidth - w - 12)) + 'px';
    tip.style.top =
      Math.max(
        8,
        r.bottom + 7 + tip.offsetHeight > innerHeight ? r.top - tip.offsetHeight - 7 : r.bottom + 7,
      ) + 'px';
  };
  const hide = () => {
    pinned = false;
    tip.hidden = true;
    button.setAttribute('aria-expanded', 'false');
  };
  button.addEventListener('mouseenter', show);
  button.addEventListener('mouseleave', () => {
    if (!pinned) hide();
  });
  button.addEventListener('focus', show);
  button.addEventListener('blur', () => {
    if (!pinned) hide();
  });
  button.addEventListener('click', () => {
    if (pinned) hide();
    else {
      pinned = true;
      show();
    }
  });
  document.addEventListener('pointerdown', (e) => {
    if (!wrapper.contains(e.target)) hide();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') hide();
  });
  wrapper.append(button, tip);
  return wrapper;
}
function contextualHelp() {
  const candidates = document.querySelectorAll(
    '.page-head p, .head p, p.muted, #login > p, p.hint, .panel > p:not([id])',
  );
  for (const p of candidates) {
    if (
      p.id ||
      p.hidden ||
      p.querySelector('a,button,input,select') ||
      p.closest('#cert-alert,#restore-form,dialog,[role="alert"]')
    )
      continue;
    const text = p.textContent.trim().replace(/\s+/g, ' ');
    if (!text || /atenção|vencid|nunca|não abra|substitu|restaura|irreversível|obrigatóri/i.test(text))
      continue;
    if (p.matches('.empty, .danger-text, .error') || p.closest('.setup-overview')) continue;
    const container = p.closest('.page-head,.head,.panel');
    const heading = container?.querySelector('h1,h2,h3');
    if (!heading) continue;
    const h = help(text);
    h.classList.add('heading-help');
    heading.after(h);
    p.remove();
  }
  const top = document.querySelector('[aria-label="Ajuda"]');
  if (top) {
    top.replaceWith(
      help(
        'Use F5 para código de barras, F2 para consultar, F6 para cliente, F8 para cozinha e F9 para pagamento. Alt+M alterna o menu lateral.',
      ),
    );
  }
}

function cards() {
  const current = location.pathname.split('/').pop();
  if (!['configuracoes.html', 'relatorios.html'].includes(current)) return;
  for (const [i, panel] of [
    ...document.querySelectorAll('.main section.panel:not(.setup-overview)'),
  ].entries()) {
    const heading = panel.querySelector(':scope > h2');
    if (!heading) continue;
    const title = heading.textContent.trim();
    const key = 'pospdv-card:' + current + ':' + title;
    const head = document.createElement('div');
    head.className = 'collapse-head';
    const body = document.createElement('div');
    body.className = 'collapse-body';
    body.id = 'collapse-panel-' + i;
    const toggle = document.createElement('button');
    toggle.type = 'button';
    toggle.className = 'collapse-toggle';
    toggle.setAttribute('aria-controls', body.id);
    const update = (closed) => {
      body.hidden = closed;
      toggle.setAttribute('aria-expanded', String(!closed));
      toggle.setAttribute('aria-label', (closed ? 'Expandir ' : 'Recolher ') + title);
      toggle.replaceChildren(icon(closed ? 'M6 9l6 6 6-6' : 'M6 15l6-6 6 6'));
      save(key, closed ? '1' : '0');
    };
    const helpers = [...panel.querySelectorAll(':scope > .heading-help')];
    for (const node of [...panel.childNodes])
      if (node !== heading && !helpers.includes(node)) body.append(node);
    head.append(heading, ...helpers, toggle);
    panel.append(head, body);
    panel.classList.add('collapsible-panel');
    toggle.addEventListener('click', () => update(!body.hidden));
    update(read(key) === '1');
  }
  if (current === 'configuracoes.html') {
    const input = document.createElement('input');
    input.className = 'settings-search';
    input.type = 'search';
    input.placeholder = 'Buscar configuração…';
    input.setAttribute('aria-label', 'Buscar configuração');
    document.querySelector('.page-head').after(input);
    input.addEventListener('input', () => {
      const q = input.value.trim().toLocaleLowerCase('pt-BR');
      // A busca vale para todas as abas.
      document.body.classList.toggle('tabs-searching', !!q);
      for (const panel of document.querySelectorAll('.collapsible-panel')) {
        panel.hidden = !panel.textContent.toLocaleLowerCase('pt-BR').includes(q);
      }
    });
  }
}
sidebar();
contextualHelp();
cards();
const tabbed = {
  'configuracoes.html': '.setup-overview',
  'financeiro.html': '#metrics',
  'delivery.html': '#metrics',
  'equipamentos.html': '#metrics',
}[location.pathname.split('/').pop()];
if (tabbed) installTabs({ after: document.querySelector(tabbed), key: 'pospdv-tab:' + location.pathname });

function applyBusiness(business) {
  if (!business) return;
  document.documentElement.dataset.businessTheme = ['orange', 'amber', 'terracotta'].includes(business.theme)
    ? business.theme
    : 'orange';
  const shop = document.getElementById('loja');
  if (shop && business.name) shop.textContent = business.name;
  const brand = document.querySelector('.brand, .logo');
  if (!brand) return;
  brand.title = business.name || 'POSPDV';
  let img = brand.querySelector('.business-brand-logo');
  const symbol = brand.querySelector('svg');
  if (business.logo && /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(business.logo)) {
    if (!img) {
      img = document.createElement('img');
      img.className = 'business-brand-logo';
      brand.prepend(img);
    }
    img.src = business.logo;
    img.alt = business.name || 'Logo';
    if (symbol) symbol.style.display = 'none';
  } else {
    img?.remove();
    if (symbol) symbol.style.display = '';
  }
}
document.addEventListener('pospdv-business', (e) => applyBusiness(e.detail));
if (document.querySelector('.shell, .app'))
  fetch('/api/auth/status')
    .then((r) => r.json())
    .then((s) => applyBusiness(s.business))
    .catch(() => {});

const onboardingPage = location.pathname.split('/').pop() || 'index.html';
if (routes[onboardingPage] && onboardingPage !== 'garcom.html' && document.querySelector('.shell, .app'))
  import('./onboarding.js').then(({ installOnboarding }) => installOnboarding()).catch(() => {});

// Avisos só no computador do caixa: aparelhos da rede não consultam nem exibem.
if (['127.0.0.1', 'localhost'].includes(location.hostname) && document.querySelector('.shell, .app'))
  import('./announcements.js').then(({ installAnnouncements }) => installAnnouncements()).catch(() => {});
