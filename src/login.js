const form = document.getElementById('form'),
  message = document.getElementById('message');
let setup = false;
async function init() {
  const s = await (await fetch('/api/auth/status')).json();
  if (!s.required || s.user) {
    location.replace('/index.html');
    return;
  }
  setup = s.setup;
  if (setup) {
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
