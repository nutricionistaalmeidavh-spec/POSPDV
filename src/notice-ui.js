// Ícone, painel e popup dos avisos da ArtiSys. O mesmo arquivo atende POSPDV, PDV Plus e PDV Nexus.
const ICON =
  '<svg viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 4H4a1 1 0 0 0-1 1v11a1 1 0 0 0 1 1h3v4l5-4h8a1 1 0 0 0 1-1V5a1 1 0 0 0-1-1Z"/><path d="M7.5 9h9M7.5 12.5h6"/></svg>';
const EMPTY = { items: [], unread: 0, popupId: null, offersEnabled: true };

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}
function button(label, className, run) {
  const node = el('button', className, label);
  node.type = 'button';
  node.addEventListener('click', run);
  return node;
}

// canPopup diz se a tela atual aceita popup. Nunca deve ser verdadeiro durante venda ou com diálogo aberto.
export function createNotices({
  host,
  bridge,
  manager,
  canPopup,
  onError = (_message) => {},
  popupDelay = 2500,
}) {
  let view = EMPTY;
  let popupItem = null;
  let stopped = false;
  const trigger = el('button', 'notice-trigger');
  trigger.type = 'button';
  trigger.innerHTML = ICON;
  trigger.setAttribute('aria-haspopup', 'dialog');
  trigger.setAttribute('aria-expanded', 'false');
  const badge = el('span', 'notice-badge');
  badge.hidden = true;
  trigger.append(badge);
  const panel = el('section', 'notice-panel');
  panel.hidden = true;
  panel.tabIndex = -1;
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-label', 'Mensagens da ArtiSys');
  const popup = el('section', 'notice-popup');
  popup.hidden = true;
  popup.setAttribute('role', 'status');
  // Painel e popup só entram na página enquanto abertos: fechados, não disputam busca por diálogo.
  host.append(trigger);

  function apply(next) {
    if (stopped || !next || !Array.isArray(next.items)) return;
    view = next;
    badge.hidden = !view.unread;
    badge.textContent = view.unread > 9 ? '9+' : String(view.unread);
    trigger.title = 'Mensagens da ArtiSys';
    trigger.setAttribute(
      'aria-label',
      view.unread
        ? `Mensagens da ArtiSys, ${view.unread} não ${view.unread === 1 ? 'lida' : 'lidas'}`
        : 'Mensagens da ArtiSys',
    );
  }
  async function interest(item, source) {
    source.disabled = true;
    try {
      apply(await bridge.interest(item.id));
      closePopup();
    } catch {
      onError('Não foi possível abrir o WhatsApp. Tente novamente.');
    } finally {
      source.disabled = false;
    }
  }
  function card(item) {
    const node = el('article', 'notice-item');
    node.dataset.unread = String(!item.read);
    node.append(
      el('small', '', item.kind === 'OFFER' ? 'Oferta' : 'Novidade'),
      el('strong', '', item.title),
      el('p', '', item.body),
    );
    if (item.kind === 'OFFER') {
      const action = button('Tenho interesse', 'notice-primary', () => interest(item, action));
      node.append(action);
    }
    return node;
  }
  function renderPanel() {
    const head = el('header', 'notice-head');
    const close = button('×', 'notice-close', () => closePanel(true));
    close.setAttribute('aria-label', 'Fechar mensagens');
    head.append(el('h2', '', 'Mensagens da ArtiSys'), close);
    const list = el('div', 'notice-list');
    if (view.items.length) list.append(...view.items.map(card));
    else list.append(el('p', 'notice-empty', 'Nenhuma mensagem agora.'));
    panel.replaceChildren(head, list);
    if (!manager()) return;
    const label = el('label', 'notice-offers');
    const check = document.createElement('input');
    check.type = 'checkbox';
    check.checked = view.offersEnabled;
    check.addEventListener('change', async () => {
      try {
        apply(await bridge.setOffers(check.checked));
        renderPanel();
        panel.querySelector('.notice-offers input')?.focus();
      } catch {
        check.checked = !check.checked;
      }
    });
    label.append(check, el('span', '', 'Receber ofertas da ArtiSys'));
    panel.append(label);
  }
  async function openPanel() {
    closePopup();
    renderPanel();
    document.body.append(panel);
    panel.hidden = false;
    const box = trigger.getBoundingClientRect();
    const width = panel.offsetWidth;
    // Ícone perto do rodapé (menu lateral do Nexus): o painel abre para cima.
    const above = innerHeight - box.bottom < 300;
    panel.style.top = above ? 'auto' : `${Math.round(box.bottom + 8)}px`;
    panel.style.bottom = above ? `${Math.round(innerHeight - box.top + 8)}px` : 'auto';
    panel.style.left = `${Math.round(Math.max(12, Math.min(box.right - width, innerWidth - width - 12)))}px`;
    panel.style.maxHeight = `${Math.max(220, Math.round((above ? box.top : innerHeight - box.bottom) - 24))}px`;
    trigger.setAttribute('aria-expanded', 'true');
    panel.focus();
    const unread = view.items.filter((item) => !item.read).map((item) => item.id);
    if (unread.length) apply(await bridge.read(unread).catch(() => null));
  }
  function closePanel(returnFocus = false) {
    if (panel.hidden) return;
    panel.hidden = true;
    panel.remove();
    trigger.setAttribute('aria-expanded', 'false');
    if (returnFocus) trigger.focus();
  }
  function closePopup() {
    popup.hidden = true;
    popup.remove();
    popup.replaceChildren();
    popupItem = null;
  }
  async function dismiss() {
    const item = popupItem;
    closePopup();
    if (item) apply(await bridge.dismiss(item.id).catch(() => null));
  }
  function showPopup() {
    const item = view.items.find((entry) => entry.id === view.popupId);
    if (stopped || !item || popupItem || !panel.hidden || !canPopup()) return;
    popupItem = item;
    const actions = el('div', 'notice-actions');
    if (item.kind === 'OFFER') {
      const yes = button('Tenho interesse', 'notice-primary', () => interest(item, yes));
      actions.append(
        button('Agora não', 'notice-secondary', () => void dismiss()),
        yes,
      );
    } else {
      actions.append(button('Entendi', 'notice-primary', () => void dismiss()));
    }
    popup.replaceChildren(
      el('small', '', item.kind === 'OFFER' ? 'Oferta da ArtiSys' : 'Novidade da ArtiSys'),
      el('strong', '', item.title),
      el('p', '', item.body),
      actions,
    );
    // Não recebe foco: leitor de código de barras e teclado seguem na tela em uso.
    document.body.append(popup);
    popup.hidden = false;
    view = { ...view, popupId: null };
    void bridge.popupShown(item.id).catch(() => {});
  }
  async function refresh() {
    apply(await bridge.state().catch(() => null));
  }
  const onKey = (event) => {
    if (event.key !== 'Escape' || panel.hidden) return;
    event.stopPropagation();
    closePanel(true);
  };
  const onPointer = (event) => {
    if (!panel.contains(event.target) && !trigger.contains(event.target)) closePanel();
  };
  trigger.addEventListener('click', () => (panel.hidden ? void openPanel() : closePanel(true)));
  document.addEventListener('keydown', onKey, true);
  document.addEventListener('pointerdown', onPointer);
  // Saiu da tela permitida: o popup some e o aviso continua no ícone.
  const watch = setInterval(() => {
    if (popupItem && !canPopup()) closePopup();
    else if (view.popupId && canPopup()) showPopup();
  }, popupDelay);
  const poll = setInterval(() => void refresh(), 60 * 60 * 1000);
  apply(EMPTY);
  void refresh();
  return {
    refresh,
    stop() {
      stopped = true;
      clearInterval(watch);
      clearInterval(poll);
      document.removeEventListener('keydown', onKey, true);
      document.removeEventListener('pointerdown', onPointer);
      trigger.remove();
      panel.remove();
      popup.remove();
    },
  };
}
