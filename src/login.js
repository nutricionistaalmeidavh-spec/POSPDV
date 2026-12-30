const form = document.getElementById('form'),
  message = document.getElementById('message');
let setup = false;
const activation = document.getElementById('activation');
const recovery = document.getElementById('recovery');
const forgot = document.getElementById('forgot');
const secondOpen = document.getElementById('second-open');
const second = document.getElementById('second');
async function init() {
  const license = await (await fetch('/api/commercial/status')).json();
  if (!license.active && license.terminal) {
    form.hidden = true;
    document.getElementById('title').textContent = 'Licença do principal inativa';
    document.getElementById('intro').textContent = 'Ative a licença no computador principal para continuar.';
    return;
  }
  if (!license.active) {
    form.hidden = true;
    secondOpen.hidden = false;
    activation.hidden = false;
    document.getElementById('title').textContent = 'Liberar POSPDV';
    document.getElementById('intro').textContent =
      'Informe o e-mail e o código enviados pela Central ArtiSys.';
    return;
  }
  const s = await (await fetch('/api/auth/status')).json();
  forgot.hidden = !license.required || s.setup;
  document.getElementById('offline-forgot').hidden = s.setup || s.remote === true || s.terminal === true;
  if (s.terminal)
    document.getElementById('intro').textContent =
      'Segundo computador. Entre com o mesmo usuário e senha do computador principal.';
  if (s.remote)
    document.getElementById('intro').textContent =
      'Terminal de caixa na rede local. Use uma conta de caixa autorizada.';
  if (!s.required || s.user) {
    location.replace('/index.html');
    return;
  }
  setup = s.setup;
  if (setup) {
    secondOpen.hidden = false;
    document.getElementById('title').textContent = 'Primeiro acesso';
    document.getElementById('intro').textContent =
      'Crie o administrador local. Senha de pelo menos 10 caracteres.';
    document.getElementById('name-field').hidden = false;
    form.elements.name.required = true;
    form.elements.password.minLength = 10;
    form.querySelector('button').textContent = 'Criar administrador';
  }
}
form.onsubmit = async (e) => {
  e.preventDefault();
  const b = form.querySelector('button');
  b.disabled = true;
  try {
    const r = await fetch('/api/auth/' + (setup ? 'setup' : 'login'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(Object.fromEntries(new FormData(form))),
    });
    const j = await r.json();
    if (!r.ok) throw Error(j.error);
    location.replace('/index.html');
  } catch (e) {
    message.textContent = e.message;
  } finally {
    b.disabled = false;
  }
};
init().catch((e) => (message.textContent = e.message));

async function commercialPost(route, data) {
  const r = await fetch('/api/commercial/' + route, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  });
  const j = await r.json();
  if (!r.ok) throw Error(j.error);
  return j;
}
async function submitCommercial(button, fn) {
  button.disabled = true;
  message.textContent = '';
  try {
    await fn();
  } catch (e) {
    message.textContent = e.message;
  } finally {
    button.disabled = false;
  }
}
activation.onsubmit = (e) => {
  e.preventDefault();
  void submitCommercial(activation.querySelector('button'), async () => {
    await commercialPost('activate', Object.fromEntries(new FormData(activation)));
    location.reload();
  });
};
forgot.onclick = () => {
  form.hidden = true;
  forgot.hidden = true;
  recovery.hidden = false;
};
document.getElementById('recovery-back').onclick = () => location.reload();
document.getElementById('request-code').onclick = (e) =>
  void submitCommercial(e.target, async () => {
    await commercialPost('recovery/request', { email: recovery.elements.email.value });
    message.textContent = 'Solicitação aceita. Confira sua caixa de entrada e spam.';
  });
recovery.onsubmit = (e) => {
  e.preventDefault();
  void submitCommercial(recovery.querySelector('button[type="submit"], button.primary'), async () => {
    await commercialPost('recovery/verify', Object.fromEntries(new FormData(recovery)));
    location.reload();
  });
};

secondOpen.onclick = () => {
  for (const x of [form, activation, forgot, secondOpen]) x.hidden = true;
  document.getElementById('title').textContent = 'Segundo computador';
  document.getElementById('intro').textContent =
    'No computador principal, abra Configurações, Rede e aparelhos, e clique em Gerar código.';
  message.textContent = '';
  second.hidden = false;
  second.elements.code.focus();
};
document.getElementById('second-back').onclick = () => location.reload();
second.onsubmit = (e) => {
  e.preventDefault();
  void submitCommercial(second.querySelector('button'), async () => {
    message.textContent = 'Procurando o computador principal na rede…';
    const r = await fetch('/api/terminal/connect', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(Object.fromEntries(new FormData(second))),
    });
    const data = await r.json();
    if (!r.ok) {
      if (data.code === 'NOT_FOUND') document.getElementById('second-address').hidden = false;
      throw Error(data.error);
    }
    message.textContent = 'Conectado. Reabrindo o POSPDV…';
    if (globalThis.pospdvDesktop?.restart) await globalThis.pospdvDesktop.restart();
    else message.textContent = 'Conectado. Feche e abra o POSPDV.';
  });
};

const offline = document.getElementById('offline-recovery');
document.getElementById('offline-forgot').onclick = () => {
  form.hidden = true;
  forgot.hidden = true;
  recovery.hidden = true;
  offline.hidden = false;
  document.getElementById('offline-forgot').hidden = true;
};
document.getElementById('offline-back').onclick = () => location.reload();
offline.onsubmit = (e) => {
  e.preventDefault();
  void submitCommercial(offline.querySelector('button'), async () => {
    const r = await fetch('/api/auth/recovery-local', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(Object.fromEntries(new FormData(offline))),
    });
    const data = await r.json();
    if (!r.ok) throw Error(data.error);
    location.reload();
  });
};
