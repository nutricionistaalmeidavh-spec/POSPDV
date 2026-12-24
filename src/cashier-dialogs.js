// Diálogos de toque da frente de caixa: tudo se escolhe com botões grandes e continua funcionando no teclado.
import { money } from './api.js';
import { paymentLabels } from './checkout-model.js';

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}
function button(text, className, action) {
  const b = el('button', className, text);
  b.type = 'button';
  b.onclick = action;
  return b;
}
// Abre um diálogo e resolve com o valor passado a `done`, ou null ao cancelar.
function open(title, build) {
  const dialog = el('dialog', 'app-prompt touch-dialog');
  const form = el('form');
  form.method = 'dialog';
  form.append(el('h2', '', title));
  dialog.append(form);
  document.body.append(dialog);
  return new Promise((resolve) => {
    let value = null;
    const done = (v) => {
      value = v;
      dialog.close();
    };
    build(form, done, dialog);
    dialog.addEventListener(
      'close',
      () => {
        dialog.remove();
        resolve(value);
      },
      { once: true },
    );
    dialog.showModal();
    form.querySelector('[data-focus]')?.focus();
  });
}
function actions(form, done, submit) {
  const row = el('div', 'actions');
  row.append(button('Cancelar', 'btn', () => done(null)));
  if (submit) row.append(submit);
  form.append(row);
}

export const groupRule = (g) =>
  g.min === g.max
    ? 'escolha ' + g.min
    : g.min
      ? 'escolha de ' + g.min + ' a ' + g.max
      : 'opcional, até ' + g.max;

export function chooseOptions(product) {
  return open(product.name, (form, done) => {
    const chosen = new Map(product.groups.map((g) => [g, new Set()]));
    const submit = el('button', 'btn primary');
    submit.type = 'submit';
    const refresh = () => {
      const missing = product.groups.find((g) => chosen.get(g).size < g.min);
      const extra = product.groups.reduce(
        (n, g) => n + g.options.filter((o) => chosen.get(g).has(o.id)).reduce((t, o) => t + o.price, 0),
        0,
      );
      submit.disabled = !!missing;
      submit.textContent = missing ? 'Falta: ' + missing.name : 'Adicionar · ' + money(product.price + extra);
    };
    for (const g of product.groups) {
      const box = el('fieldset', 'option-group');
      box.append(el('legend', '', g.name + ' (' + groupRule(g) + ')'));
      const grid = el('div', 'touch-grid');
      const set = chosen.get(g);
      const buttons = g.options.map((o) => {
        const b = button('', 'touch-option', () => {
          if (set.has(o.id)) set.delete(o.id);
          else {
            // Escolha única troca direto; em escolha múltipla, a mais antiga dá lugar à nova.
            if (set.size >= g.max) set.delete(set.values().next().value);
            if (g.max > 0) set.add(o.id);
          }
          buttons.forEach((x, i) => x.setAttribute('aria-pressed', String(set.has(g.options[i].id))));
          refresh();
        });
        b.append(el('b', '', o.name), el('span', '', o.price ? '+ ' + money(o.price) : 'incluso'));
        b.setAttribute('aria-pressed', 'false');
        return b;
      });
      grid.append(...buttons);
      box.append(grid);
      form.append(box);
    }
    form.querySelector('.touch-option')?.setAttribute('data-focus', '');
    form.onsubmit = (e) => {
      e.preventDefault();
      done(product.groups.flatMap((g) => g.options.filter((o) => chosen.get(g).has(o.id)).map((o) => o.id)));
    };
    refresh();
    actions(form, done, submit);
  });
}

export function chooseMethod(amount) {
  return open('Receber saldo de ' + money(amount), (form, done) => {
    const grid = el('div', 'touch-grid');
    for (const [key, label] of Object.entries(paymentLabels)) {
      if (key === 'fiado') continue;
      const b = button(label, 'touch-option', () => done(key));
      b.dataset.method = key;
      if (!grid.children.length) b.setAttribute('data-focus', '');
      grid.append(b);
    }
    form.append(el('p', 'app-prompt-message', 'Como o cliente vai pagar?'), grid);
    actions(form, done);
  });
}

export function pickProduct(find, initial = '') {
  return open('Consultar produto', (form, done) => {
    const label = el('label', 'field', 'Nome ou código');
    const input = el('input');
    input.name = 'q';
    input.autocomplete = 'off';
    input.value = initial;
    input.setAttribute('data-focus', '');
    label.append(input);
    const list = el('div', 'touch-list');
    list.setAttribute('role', 'listbox');
    let seq = 0,
      timer,
      found = [];
    const search = async () => {
      const mine = ++seq;
      try {
        const rows = await find(input.value.trim());
        if (mine !== seq) return;
        found = rows;
        list.replaceChildren(
          ...rows.map((p) => {
            const b = button('', 'touch-row', () => done(p));
            b.setAttribute('role', 'option');
            const name = el('span');
            name.append(el('b', '', p.name), el('small', '', 'Código ' + p.code));
            b.append(name, el('strong', '', money(p.price) + (p.saleUnit === 'kg' ? '/kg' : '')));
            return b;
          }),
        );
        if (!rows.length)
          list.append(el('p', 'empty', 'Nenhum produto encontrado. Confira o nome ou cadastre em Produtos.'));
      } catch (e) {
        if (mine === seq) list.replaceChildren(el('p', 'empty', e.message));
      }
    };
    input.oninput = () => {
      clearTimeout(timer);
      timer = setTimeout(search, 120);
    };
    form.onsubmit = (e) => {
      e.preventDefault();
      if (found.length === 1) done(found[0]);
    };
    form.append(label, list);
    actions(form, done);
    search();
  });
}

// Com balança configurada, lê sozinho até estabilizar; digitar o peso interrompe a leitura.
export function askWeight(product, readScale, { auto = false } = {}) {
  return open('Peso de ' + product.name, (form, done, dialog) => {
    const label = el('label', 'field', 'Peso líquido em kg');
    const input = el('input');
    input.name = 'weight';
    input.inputMode = 'decimal';
    input.placeholder = 'Ex.: 0,425';
    input.autocomplete = 'off';
    input.setAttribute('data-focus', '');
    label.append(input);
    const total = el('p', 'app-prompt-message', money(product.price) + ' por kg');
    const parse = () =>
      Number(
        input.value
          .trim()
          .replace(/\s*kg$/i, '')
          .replace(',', '.'),
      );
    const submit = el('button', 'btn primary', 'Adicionar');
    submit.type = 'submit';
    const refresh = () => {
      const n = parse();
      submit.disabled = !(n > 0);
      total.textContent =
        money(product.price) + ' por kg' + (n > 0 ? ' · total ' + money(Math.round(product.price * n)) : '');
    };
    const status = el('p', 'scale-status');
    status.setAttribute('role', 'status');
    let turn = 0;
    const capture = async (tries) => {
      const mine = ++turn;
      const stopped = () => mine !== turn || !dialog.isConnected;
      read.disabled = true;
      status.className = 'scale-status reading';
      status.textContent = 'Lendo a balança… coloque o produto e aguarde estabilizar.';
      for (let i = 0; i < tries && !stopped(); i++) {
        try {
          const weight = await readScale();
          if (stopped()) return;
          input.value = String(weight).replace('.', ',');
          status.className = 'scale-status ok';
          status.textContent = 'Peso estável. Enter para adicionar.';
          refresh();
          submit.focus();
          break;
        } catch (e) {
          if (stopped()) return;
          const waiting = /estável/i.test(e.message);
          if (waiting && i < tries - 1) continue;
          status.className = 'scale-status';
          status.textContent = waiting
            ? 'Nenhum peso estável. Confira o prato e leia de novo, ou digite o peso.'
            : 'Balança indisponível: ' + e.message + ' Digite o peso para continuar.';
          break;
        }
      }
      if (!stopped()) read.disabled = false;
    };
    const read = button('Ler balança', 'btn', () => capture(2));
    input.oninput = () => {
      turn++;
      read.disabled = false;
      status.textContent = '';
      status.className = 'scale-status';
      refresh();
    };
    form.onsubmit = (e) => {
      e.preventDefault();
      if (parse() > 0) done(parse());
    };
    form.append(label, total, status, read);
    refresh();
    actions(form, done, submit);
    if (auto) void capture(6);
  });
}
