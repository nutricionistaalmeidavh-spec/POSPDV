// Aviso que não interrompe a venda: aparece, some sozinho e é lido por leitor de tela.
export function toast(
  message,
  { error = false, actions = [], ms = actions.length ? 14000 : error ? 9000 : 4500 } = {},
) {
  let root = document.getElementById('app-toasts');
  if (!root) {
    root = document.createElement('div');
    root.id = 'app-toasts';
  }
  // Dentro de um diálogo aberto o aviso precisa estar nele, senão fica atrás do fundo escuro.
  const host = [...document.querySelectorAll('dialog[open]')].at(-1) || document.body;
  if (root.parentElement !== host) host.append(root);
  const item = document.createElement('div');
  let timer;
  const handle = {
    close: () => item.remove(),
    // Troca o texto no lugar, para acompanhar algo em andamento sem empilhar avisos.
    update(message, { error = false, actions = [], ms = actions.length ? 14000 : error ? 9000 : 4500 } = {}) {
      if (!item.isConnected) root.append(item);
      item.className = 'app-toast' + (error ? ' error' : '');
      item.setAttribute('role', error ? 'alert' : 'status');
      const text = document.createElement('span');
      text.textContent = String(message || '');
      const close = document.createElement('button');
      close.type = 'button';
      close.className = 'close';
      close.textContent = '×';
      close.setAttribute('aria-label', 'Fechar aviso');
      close.onclick = handle.close;
      const buttons = actions.map(({ label, run }) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.textContent = label;
        b.onclick = async () => {
          for (const x of buttons) x.disabled = true;
          try {
            await run(handle);
          } catch (e) {
            handle.update(e.message, { error: true });
          }
        };
        return b;
      });
      item.replaceChildren(text, ...buttons, close);
      clearTimeout(timer);
      if (ms) timer = setTimeout(handle.close, ms);
    },
  };
  root.append(item);
  handle.update(message, { error, actions, ms });
  while (root.children.length > 3) root.firstChild.remove();
  host.addEventListener(
    'close',
    () => {
      if (root.children.length && root.parentElement === host) document.body.append(root);
    },
    { once: true },
  );
  return handle;
}
