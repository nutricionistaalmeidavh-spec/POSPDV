import { preferences } from './platform.js';
import { reveal } from './tabs.js';
import { availableGuides, normalizeProgress, progressKey } from './onboarding-model.js';

const page = () => location.pathname.split('/').pop() || 'index.html';

function element(tag, className, value) {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (value) el.textContent = value;
  return el;
}

function button(label, action, primary = false) {
  const b = element('button', 'ob-button' + (primary ? ' ob-primary' : ''), label);
  b.type = 'button';
  b.addEventListener('click', action);
  return b;
}

export async function installOnboarding() {
  if (document.getElementById('pospdv-help-center')) return;
  const response = await fetch('/api/auth/status', { cache: 'no-store' });
  if (!response.ok) return;
  const status = await response.json();
  const user = status.user;
  const allowed = availableGuides(user);
  if (!allowed.length) return;
  const key = progressKey(user);
  let raw;
  try {
    raw = JSON.parse(preferences.getItem(key));
  } catch {}
  let progress = normalizeProgress(raw, allowed);
  let marked = null;
  let focusBefore = null;

  const css = element('link');
  css.rel = 'stylesheet';
  css.href = 'onboarding.css';
  document.head.append(css);

  const launcher = button('Guias e ajuda', openCenter);
  launcher.id = 'pospdv-help-center';
  launcher.setAttribute('aria-label', 'Guias e ajuda');
  const panel = element('aside', 'ob-panel');
  panel.hidden = true;
  panel.setAttribute('aria-label', 'Ação guiada');
  const welcome = element('aside', 'ob-welcome');
  welcome.hidden = true;
  welcome.setAttribute('aria-label', 'Boas-vindas ao POSPDV');
  const dialog = element('dialog', 'ob-center');
  dialog.setAttribute('aria-labelledby', 'ob-center-title');
  const header = document.querySelector('header.topbar, header.top');
  if (header) header.append(launcher);
  else document.body.append(launcher);
  document.body.append(panel, welcome, dialog);

  function save() {
    try {
      preferences.setItem(key, JSON.stringify(progress));
    } catch {}
  }

  function clearMark() {
    marked?.classList.remove('ob-target');
    marked = null;
  }

  function highlight(target, scroll = false) {
    clearMark();
    if (!target) return false;
    const node = document.querySelector(target);
    if (!node) return false;
    if (scroll) {
      reveal(node);
      for (let parent = node.parentElement; parent; parent = parent.parentElement) {
        if (parent.tagName === 'DETAILS') parent.open = true;
        if (parent.classList.contains('collapse-body') && parent.hidden) {
          parent.parentElement.querySelector('.collapse-toggle')?.click();
        }
      }
    }
    if (!node.getClientRects().length || node.closest('[hidden]')) return false;
    marked = node;
    node.classList.add('ob-target');
    if (scroll) node.scrollIntoView({ block: 'center', inline: 'nearest' });
    const rect = node.getBoundingClientRect();
    panel.classList.toggle('ob-left', rect.left > innerWidth / 2);
    return true;
  }

  function dismissWelcome() {
    progress.welcomed = true;
    save();
    welcome.hidden = true;
  }

  function showWelcome() {
    welcome.replaceChildren(
      element('strong', '', 'Bem-vindo ao POSPDV'),
      element(
        'p',
        '',
        'Conheça o sistema no seu ritmo. Você pode pular, continuar depois ou abrir um guia sempre que precisar.',
      ),
    );
    const actions = element('div', 'ob-actions');
    actions.append(
      button(
        'Começar tour',
        () => {
          dismissWelcome();
          start('inicio');
        },
        true,
      ),
      button('Ver ações guiadas', () => {
        dismissWelcome();
        openCenter();
      }),
      button('Agora não', dismissWelcome),
    );
    welcome.append(actions);
    welcome.hidden = false;
  }

  function openCenter() {
    dismissWelcome();
    focusBefore = document.activeElement;
    dialog.replaceChildren();
    const top = element('div', 'ob-heading');
    const title = element('h2', '', 'Guias e primeiros passos');
    title.id = 'ob-center-title';
    top.append(
      title,
      button('Fechar', () => dialog.close()),
    );
    dialog.append(
      top,
      element(
        'p',
        '',
        'Escolha uma ação. Os guias orientam os controles reais; nunca criam registros nem confirmam operações por você.',
      ),
      element('p', 'ob-muted', progress.completed.length + ' de ' + allowed.length + ' guias concluídos'),
    );
    const list = element('div', 'ob-grid');
    const ordered = [...allowed].sort(
      (a, b) =>
        Number(b.steps.some((s) => s.page === page())) - Number(a.steps.some((s) => s.page === page())),
    );
    for (const guide of ordered) {
      const card = element('section', 'ob-card');
      const done = progress.completed.includes(guide.id);
      const resume = progress.active === guide.id;
      card.append(
        element('h3', '', guide.title),
        element('p', '', guide.description),
        element('small', 'ob-muted', guide.steps.length + ' etapas' + (done ? ' • Concluído' : '')),
        button(
          resume ? 'Continuar' : done ? 'Rever guia' : 'Iniciar guia',
          () => {
            dialog.close();
            start(guide.id, resume);
          },
          resume,
        ),
      );
      list.append(card);
    }
    const options = element('div', 'ob-options');
    const label = element('label');
    const check = element('input');
    check.type = 'checkbox';
    check.checked = progress.hints;
    check.addEventListener('change', () => {
      progress.hints = check.checked;
      save();
      render();
    });
    label.append(check, document.createTextNode(' Exibir boas-vindas no primeiro acesso'));
    options.append(
      label,
      button('Reiniciar tour', () => {
        if (!confirm('Reiniciar apenas o progresso dos guias? Nenhum dado comercial será alterado.')) return;
        progress = normalizeProgress({ welcomed: true, hints: progress.hints }, allowed);
        save();
        dialog.close();
        start('inicio');
      }),
    );
    dialog.append(list, options);
    if (!dialog.open) dialog.showModal();
  }

  dialog.addEventListener('close', () => {
    if (panel.hidden && focusBefore?.isConnected) focusBefore.focus();
  });

  function start(id, resume = false) {
    if (!allowed.some((g) => g.id === id)) return;
    progress.active = id;
    progress.step = resume ? progress.step : 0;
    progress.paused = false;
    dismissWelcome();
    render(true);
  }

  function pause() {
    progress.paused = true;
    save();
    render();
    launcher.focus();
  }

  function render(scroll = false) {
    clearMark();
    panel.replaceChildren();
    launcher.textContent = progress.active && progress.paused ? 'Continuar guia • Ajuda' : 'Guias e ajuda';
    const guide = allowed.find((g) => g.id === progress.active);
    panel.hidden = !guide || progress.paused;
    if (panel.hidden) return;
    const step = guide.steps[progress.step];
    const correctPage = page() === step.page;
    const heading = element('div', 'ob-heading');
    heading.append(
      element('small', 'ob-muted', guide.title + ' • ' + (progress.step + 1) + '/' + guide.steps.length),
      button('Pausar', pause),
    );
    const bar = element('progress', 'ob-progress');
    bar.max = guide.steps.length;
    bar.value = progress.step + 1;
    bar.setAttribute('aria-label', 'Etapa atual');
    const stepTitle = element('h3', '', step.title);
    stepTitle.tabIndex = -1;
    panel.append(heading, bar, stepTitle, element('p', '', step.text));
    const actions = element('div', 'ob-actions');
    const back = button('Voltar', () => {
      progress.step--;
      save();
      render(true);
    });
    back.disabled = progress.step === 0;
    actions.append(back);
    if (!correctPage) {
      actions.append(
        button(
          'Ir para a tela',
          () => {
            save();
            location.href = step.page;
          },
          true,
        ),
      );
    } else {
      const found = highlight(step.target, scroll);
      if (!found) {
        panel.append(
          element(
            'small',
            'ob-muted',
            'Se o controle não estiver disponível, confira as permissões e o estado da tela. Você pode continuar ou pausar.',
          ),
        );
      }
      actions.append(button('Localizar', () => highlight(step.target, true)));
      const last = progress.step === guide.steps.length - 1;
      actions.append(
        button(
          last ? 'Concluir guia' : 'Avançar',
          () => {
            if (last) {
              if (!progress.completed.includes(guide.id)) progress.completed.push(guide.id);
              progress.active = null;
              progress.step = 0;
              save();
              render();
              openCenter();
            } else {
              progress.step++;
              save();
              render(true);
            }
          },
          true,
        ),
      );
    }
    panel.append(actions);
    if (scroll) stepTitle.focus({ preventScroll: true });
    save();
  }

  document.addEventListener(
    'keydown',
    (event) => {
      if (dialog.open && (/^F(?:[2-9]|1[0-2])$/.test(event.key) || event.key === 'Delete')) {
        event.preventDefault();
        event.stopImmediatePropagation();
      }
      if (event.key === 'Escape' && !dialog.open && !document.querySelector('dialog[open]') && !panel.hidden)
        pause();
    },
    true,
  );
  render();
  if (page() === 'index.html' && status.required && !progress.welcomed && progress.hints) showWelcome();
}
