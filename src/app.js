import {
  readFavorites,
  chooseFavorites,
  chooseProduct,
  quickProduct,
  quickCustomer,
} from './cashier-quick.js';
import { confirmPix } from './pix-dialog.js';
import { advancedPayment } from './checkout-ui.js';
import { startLive } from './realtime.js';
import {
  state,
  stateRevision,
  commandStatus,
  command,
  queryProducts,
  money,
  escape,
  searchOrders,
} from './api.js';
import { patchHTML, reconcileRows, setText, setFlag } from './dom-patch.js';
const $ = (id) => document.getElementById(id);
let caixaAberto = false,
  data,
  order = null,
  selected = null,
  last = null,
  qty = 1,
  busy = false;
let productsByCode = new Map();
const fmt = (n) => (n / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const qfmt = (n) =>
  n.toLocaleString('pt-BR', { minimumFractionDigits: Number.isInteger(n) ? 0 : 3, maximumFractionDigits: 3 });
const favoriteKey = () => 'pospdv-favorites:' + (data?.actor?.id || data?.actor?.name || 'local');
function renderQuickActions() {
  if (!data) return;
  const root = $('favorite-products');
  const favorites = readFavorites(localStorage, favoriteKey())
    .map((code) => productsByCode.get(code))
    .filter((p) => p?.active);
  reconcileRows(
    root,
    favorites,
    (p) => p.code,
    (p) => JSON.stringify([p.name, caixaAberto]),
    (p) => {
      const b = document.createElement('button');
      b.className = 'btn';
      b.type = 'button';
      b.textContent = p.name;
      b.disabled = !caixaAberto;
      b.onclick = () => run(() => add(p.code));
      return b;
    },
  );
  setFlag($('undo-remove'), 'disabled', !order?.lastRemovedId);
  setFlag($('quick-product'), 'hidden', data.actor?.role !== 'admin' && !data.actor.catalogAllowed);
  setFlag($('quick-customer'), 'disabled', !caixaAberto || !!order?.delivery);
}
function renderQuantity() {
  setText($('qtd'), qfmt(qty));
  setText($('unit'), fmt(last?.price || 0));
  setText($('tot'), fmt((last?.price || 0) * qty));
}
function render() {
  setText($('atendente'), data?.actor?.name || 'ADMIN');
  if (data?.actor && data.actor.role !== 'admin') {
    for (const b of document.querySelectorAll('.nav button'))
      if (
        ['Produtos', 'Estoque', 'BI'].includes(b.textContent.trim()) &&
        !(b.textContent.trim() === 'Produtos' && data.actor.catalogAllowed)
      )
        setFlag(b, 'hidden', true);
    setFlag(document.querySelector('[aria-label="Configurações"]'), 'hidden', true);
    for (const a of document.querySelectorAll('#menu a'))
      if (
        [
          'catalogo.html',
          'estoque.html',
          'fichas.html',
          'lotes.html',
          'relatorios.html',
          'configuracoes.html',
          'garcom.html',
        ].includes(a.getAttribute('href')) &&
        !(a.getAttribute('href') === 'catalogo.html' && data.actor.catalogAllowed) &&
        !(data.actor.role === 'manager' && a.getAttribute('href') === 'relatorios.html')
      )
        setFlag(a, 'hidden', true);
  }
  const shift = data?.shifts?.find((x) =>
    data.multiCash ? x.id === data.currentShiftId : x.closedAt == null,
  );
  caixaAberto = !!shift;
  setText($('cash-text'), shift ? 'CAIXA ABERTO' : 'CAIXA FECHADO');
  $('cash-state').classList.toggle('closed', !shift);
  $('banner').classList.toggle('fechado', !shift);
  setFlag($('abrir-caixa'), 'hidden', !!shift);
  setText(
    $('banner-text'),
    !shift ? 'Caixa fechado — abra o turno para vender' : last?.name || 'Caixa livre',
  );
  setFlag($('barcode'), 'disabled', !shift);
  setFlag($('barcode'), 'placeholder', shift ? '' : 'Abra o caixa para registrar vendas');
  const photo = last?.image ? 'url("' + last.image + '")' : '';
  if ($('foto').style.backgroundImage !== photo) $('foto').style.backgroundImage = photo;
  $('foto').classList.toggle('tem', !!last?.image);
  setText($('foto'), last?.image ? '' : last?.name || 'Leia um código para começar');
  renderQuantity();
  const items = order?.items || [];
  patchHTML(
    $('itens'),
    items
      .map(
        (i, n) =>
          '<tr class="' +
          (selected === i.id ? 'sel' : '') +
          '" data-id="' +
          escape(i.id) +
          '"><td>' +
          (n + 1) +
          '</td><td>' +
          escape(i.name) +
          (i.options.length ? ' + ' + escape(i.options.join(', ')) : '') +
          '</td><td>' +
          qfmt(i.qty) +
          '</td><td>' +
          fmt(i.price) +
          '</td><td class="r">' +
          fmt(i.total) +
          '</td></tr>',
      )
      .join(''),
  );
  renderQuickActions();
  setText($('count'), '(' + items.length + ' itens)');
  setText($('subtotal'), money(order?.subtotal || 0));
  setFlag($('promotion-total'), 'hidden', !order?.promotionDiscount);
  setText($('promotion-amount'), '-' + money(order?.promotionDiscount || 0));
  setFlag($('service-total'), 'hidden', !order?.serviceFee);
  setText($('service-amount'), money(order?.serviceFee || 0));
  setText($('total'), money(order?.total || 0));
  setText($('cliente-atual'), 'Cliente: ' + (order?.customer || 'Consumidor Final') + ' (F6)');
  setText(
    $('comanda-atual'),
    order
      ? 'Comanda #' +
          order.number +
          (order.card ? ' • Comanda ' + order.card : '') +
          (order.waiter ? ' • Garçom: ' + order.waiter : '') +
          (order.table ? ' • ' + (data?.tables.find((t) => t.id === order.table)?.name || 'Mesa') : '')
      : 'Mesa/Comanda: —',
  );
}
async function refresh(force = false) {
  const initial = !data;
  data = await state('cashier', force);
  const favorites = readFavorites(localStorage, favoriteKey());
  productsByCode = new Map(
    (await queryProducts({ codes: favorites, active: true })).products.map((p) => [p.code, p]),
  );
  const saved = sessionStorage.getItem('pospdv-order');
  order = data.orders.find((o) => o.id === saved && o.status === 'open') || null;
  render();
  if (
    initial &&
    caixaAberto &&
    document.activeElement === document.body &&
    !document.querySelector('dialog[open]')
  )
    $('barcode').focus();
}
async function ensure() {
  if (!order) {
    order = await command('order.open', {});
    sessionStorage.setItem('pospdv-order', order.id);
  }
  return order;
}
async function run(fn) {
  if (busy || !data) return;
  busy = true;
  const before = commandStatus().sequence;
  try {
    await fn();
    const after = commandStatus();
    if (
      after.sequence !== before &&
      (after.revision === null || stateRevision() === null || stateRevision() < after.revision)
    )
      await refresh();
  } catch (e) {
    alert(e.message);
  } finally {
    busy = false;
  }
}
async function add(code) {
  if (!caixaAberto) throw Error('Caixa fechado. Abra o turno no Financeiro antes de vender.');
  let p = (await queryProducts({ codes: [code.trim()], active: true })).products[0],
    label = null,
    weightedQty = null;
  if (p && !p.active) p = null;
  if (!p && /^2\d{12}$/.test(code.trim())) {
    const res = await fetch('/api/hardware/label', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: code.trim() }),
    });
    const v = await res.json();
    if (!res.ok) throw Error(v.error);
    p = (await queryProducts({ codes: [v.code], active: true })).products[0];
    if (p && !p.active) p = null;
    label = code.trim();
    weightedQty = v.qty;
  }
  if (!p) throw Error('Produto não encontrado: ' + code);
  const options = [];
  for (const g of p.groups) {
    const list = g.options.map((a, i) => i + 1 + '. ' + a.name + ' (' + money(a.price) + ')').join('\n');
    const val = prompt(
      g.name + ' — escolha ' + g.min + ' a ' + g.max + ' (números separados por vírgula)\n' + list,
      '',
    );
    if (val === null) return;
    const indices = val.trim() ? val.split(',').map((x) => Number(x.trim()) - 1) : [];
    if (indices.some((i) => !Number.isInteger(i) || !g.options[i])) throw Error('Adicional inválido');
    options.push(...indices.map((i) => g.options[i].id));
  }
  let quantity = weightedQty ?? qty;
  if (p.saleUnit === 'kg' && !label) {
    const raw = prompt(
      'Peso líquido em kg (ex.: 0,425). Digite ou utilize leitor teclado. Para ler serial configurada, digite SERIAL:',
    );
    if (raw === null) return;
    if (raw.trim().toUpperCase() === 'SERIAL') {
      const res = await fetch('/api/hardware/weight', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
      });
      const result = await res.json();
      if (!res.ok) throw Error(result.error);
      quantity = result.weight;
    } else
      quantity = Number(
        raw
          .trim()
          .replace(/\s*kg$/i, '')
          .replace(',', '.'),
      );
  }
  const o = await ensure();
  order = await command('order.add', {
    id: o.id,
    code: p.code,
    qty: quantity,
    options,
    ...(label ? { label } : {}),
  });
  last = p;
  selected = order.items.at(-1).id;
  qty = 1;
}
$('edit-favorites').onclick = () =>
  run(async () => {
    const value = await chooseFavorites(readFavorites(localStorage, favoriteKey()));
    if (value) {
      localStorage.setItem(favoriteKey(), JSON.stringify(value));
      productsByCode = new Map(
        (await queryProducts({ codes: value, active: true })).products.map((p) => [p.code, p]),
      );
      renderQuickActions();
    }
  });
$('quick-product').onclick = () =>
  run(async () => {
    const value = await quickProduct($('barcode').value);
    if (!value) return;
    const p = await command('product.save', value);
    await refresh();
    $('barcode').value = p.code;
    $('barcode').focus();
  });
$('quick-customer').onclick = () =>
  run(async () => {
    const value = await quickCustomer(data.customers || []);
    if (!value) return;
    const o = await ensure();
    await command('order.customer', { id: o.id, ...value });
  });
async function undoRemove() {
  if (!order?.lastRemovedId) return;
  await command('order.undoRemove', { id: order.id, itemId: order.lastRemovedId });
}
$('undo-remove').onclick = () => run(undoRemove);
const actions = {
  F5: () => $('barcode').focus(),
  F2: async () => {
    const c = await chooseProduct();
    if (c) await add(c);
  },
  F6: async () => {
    const c = prompt('Nome do cliente:', order?.customer || '');
    if (c !== null) {
      const o = await ensure();
      await command('order.customer', { id: o.id, customer: c });
    }
  },
  F7: async () => {
    if (!order) return;
    const v = prompt('Desconto em reais:', String(order.discount / 100));
    if (v === null || !v.trim()) return;
    const amount = Math.round(Number(v.replace(',', '.')) * 100);
    const reason = amount ? prompt('Motivo do desconto:') : '';
    if (amount && !reason?.trim()) return;
    await command('order.discount', { id: order.id, amount, reason });
  },
  F8: async () => {
    if (!order) return;
    if (confirm('Enviar os itens pendentes à cozinha?')) await command('order.send', { id: order.id });
  },
  F9: async () => {
    if (!caixaAberto) throw Error('Caixa fechado. Abra o turno no Financeiro antes de finalizar a venda.');
    if (!order?.items.length) return;
    if (
      !order.payments.length &&
      order.serviceEnabled &&
      order.serviceFee &&
      !confirm('Cliente aceita a taxa de serviço de ' + money(order.serviceFee) + '?')
    ) {
      await command('order.service', { id: order.id, enabled: false });
      await refresh();
    }
    const raw = prompt(
      'Pagamento: dinheiro=cash, Pix=pix, crédito=credit, débito=debit. Para dividir, use pix:10,00;cash:20,00',
      '',
    );
    if (!raw?.trim()) return;
    const remaining = order.total - order.payments.reduce((n, p) => n + p.amount, 0);
    const payments = raw.includes(':')
      ? raw.split(';').map((x) => {
          const [method, v] = x.split(':');
          return { method: method.trim(), amount: Math.round(Number(v?.trim().replace(',', '.')) * 100) };
        })
      : [{ method: raw.trim(), amount: remaining }];
    if (!(await confirmPix(data.settings?.pix, order, payments))) return;
    if (confirm('Registrar pagamento manual de ' + money(remaining) + '?')) {
      await command('order.pay', { id: order.id, payments });
      sessionStorage.removeItem('pospdv-order');
      last = null;
      selected = null;
    }
  },
  F10: async () => {
    if (!caixaAberto || !order?.items.length) throw Error('Abra o caixa e adicione itens');
    if (
      order.serviceEnabled &&
      order.serviceFee &&
      !confirm('Cliente aceita a taxa de serviço de ' + money(order.serviceFee) + '?')
    ) {
      await command('order.service', { id: order.id, enabled: false });
      await refresh();
    }
    if (order.payments.length) return actions.F9();
    const checkout = await advancedPayment(order, data);
    if (!checkout) return;
    await command('order.pay', { id: order.id, checkout });
    sessionStorage.removeItem('pospdv-order');
    last = null;
    selected = null;
  },
  F11: () => {
    if (order) sessionStorage.setItem('pospdv-print-order', order.id);
    location.href = 'equipamentos.html';
  },
  Delete: async () => {
    if (order && selected) await command('order.remove', { id: order.id, itemId: selected });
    selected = null;
  },
  F12: async () => {
    if (!order) return;
    const reason = prompt('Motivo do cancelamento:');
    if (reason?.trim()) {
      await command('order.cancel', { id: order.id, reason });
      sessionStorage.removeItem('pospdv-order');
      last = null;
      selected = null;
    }
  },
};
$('barcode').addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && e.target.value) {
    const c = e.target.value;
    e.target.value = '';
    run(() => add(c));
  }
});
$('mais').onclick = () => {
  qty = Math.min(1000, qty + 1);
  renderQuantity();
};
$('menos').onclick = () => {
  qty = Math.max(1, qty - 1);
  renderQuantity();
};
$('itens').onclick = (e) => {
  const t = e.target.closest('tr');
  if (t) {
    selected = t.dataset.id;
    for (const row of $('itens').rows) row.classList.toggle('sel', row.dataset.id === selected);
  }
};
document.addEventListener('keydown', (e) => {
  if (document.querySelector('dialog[open]')) return;
  if (e.ctrlKey && e.key.toLowerCase() === 'z' && !e.target.matches('input,textarea')) {
    e.preventDefault();
    run(undoRemove);
    return;
  }
  if (actions[e.key] && !(e.key === 'Delete' && e.target.matches('input,textarea'))) {
    e.preventDefault();
    run(actions[e.key]);
  }
});
document
  .querySelectorAll('.keys button')
  .forEach((b) => (b.onclick = () => run(actions[b.dataset.k] || (() => {}))));
// Busca global de comandas abertas no caixa (F3): número do pedido, nº do cartão, cliente ou mesa.
// Se o cartão digitado não estiver aberto, oferece abrir uma comanda nova com esse número.
function pickOrder() {
  return new Promise((resolve) => {
    const d = document.createElement('dialog');
    d.className = 'approval-dialog order-search';
    d.innerHTML =
      '<form method="dialog"><h2>Buscar comanda</h2>' +
      '<label class="field">Nº do pedido, comanda, cliente ou mesa' +
      '<input name="q" autocomplete="off" autofocus /></label>' +
      '<div class="search-results" role="listbox" style="max-height:50vh;overflow:auto"></div>' +
      '<div class="formrow"><button value="cancel" class="btn" formnovalidate>Fechar</button>' +
      '<button value="new" class="btn primary" name="new" hidden>Abrir comanda</button></div></form>';
    document.body.append(d);
    const f = d.querySelector('form'),
      list = d.querySelector('.search-results'),
      newBtn = f.elements.new;
    let seq = 0,
      found = [],
      timer;
    const card = () => f.q.value.trim().replace(/^#/, '').toUpperCase();
    const search = async () => {
      const my = ++seq;
      try {
        const r = await searchOrders({ q: f.q.value, status: 'open', limit: 20 });
        if (my !== seq) return;
        found = r.orders;
        list.innerHTML = found.length
          ? found
              .map(
                (o, i) =>
                  '<button type="button" class="btn detail-line" style="width:100%" data-i="' +
                  i +
                  '"><span>#' +
                  o.number +
                  (o.card ? ' · Comanda ' + escape(o.card) : '') +
                  (o.tableName ? ' · ' + escape(o.tableName) : '') +
                  (o.customer ? ' · ' + escape(o.customer) : '') +
                  '</span><b>' +
                  money(o.total) +
                  '</b></button>',
              )
              .join('')
          : '<p class="empty">Nenhuma comanda aberta encontrada.</p>';
        const c = card();
        newBtn.hidden = !/^[0-9A-Z-]{1,20}$/.test(c) || found.some((o) => o.card === c);
        newBtn.textContent = 'Abrir comanda ' + c;
      } catch (e) {
        list.textContent = e.message;
      }
    };
    f.q.oninput = () => {
      clearTimeout(timer);
      timer = setTimeout(search, 150);
    };
    f.q.onkeydown = (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        if (found.length === 1) {
          d.returnValue = 'pick:0';
          d.close();
        } else if (!newBtn.hidden) {
          d.returnValue = 'new';
          d.close();
        }
      }
    };
    list.onclick = (e) => {
      const b = e.target.closest('[data-i]');
      if (!b) return;
      d.returnValue = 'pick:' + b.dataset.i;
      d.close();
    };
    d.addEventListener('close', () => {
      const v = d.returnValue;
      const c = card();
      d.remove();
      if (v.startsWith('pick:')) resolve({ order: found[Number(v.slice(5))] });
      else if (v === 'new') resolve({ card: c });
      else resolve(null);
    });
    d.showModal();
    search();
  });
}
actions.F3 = async () => {
  const r = await pickOrder();
  if (!r) return;
  const o = r.order || (await command('order.open', { card: r.card }));
  sessionStorage.setItem('pospdv-order', o.id);
  selected = null;
  last = null;
  await refresh();
};
$('retomar').onclick = () => run(actions.F3);
function clock() {
  const d = new Date();
  setText(
    $('clock'),
    d.toLocaleDateString('pt-BR') +
      '  ' +
      d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }),
  );
}
clock();
setInterval(clock, 1000);
startLive({
  refresh,
  interests: ['orders', 'products', 'tables', 'shifts', 'customers', 'drivers', 'zones', 'accounts'],
  snapshotRevision: stateRevision,
  canRefresh: () => !busy,
  status: (s) => {
    setText($('realtime-status'), s === 'live' ? 'Tempo real' : 'Reconectando…');
  },
});
$('barcode').focus();

document.querySelector('.btn-sair').onclick = async () => {
  if (!confirm('Encerrar sessão?')) return;
  const s = await (await fetch('/api/auth/status')).json();
  if (s.required) {
    await fetch('/api/auth/logout', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    });
    location.replace('/login.html');
  } else location.reload();
};

const menuBtn = $('menu-btn'),
  menu = $('menu');
menuBtn.onclick = (e) => {
  e.stopPropagation();
  menu.hidden = !menu.hidden;
  menuBtn.setAttribute('aria-expanded', String(!menu.hidden));
};
document.addEventListener('click', (e) => {
  if (!menu.hidden && !menu.contains(e.target)) {
    menu.hidden = true;
    menuBtn.setAttribute('aria-expanded', 'false');
  }
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !menu.hidden) {
    menu.hidden = true;
    menuBtn.setAttribute('aria-expanded', 'false');
    menuBtn.focus();
  }
});
