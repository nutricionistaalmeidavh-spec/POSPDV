import { startLive } from './realtime.js';
import { state, command, money, escape } from './api.js';
const $ = (id) => document.getElementById(id);
let caixaAberto = false,
  data,
  order = null,
  selected = null,
  last = null,
  qty = 1,
  busy = false;
const fmt = (n) => (n / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const qfmt = (n) =>
  n.toLocaleString('pt-BR', { minimumFractionDigits: Number.isInteger(n) ? 0 : 3, maximumFractionDigits: 3 });
function render() {
  $('atendente').textContent = data?.actor?.name || 'ADMIN';
  if (data?.actor?.role === 'cashier') {
    for (const b of document.querySelectorAll('.nav button'))
      if (['Produtos', 'Estoque', 'BI'].includes(b.textContent.trim())) b.hidden = true;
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
        ].includes(a.getAttribute('href'))
      )
        a.hidden = true;
  }
  const shift = data?.shifts?.find((x) => x.closedAt == null);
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
  $('count').textContent = '(' + items.length + ' itens)';
  $('subtotal').textContent = money(order?.subtotal || 0);
  $('total').textContent = money(order?.total || 0);
  $('cliente-atual').textContent = 'Cliente: ' + (order?.customer || 'Consumidor Final') + ' (F6)';
  $('comanda-atual').textContent = order
    ? 'Comanda #' +
      order.number +
      (order.table ? ' • ' + (data?.tables.find((t) => t.id === order.table)?.name || 'Mesa') : '')
    : 'Mesa/Comanda: —';
}
async function refresh() {
  data = await state();
  const saved = sessionStorage.getItem('pospdv-order');
  order = data.orders.find((o) => o.id === saved && o.status === 'open') || null;
  render();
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
  try {
    await fn();
    await refresh();
  } catch (e) {
    alert(e.message);
  } finally {
    busy = false;
  }
}
async function add(code) {
  if (!caixaAberto) throw Error('Caixa fechado. Abra o turno no Financeiro antes de vender.');
  let p = data.products.find((x) => x.code === code.trim() && x.active),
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
    p = data.products.find((x) => x.code === v.code && x.active);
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
const actions = {
  F5: () => $('barcode').focus(),
  F2: async () => {
    const products = data.products.filter((p) => p.active);
    if (!products.length) {
      alert('Catálogo vazio. Cadastre produtos no módulo de cadastro (contrato em docs/P0-P4.md).');
      return;
    }
    const c = prompt(
      products.map((p) => p.code + ' — ' + p.name + ' — ' + money(p.price)).join('\n') + '\nCódigo:',
    );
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
    const raw = prompt(
      'Pagamento: dinheiro=cash, Pix=pix, crédito=credit, débito=debit. Para dividir, use pix:10,00;cash:20,00',
      '',
    );
    if (!raw?.trim()) return;
    const payments = raw.includes(':')
      ? raw.split(';').map((x) => {
          const [method, v] = x.split(':');
          return { method: method.trim(), amount: Math.round(Number(v?.trim().replace(',', '.')) * 100) };
        })
      : [{ method: raw.trim(), amount: order.total }];
    if (confirm('Registrar pagamento manual de ' + money(order.total) + '?')) {
      await command('order.pay', { id: order.id, payments });
      sessionStorage.removeItem('pospdv-order');
      last = null;
      selected = null;
    }
  },
  F10: async () => actions.F9(),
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
  if (actions[e.key] && !(e.key === 'Delete' && e.target.matches('input,textarea'))) {
    e.preventDefault();
    run(actions[e.key]);
  }
});
document
  .querySelectorAll('.keys button')
  .forEach((b) => (b.onclick = () => run(actions[b.dataset.k] || (() => {}))));
$('retomar').onclick = () =>
  run(async () => {
    const orders = data.orders.filter((o) => o.status === 'open');
    const n = prompt(
      orders.map((o) => '#' + o.number + ' — ' + money(o.total)).join('\n') + '\nNúmero da comanda:',
    );
    const o = orders.find((o) => o.number === Number(n));
    if (o) {
      sessionStorage.setItem('pospdv-order', o.id);
      selected = null;
      last = null;
    }
  });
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
