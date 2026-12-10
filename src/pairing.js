export function offerPairing(role) {
  const code = new URLSearchParams(location.hash.slice(1)).get('pair');
  if (!code || !/^[a-f0-9]{64}$/.test(code)) return;
  history.replaceState(null, '', location.pathname + location.search);
  const form = document.getElementById('login-form');
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'btn primary';
  button.textContent = 'Confirmar pareamento';
  const message = document.createElement('p');
  message.setAttribute('role', 'alert');
  form.prepend(button, message);
  button.onclick = async () => {
    button.disabled = true;
    try {
      const response = await fetch('/api/pairing/redeem', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code, role }),
      });
      const result = await response.json();
      if (!response.ok) throw Error(result.error);
      form.elements.token.value = result.token;
      button.remove();
      form.requestSubmit();
    } catch (e) {
      message.textContent = e.message;
      button.disabled = false;
    }
  };
}
