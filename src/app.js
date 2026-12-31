import { preferences } from './platform.js';
import { readFavorites, chooseFavorites, quickProduct, quickCustomer } from './cashier-quick.js';
import { confirmPix } from './pix-dialog.js';
import { advancedPayment } from './checkout-ui.js';
import { startLive } from './realtime.js';
import { state, command, money, escape, searchOrders, searchProducts } from './api.js';
import { confirmDialog, promptDialog } from './dialogs.js';
import { askWeight, chooseMethod, chooseOptions, pickProduct } from './cashier-dialogs.js';
import { installGrid } from './cashier-grid.js';
import { toast } from './toast.js';
import { readComandaCode } from './comanda-code.js';
import { afterSale, hardware, openDrawer, printReceipt } from './receipt-actions.js';
const $ = (id) => document.getElementById(id);
let caixaAberto = false,
  data,
  order = null,
  selected = null,
  last = null,
  lastPrintableOrderId = null,
  qty = 1,
  busy = false,
  productSearchTimer = null;
const productCache = new Map();
const fmt = (n) => (n / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const qfmt = (n) =>
  n.toLocaleString('pt-BR', { minimumFractionDigits: Number.isInteger(n) ? 0 : 3, maximumFractionDigits: 3 });
const favoriteKey = () => 'pospdv-favorites:' + (data?.actor?.id || data?.actor?.name || 'local');
function renderQuickActions() {
  if (!data) return;
  const root = $('favorite-products');
  root.replaceChildren();
  for (const code of readFavorites(preferences, favoriteKey())) {
    const p = productCache.get(code);
    if (!p) continue;
    const b = document.createElement('button');
    b.className = 'btn';
    b.type = 'button';
    b.textContent = p.name;
    b.disabled = !caixaAberto;
    b.onclick = () => run(() => add(p.code));
    root.append(b);
  }
  $('undo-remove').disabled = !order?.lastRemovedId;
  $('quick-product').hidden = data.actor?.role !== 'admin' && !data.actor.catalogAllowed;
  $('quick-customer').disabled = !caixaAberto || !!order?.delivery;
}
function showProductResults(products) {
  const root = $('product-search-results');
  root.replaceChildren();
  root.hidden = !products.length;
  for (const p of products) {
    productCache.set(p.code, p);
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'search-result';
    b.setAttribute('role', 'option');
    b.textContent = p.name + ' · ' + money(p.price) + ' · ' + p.code;
    b.onclick = () => {
      root.hidden = true;
      $('barcode').value = '';
      run(() => add(p.code, p));
    };
    root.append(b);
  }
}
async function findProducts(query, limit = 20) {
  const result = await searchProducts({ q: query, limit });
  for (const p of result.products || []) productCache.set(p.code, p);
  return result.products || [];
}
async function loadFavorites() {
  const codes = readFavorites(preferences, favoriteKey());
  if (!codes.length) return;
  const result = await searchProducts({ codes, limit: codes.length });
  for (const p of result.products || []) productCache.set(p.code, p);
  renderQuickActions();
}
function render() {
  $('atendente').textContent = data?.actor?.name || 'ADMIN';
  if (data?.actor && data.actor.role !== 'admin') {
    for (const b of document.querySelectorAll('.nav button'))
      if (
        ['Produtos', 'Estoque', 'BI'].includes(b.textContent.trim()) &&
        !(b.textContent.trim() === 'Produtos' && data.actor.catalogAllowed)
      )
        b.hidden = true;
    document.querySelector('[aria-label="Configurações"]').hidden = true;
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
        a.hidden = true;
  }
  const shift = data?.shifts?.find((x) =>
    data.multiCash ? x.id === data.currentShiftId : x.closedAt == null,
  );
  caixaAberto = !!shift;
  $('cash-text').textContent = shift ? 'CAIXA ABERTO' : 'CAIXA FECHADO';
  $('cash-state').classList.toggle('closed', !shift);
  $('banner').classList.toggle('fechado', !shift);
  $('abrir-caixa').hidden = !!shift;
  $('banner-text').textContent = !shift
    ? 'Caixa fechado — abra o turno para vender'
    : last?.name || 'Caixa livre';
  $('barcode').disabled = !shift;
  $('barcode').placeholder = shift ? '' : 'Abra o caixa para registrar vendas';
  $('foto').style.backgroundImage = last?.image ? 'url(' + last.image + ')' : '';
  $('foto').classList.toggle('tem', !!last?.image);
  $('foto').textContent = last?.image ? '' : last?.name || 'Leia um código para começar';
  $('qtd').textContent = qfmt(qty);
  $('unit').textContent = fmt(last?.price || 0);
  $('tot').textContent = fmt((last?.price || 0) * qty);
  const items = order?.items || [];
  $('itens').innerHTML = items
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
    .join('');
  renderQuickActions();
  $('count').textContent = '(' + items.length + ' itens)';
  $('subtotal').textContent = money(order?.subtotal || 0);
  $('promotion-total').hidden = !order?.promotionDiscount;
  $('promotion-amount').textContent = '-' + money(order?.promotionDiscount || 0);
  $('service-total').hidden = !order?.serviceFee;
  $('service-amount').textContent = money(order?.serviceFee || 0);
  $('total').textContent = money(order?.total || 0);
  $('cliente-atual').textContent = 'Cliente: ' + (order?.customer || 'Consumidor Final') + ' (F6)';
  $('comanda-atual').textContent = order
    ? 'Comanda #' +
      order.number +
      (order.card ? ' • Comanda ' + order.card : '') +
      (order.waiter ? ' • Garçom: ' + order.waiter : '') +
      (order.table ? ' • ' + (data?.tables.find((t) => t.id === order.table)?.name || 'Mesa') : '')
    : 'Mesa/Comanda: —';
}
const grid = installGrid({
  search: searchProducts,
  onPick: async (p) => {
    await run(() => add(p.code, p));
    // Devolve o foco ao leitor de código; em tela de toque isso abriria o teclado à toa.
    if (matchMedia('(pointer: fine)').matches && !document.querySelector('dialog[open]'))
      $('barcode').focus();
  },
  remember: (p) => productCache.set(p.code, p),
  enabled: () => caixaAberto,
});
let devices = {};
async function loadDevices() {
  try {
    // Consulta de fundo: sessão encerrada aqui não redireciona, quem decide é a próxima ação.
    const quiet = async (path) => {
      const r = await fetch('/api/hardware' + path, { cache: 'no-store' });
      if (!r.ok) throw Error('Equipamentos indisponíveis');
      return r.json();
    };
    devices = await quiet('');
    $('open-drawer').hidden = !devices.drawer;
    const { jobs } = await quiet('/jobs');
    const stuck = jobs.filter(
      (j) => ['failed', 'uncertain'].includes(j.status) && j.orderId && !j.drawerOnly,
    ).length;
    const el = $('print-alert');
    el.hidden = !stuck;
    el.textContent = stuck === 1 ? '1 cupom não impresso' : stuck + ' cupons não impressos';
  } catch {}
}
async function refresh() {
  data = await state({ compact: true });
  lastPrintableOrderId ||= data.orders
    .filter((item) => item.status === 'paid')
    .sort((a, b) => (b.paidAt || 0) - (a.paidAt || 0))[0]?.id;
  const saved = sessionStorage.getItem('pospdv-order');
  order = data.orders.find((o) => o.id === saved && o.status === 'open') || null;
  render();
  void loadFavorites();
  void loadDevices();
  void grid.refresh();
}
async function ensure() {
  if (!order) {
    order = await command('order.open', {});
    sessionStorage.setItem('pospdv-order', order.id);
  }
  return order;
}
const acceptsService = () =>
  confirmDialog('O cliente aceita a taxa de serviço de ' + money(order.serviceFee) + '?', {
    title: 'Taxa de serviço',
    ok: 'Aceita',
    cancel: 'Não aceita',
  });
async function finish(orderId) {
  lastPrintableOrderId = orderId;
  sessionStorage.removeItem('pospdv-order');
  last = null;
  selected = null;
  // Sem esperar: o caixa já pode atender o próximo cliente enquanto o cupom sai.
  void afterSale(orderId, { admin: data?.actor?.role === 'admin' });
}
async function run(fn) {
  if (busy || !data) return;
  busy = true;
  try {
    await fn();
    await refresh();
  } catch (e) {
    toast(e.message, { error: true });
  } finally {
    busy = false;
  }
}
const readScale = async () => (await hardware('/weight', {})).weight;
async function add(code, knownProduct = null) {
  if (!caixaAberto) throw Error('Caixa fechado. Abra o turno no Financeiro antes de vender.');
  let p = knownProduct || productCache.get(code.trim()),
    label = null,
    weightedQty = null;
  if (!p && /^2\d{12}$/.test(code.trim())) {
    const res = await fetch('/api/hardware/label', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: code.trim() }),
    });
    const v = await res.json();
    if (!res.ok) throw Error(v.error);
    p = (await findProducts(v.code, 1))[0];
    label = code.trim();
    weightedQty = v.qty;
  }
  if (!p) p = (await findProducts(code.trim(), 1))[0];
  if (!p) throw Error('Produto não encontrado: ' + code);
  productCache.set(p.code, p);
  const options = p.groups.length ? await chooseOptions(p) : [];
  if (!options) return;
  let quantity = weightedQty ?? qty;
  if (p.saleUnit === 'kg' && !label) {
    quantity = await askWeight(p, readScale, { auto: devices.scale });
    if (quantity === null) return;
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
    const result = await searchProducts({ browse: true, limit: 50 });
    const products = result.products || [];
    const value = await chooseFavorites(products, readFavorites(preferences, favoriteKey()));
    if (value) preferences.setItem(favoriteKey(), JSON.stringify(value));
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
$('open-drawer').onclick = () => openDrawer().catch((e) => toast(e.message, { error: true }));
const actions = {
  F5: () => $('barcode').focus(),
  F2: async () => {
    const typed = $('barcode').value;
    const p = await pickProduct(
      async (q) => (q ? findProducts(q, 50) : (await searchProducts({ browse: true, limit: 50 })).products),
      typed,
    );
    if (!p) return;
    $('barcode').value = '';
    showProductResults([]);
    await add(p.code, p);
  },
  F6: async () => {
    const c = await promptDialog('Nome do cliente:', order?.customer || '');
    if (c !== null) {
      const o = await ensure();
      await command('order.customer', { id: o.id, customer: c });
    }
  },
  F7: async () => {
    if (!order) return;
    const v = await promptDialog('Desconto em reais:', String(order.discount / 100), {
      inputMode: 'decimal',
    });
    if (v === null || !v.trim()) return;
    const amount = Math.round(Number(v.replace(',', '.')) * 100);
    const reason = amount ? await promptDialog('Motivo do desconto:') : '';
    if (amount && !reason?.trim()) return;
    await command('order.discount', { id: order.id, amount, reason });
  },
  F8: async () => {
    if (!order) return;
    if (!order.items.some((i) => !i.sent)) return toast('Todos os itens já foram enviados.');
    if (await confirmDialog('Enviar os itens pendentes à cozinha?', { ok: 'Enviar' })) {
      await command('order.send', { id: order.id });
      toast('Itens enviados à cozinha.');
    }
  },
  F9: async () => {
    if (!caixaAberto) throw Error('Caixa fechado. Abra o turno no Financeiro antes de finalizar a venda.');
    if (!order?.items.length) return;
    if (!order.payments.length && order.serviceEnabled && order.serviceFee && !(await acceptsService())) {
      await command('order.service', { id: order.id, enabled: false });
      await refresh();
    }
    if (order.payments.length) {
      const remaining = order.total - order.payments.reduce((n, p) => n + p.amount, 0);
      const method = await chooseMethod(remaining);
      if (!method) return;
      const payments = [{ method, amount: remaining }];
      if (!(await confirmPix(data.settings?.pix, order, payments))) return;
      if (!(await confirmDialog('Registrar o recebimento de ' + money(remaining) + '?', { ok: 'Registrar' })))
        return;
      await command('order.pay', { id: order.id, payments });
      return finish(order.id);
    }
    const checkout = await advancedPayment(order, data);
    if (!checkout) return;
    await command('order.pay', { id: order.id, checkout });
    await finish(order.id);
  },
  F10: async () => {
    if (!caixaAberto || !order?.items.length) throw Error('Abra o caixa e adicione itens');
    if (order.serviceEnabled && order.serviceFee && !(await acceptsService())) {
      await command('order.service', { id: order.id, enabled: false });
      await refresh();
    }
    if (order.payments.length) return actions.F9();
    const checkout = await advancedPayment(order, data);
    if (!checkout) return;
    await command('order.pay', { id: order.id, checkout });
    await finish(order.id);
  },
  F11: async () => {
    const orderId = order?.id || lastPrintableOrderId;
    if (!orderId) throw Error('Não há venda disponível para imprimir');
    void printReceipt(orderId);
  },
  Delete: async () => {
    if (order && selected) await command('order.remove', { id: order.id, itemId: selected });
    selected = null;
  },
  F12: async () => {
    if (!order) return;
    const reason = await promptDialog('Motivo do cancelamento:');
    if (reason?.trim()) {
      const cancelled = await command('order.cancel', { id: order.id, reason });
      const names = (rows) => rows.map((x) => qfmt(x.qty) + '× ' + x.name).join(', ');
      const stock = cancelled.cancelStock;
      toast(
        'Venda cancelada.' +
          (stock?.returned.length ? ' Voltou ao estoque: ' + names(stock.returned) + '.' : '') +
          (stock?.lost.length ? ' Registrado como perda: ' + names(stock.lost) + '.' : ''),
      );
      sessionStorage.removeItem('pospdv-order');
      last = null;
      selected = null;
    }
  },
};
$('barcode').addEventListener('input', () => {
  clearTimeout(productSearchTimer);
  const query = $('barcode').value.trim();
  if (!query) {
    showProductResults([]);
    return;
  }
  productSearchTimer = setTimeout(async () => {
    try {
      showProductResults(await findProducts(query));
    } catch (error) {
      showProductResults([]);
      toast(error.message, { error: true });
    }
  }, 120);
});
$('barcode').addEventListener('keydown', async (e) => {
  if (e.key === 'Enter' && e.target.value) {
    const c = e.target.value;
    e.target.value = '';
    clearTimeout(productSearchTimer);
    showProductResults([]);
    const number = readComandaCode(c);
    if (number) return run(() => openTicket(number));
    try {
      const products = await findProducts(c, 10);
      const exact = products.find((p) => p.code.toLowerCase() === c.trim().toLowerCase());
      if (exact || products.length === 1) run(() => add((exact || products[0]).code, exact || products[0]));
      else showProductResults(products);
    } catch (error) {
      toast(error.message, { error: true });
    }
  }
});
$('mais').onclick = () => {
  qty = Math.min(1000, qty + 1);
  render();
};
$('menos').onclick = () => {
  qty = Math.max(1, qty - 1);
  render();
};
$('itens').onclick = (e) => {
  const t = e.target.closest('tr');
  if (t) {
    selected = t.dataset.id;
    render();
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
const ticketStatus = { paid: 'já foi paga', cancelled: 'foi cancelada', merged: 'já entrou em outra conta' };
// Cupom da balança passado no leitor: abre a conta ou, com outra em andamento, junta para pagar de uma vez.
async function openTicket(number) {
  const { orders } = await searchOrders({ q: '#' + number, limit: 20 });
  const found = orders.find((o) => o.number === number);
  if (!found) throw Error('Comanda ' + number + ' não encontrada');
  if (found.status !== 'open') throw Error('A comanda ' + number + ' ' + ticketStatus[found.status] + '.');
  if (order?.id === found.id) return toast('A comanda ' + number + ' já está na tela.');
  const current = order?.status === 'open' && order.items.length && !order.payments.length ? order : null;
  if (
    current &&
    (await confirmDialog(
      'Já existe a comanda ' + current.number + ' na tela, de ' + money(current.total) + '.',
      { title: 'Juntar a comanda ' + number + '?', ok: 'Juntar', cancel: 'Abrir separada' },
    ))
  ) {
    order = await command('order.join', { from: found.id, to: current.id });
    toast('Comanda ' + number + ' juntada.');
    return;
  }
  sessionStorage.setItem('pospdv-order', found.id);
  selected = null;
  last = null;
}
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
        const number = readComandaCode(f.q.value);
        if (number) {
          d.returnValue = 'ticket:' + number;
          d.close();
        } else if (found.length === 1) {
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
      else if (v.startsWith('ticket:')) resolve({ ticket: Number(v.slice(7)) });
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
  if (r.ticket) return openTicket(r.ticket);
  const o = r.order || (await command('order.open', { card: r.card }));
  sessionStorage.setItem('pospdv-order', o.id);
  selected = null;
  last = null;
};
$('retomar').onclick = () => run(actions.F3);
function clock() {
  const d = new Date();
  $('clock').textContent =
    d.toLocaleDateString('pt-BR') +
    '  ' +
    d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
}
clock();
setInterval(clock, 1000);
startLive({
  refresh,
  canRefresh: () => !busy,
  status: (s) => {
    $('realtime-status').textContent = s === 'live' ? 'Tempo real' : 'Reconectando…';
  },
});
$('barcode').focus();

document.querySelector('.btn-sair').onclick = async () => {
  if (!(await confirmDialog('Encerrar sessão?', { ok: 'Sair' }))) return;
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
