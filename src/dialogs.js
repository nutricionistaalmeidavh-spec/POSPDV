/**
 * Entrada de texto compatível com Chromium e Electron.
 *
 * O Electron não implementa o diálogo nativo de entrada. Este componente mantém a entrada
 * dentro da própria aplicação e retorna null quando o usuário cancela.
 */
export function promptDialog(message, initial = '', options = {}) {
  const dialog = document.createElement('dialog');
  dialog.className = 'app-prompt';

  const form = document.createElement('form');
  form.method = 'dialog';

  const title = document.createElement('h2');
  title.textContent = options.title || 'Informe os dados';

  const description = document.createElement('p');
  description.className = 'app-prompt-message';
  description.textContent = String(message || '');

  const label = document.createElement('label');
  label.className = 'field';
  label.append(options.label || 'Resposta');

  const input = options.multiline ? document.createElement('textarea') : document.createElement('input');
  input.name = 'value';
  input.value = String(initial ?? '');
  input.autocomplete = 'off';
  input.required = options.required === true;
  if (options.placeholder) input.placeholder = options.placeholder;
  if (options.inputMode) input.inputMode = options.inputMode;
  label.append(input);

  const actions = document.createElement('div');
  actions.className = 'actions';
  const cancel = document.createElement('button');
  cancel.type = 'submit';
  cancel.value = 'cancel';
  cancel.className = 'btn';
  cancel.textContent = options.cancelLabel || 'Cancelar';
  cancel.formNoValidate = true;
  const submit = document.createElement('button');
  submit.type = 'submit';
  submit.value = 'ok';
  submit.className = 'btn primary';
  submit.textContent = options.submitLabel || 'Confirmar';
  actions.append(cancel, submit);
  form.append(title, description, label, actions);
  dialog.append(form);
  document.body.append(dialog);

  return new Promise((resolve) => {
    dialog.addEventListener(
      'close',
      () => {
        const value = dialog.returnValue === 'ok' ? input.value : null;
        dialog.remove();
        resolve(value);
      },
      { once: true },
    );
    dialog.showModal();
    queueMicrotask(() => {
      input.focus();
      if (typeof input.select === 'function') input.select();
    });
  });
}
