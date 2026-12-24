import { money } from './api.js';
import { toast } from './toast.js';

function dialog(title, html, fill) {
  const d = document.createElement('dialog');
  d.innerHTML =
    '<form method="dialog"><h2></h2>' +
    html +
    '<div class="actions"><button value="cancel" formnovalidate>Cancelar</button><button value="ok">Confirmar</button></div></form>';
  const f = d.querySelector('form');
  f.querySelector('h2').textContent = title;
  fill?.(f);
  document.body.append(d);
  return new Promise((resolve) => {
    d.addEventListener('close', () => {
      const value = d.returnValue === 'ok' ? Object.fromEntries(new FormData(f)) : null;
      d.remove();
      resolve(value);
    });
    d.showModal();
  });
}
export function readFavorites(storage, key) {
  try {
    const value = JSON.parse(storage.getItem(key) || '[]');
    if (!Array.isArray(value)) return [];
    return [...new Set(value.filter((v) => typeof v === 'string'))].slice(0, 8);
  } catch {
    return [];
  }
}
export async function chooseFavorites(products, existing) {
  const value = await dialog(
    'Produtos favoritos (até 8)',
    '<p>Escolha os atalhos deste operador neste dispositivo.</p><div class="favorite-options"></div>',
    (f) => {
      for (const p of products.filter((v) => v.active)) {
        const label = document.createElement('label');
        label.style.display = 'block';
        const input = document.createElement('input');
        input.type = 'checkbox';
        input.name = 'favorite-' + p.code;
        input.value = p.code;
        input.checked = existing.includes(p.code);
        input.onchange = () => {
          if (f.querySelectorAll('input:checked').length > 8) {
            input.checked = false;
            toast('Escolha até 8 favoritos.', { error: true });
          }
        };
        label.append(input, document.createTextNode(' ' + p.name + ' — ' + money(p.price)));
        f.querySelector('.favorite-options').append(label);
      }
    },
  );
  return value ? Object.values(value).slice(0, 8) : null;
}
export async function quickProduct(code = '') {
  const value = await dialog(
    'Cadastrar produto sem sair da venda',
    '<label class="field">Nome<input name="name" required maxlength="120" /></label>' +
      '<label class="field">Código (opcional)<input name="code" maxlength="50" /></label>' +
      '<label class="field">Preço (R$)<input name="price" type="number" min="0" step=".01" required /></label>' +
      '<label class="field">Quantidade disponível<input name="qty" type="number" min="0" step="1" required /></label>' +
      '<label class="check"><input type="checkbox" name="untracked" /> Não controlar quantidade (usa ficha técnica ou é ilimitado)</label>' +
      '<label class="field">Estação<select name="station"><option>Chapa</option><option>Fritura</option><option>Bebidas</option><option>Nenhum</option></select></label>',
    (f) => {
      f.elements.code.value = code;
      f.elements.untracked.onchange = () => (f.elements.qty.disabled = f.elements.untracked.checked);
    },
  );
  if (!value) return null;
  return {
    create: true,
    name: value.name,
    code: value.code,
    price: Math.round(Number(value.price) * 100),
    ...(value.untracked ? { stockMode: 'none' } : { stockQty: Number(value.qty) }),
    station: value.station,
    saleUnit: 'un',
  };
}
export async function quickCustomer(customers) {
  const value = await dialog(
    'Cliente da comanda',
    '<label class="field">Cliente cadastrado<select name="customerId"></select></label>' +
      '<p>Ou informe um novo cliente para cadastrar:</p>' +
      '<label class="field">Nome<input name="customer" maxlength="120" /></label>' +
      '<label class="field">Telefone<input name="phone" maxlength="40" /></label>',
    (f) => {
      f.elements.customerId.add(new Option('Novo cliente', ''));
      for (const c of customers) f.elements.customerId.add(new Option(c.name + ' · ' + c.phone, c.id));
      f.elements.customerId.onchange = () => {
        const existing = !!f.elements.customerId.value;
        f.elements.customer.disabled = existing;
        f.elements.phone.disabled = existing;
        f.elements.customer.required = !existing;
        f.elements.phone.required = !existing;
      };
      f.elements.customerId.onchange();
    },
  );
  if (!value) return null;
  return value.customerId
    ? { customerId: value.customerId }
    : { customer: value.customer, phone: value.phone };
}
