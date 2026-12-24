// Abas para telas longas. Cada bloco declara `data-tab="Nome"`; nada é removido da página, só separado.
export function installTabs({ after, key }) {
  const blocks = [...document.querySelectorAll('[data-tab]')];
  const names = [...new Set(blocks.map((b) => b.dataset.tab))];
  if (names.length < 2) return;
  const bar = document.createElement('div');
  bar.className = 'page-tabs';
  bar.setAttribute('role', 'tablist');
  bar.setAttribute('aria-label', 'Seções da tela');
  const wanted = new URLSearchParams(location.hash.slice(1)).get('aba') || sessionStorage.getItem(key);
  let current = names.includes(wanted) ? wanted : names[0];
  const buttons = names.map((name, i) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.setAttribute('role', 'tab');
    b.textContent = name;
    b.onclick = () => show(name);
    b.onkeydown = (e) => {
      const move = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
      if (!move) return;
      e.preventDefault();
      const visible = buttons.filter((x) => !x.hidden);
      const next = visible.at((visible.indexOf(buttons[i]) + move) % visible.length);
      next.click();
      next.focus();
    };
    return b;
  });
  // Blocos que o perfil não pode ver já vêm com `hidden`; uma aba só com eles também some.
  function show(name) {
    current = name;
    sessionStorage.setItem(key, name);
    for (const b of blocks) b.classList.toggle('tab-off', b.dataset.tab !== name);
    for (const b of buttons) {
      const on = b.textContent === name;
      b.setAttribute('aria-selected', String(on));
      b.tabIndex = on ? 0 : -1;
    }
  }
  function sync() {
    for (const [i, name] of names.entries())
      buttons[i].hidden = blocks.every((b) => b.dataset.tab !== name || b.hidden);
    if (buttons[names.indexOf(current)].hidden) {
      const first = names.find((_, i) => !buttons[i].hidden);
      if (first) show(first);
    }
  }
  bar.append(...buttons);
  after.after(bar);
  const observer = new MutationObserver(sync);
  for (const b of blocks) observer.observe(b, { attributes: true, attributeFilter: ['hidden'] });
  show(current);
  sync();
  addEventListener('hashchange', () => {
    const name = new URLSearchParams(location.hash.slice(1)).get('aba');
    if (names.includes(name)) show(name);
  });
  // Quem precisa mostrar um controle específico (guia, assistente, link) abre a aba dele.
  document.addEventListener('pospdv-reveal', (e) => {
    const name = e.target.closest?.('[data-tab]')?.dataset.tab;
    if (name && name !== current) show(name);
  });
}
export const reveal = (node) => node?.dispatchEvent(new CustomEvent('pospdv-reveal', { bubbles: true }));
