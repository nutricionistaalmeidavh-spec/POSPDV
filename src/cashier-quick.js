import { money, queryProducts } from './api.js';
import { patchHTML, setText, setFlag } from './dom-patch.js';
import { escape } from './api.js';
const PAGE_SIZE = 100;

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
export async function chooseFavorites(existing) {
  const selected = new Set(
    (await queryProducts({ codes: existing, active: true })).products.map((p) => p.code),
  );
  const value = await dialog(
    'Produtos favoritos (até 8)',
    '<p>Escolha os atalhos deste operador neste dispositivo.</p><label class="field">Buscar produto<input class="favorite-search" autocomplete="off" /></label><div class="favorite-options"></div><div class="formrow"><button type="button" data-prev>Anterior</button><span data-range aria-live="polite"></span><button type="button" data-next>Próxima</button></div>',
    (f) => {
      const root = f.querySelector('.favorite-options'),
        search = f.querySelector('.favorite-search');
      let page = 0,
        seq = 0;
      const render = async () => {
        const id = ++seq;
        const result = await queryProducts({ q: search.value, page, active: true });
        if (id !== seq || !f.isConnected) return;
        const matches = result.products.map((p) => ({ p }));
        const pages = Math.max(1, Math.ceil(result.total / PAGE_SIZE));
        page = result.page;
        const start = page * PAGE_SIZE;
        root.replaceChildren();
        for (const { p } of matches) {
          const label = document.createElement('label');
          label.style.display = 'block';
          const input = document.createElement('input');
          input.type = 'checkbox';
          input.name = 'favorite-' + p.code;
          input.value = p.code;
          input.checked = selected.has(p.code);
          input.onchange = () => {
            if (input.checked && selected.size >= 8) {
              input.checked = false;
              alert('Escolha até 8 favoritos.');
            } else if (input.checked) selected.add(p.code);
            else selected.delete(p.code);
            setText(
              f.querySelector('[data-range]'),
              (result.total ? start + 1 : 0) +
                '–' +
                Math.min(start + PAGE_SIZE, result.total) +
                ' de ' +
                result.total +
                ' · ' +
                selected.size +
                '/8',
            );
          };
          label.append(input, document.createTextNode(' ' + p.name + ' — ' + money(p.price)));
          root.append(label);
        }
        setText(
          f.querySelector('[data-range]'),
          (result.total ? start + 1 : 0) +
            '–' +
            Math.min(start + PAGE_SIZE, result.total) +
            ' de ' +
            result.total +
            ' · ' +
            selected.size +
            '/8',
        );
        setFlag(f.querySelector('[data-prev]'), 'disabled', page === 0);
        setFlag(f.querySelector('[data-next]'), 'disabled', page === pages - 1);
      };
      search.oninput = () => {
        page = 0;
        render().catch((e) => alert(e.message));
      };
      f.querySelector('[data-prev]').onclick = () => {
        page--;
        render().catch((e) => alert(e.message));
      };
      f.querySelector('[data-next]').onclick = () => {
        page++;
        render().catch((e) => alert(e.message));
      };
      render().catch((e) => alert(e.message));
    },
  );
  return value ? [...selected].slice(0, 8) : null;
}
export async function chooseProduct() {
  const value = await dialog(
    'Consultar produtos',
    '<label class="field">Buscar por código ou nome<input class="product-search" autofocus autocomplete="off" /></label><input type="hidden" name="code" required /><div class="favorite-options" data-results></div><div class="formrow"><button type="button" data-prev>Anterior</button><span data-range aria-live="polite"></span><button type="button" data-next>Próxima</button></div>',
    (f) => {
      const search = f.querySelector('.product-search'),
        root = f.querySelector('[data-results]');
      let page = 0,
        matches = [],
        seq = 0;
      const pick = (code) => {
        f.elements.code.value = code;
        f.closest('dialog').close('ok');
      };
      const render = async () => {
        const id = ++seq;
        const result = await queryProducts({ q: search.value, page, active: true });
        if (id !== seq || !f.isConnected) return;
        matches = result.products.map((p) => ({ p }));
        const pages = Math.max(1, Math.ceil(result.total / PAGE_SIZE));
        page = result.page;
        const start = page * PAGE_SIZE;
        patchHTML(
          root,
          matches
            .map(
              ({ p }) =>
                '<button type="button" class="btn" data-product="' +
                escape(p.code) +
                '">' +
                escape(p.code + ' — ' + p.name + ' — ' + money(p.price)) +
                '</button>',
            )
            .join(''),
        );
        setText(
          f.querySelector('[data-range]'),
          (result.total ? start + 1 : 0) +
            '–' +
            Math.min(start + PAGE_SIZE, result.total) +
            ' de ' +
            result.total,
        );
        setFlag(f.querySelector('[data-prev]'), 'disabled', page === 0);
        setFlag(f.querySelector('[data-next]'), 'disabled', page === pages - 1);
      };
      root.onclick = (e) => {
        const item = e.target.closest('[data-product]');
        if (item) pick(item.dataset.product);
      };
      search.oninput = () => {
        page = 0;
        render().catch((e) => alert(e.message));
      };
      f.querySelector('[data-prev]').onclick = () => {
        page--;
        render().catch((e) => alert(e.message));
      };
      f.querySelector('[data-next]').onclick = () => {
        page++;
        render().catch((e) => alert(e.message));
      };
      f.addEventListener('submit', (e) => {
        if (e.submitter?.value === 'cancel') return;
        e.preventDefault();
        const exact = matches.find(({ p }) => p.code === search.value.trim());
        if (exact || matches.length === 1) pick((exact || matches[0]).p.code);
      });
      search.onkeydown = (e) => {
        if (e.key !== 'Enter') return;
        e.preventDefault();
        const exact = matches.find(({ p }) => p.code === search.value.trim());
        if (exact || matches.length === 1) pick((exact || matches[0]).p.code);
      };
      render().catch((e) => alert(e.message));
    },
  );
  return value?.code || null;
}
export async function quickProduct(code = '') {
  const value = await dialog(
    'Cadastrar produto sem sair da venda',
    '<label class="field">Nome<input name="name" required maxlength="120" /></label>' +
      '<label class="field">Código (opcional)<input name="code" maxlength="50" /></label>' +
      '<label class="field">Preço (R$)<input name="price" type="number" min="0" step=".01" required /></label>' +
      '<label class="field">Quantidade disponível<input name="qty" type="number" min="0" step="1" required /></label>' +
      '<label class="field">Estação<select name="station"><option>Chapa</option><option>Fritura</option><option>Bebidas</option><option>Nenhum</option></select></label>',
    (f) => (f.elements.code.value = code),
  );
  if (!value) return null;
  return {
    create: true,
    name: value.name,
    code: value.code,
    price: Math.round(Number(value.price) * 100),
    stockQty: Number(value.qty),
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
