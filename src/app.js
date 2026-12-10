// Catálogo de exemplo — trocar pela fonte de dados real (SQLite/IPC no Electron).
const PRODUTOS = {
  '1001': { nome: 'Combo X-Burger + Refri 500ml', preco: 47 },
  '1002': { nome: 'Batata Frita Média', preco: 12 },
  '1003': { nome: 'Molho Especial', preco: 3 },
};
const brl = v => v.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const qfmt = v => v.toLocaleString('pt-BR', { minimumFractionDigits: 3 });
const $ = id => document.getElementById(id);

const state = { itens: [], sel: -1, qtd: 1, atual: null };

function render() {
  const p = state.atual;
  $('banner').textContent = p ? p.nome : 'Caixa livre';
  $('qtd').textContent = qfmt(state.qtd);
  $('unit').textContent = brl(p ? p.preco : 0);
  $('tot').textContent = brl(p ? p.preco * state.qtd : 0);
  $('itens').innerHTML = state.itens.map((it, i) =>
    `<tr class="${i === state.sel ? 'sel' : ''}" data-i="${i}"><td>${i + 1}</td><td>${it.nome}</td><td>${qfmt(it.qtd)}</td><td>${brl(it.preco)}</td><td class="r">${brl(it.preco * it.qtd)}</td></tr>`).join('');
  const total = state.itens.reduce((s, it) => s + it.preco * it.qtd, 0);
  $('count').textContent = `(${state.itens.length} ${state.itens.length === 1 ? 'item' : 'itens'})`;
  $('subtotal').textContent = $('total').textContent = 'R$ ' + brl(total);
}

function adicionar(codigo) {
  const p = PRODUTOS[codigo.trim()];
  if (!p) { alert('Produto não encontrado: ' + codigo); return; }
  state.atual = p;
  state.itens.push({ ...p, qtd: state.qtd });
  state.sel = state.itens.length - 1;
  state.qtd = 1;
  render();
}

$('barcode').addEventListener('keydown', e => {
  if (e.key === 'Enter' && e.target.value) { adicionar(e.target.value); e.target.value = ''; }
});
$('mais').onclick = () => { state.qtd += 1; render(); };
$('menos').onclick = () => { state.qtd = Math.max(1, state.qtd - 1); render(); };
$('itens').onclick = e => { const tr = e.target.closest('tr'); if (tr) { state.sel = +tr.dataset.i; render(); } };

const acoes = {
  F5: () => $('barcode').focus(),
  Delete: () => { if (state.sel >= 0) { state.itens.splice(state.sel, 1); state.sel = state.itens.length - 1; render(); } },
  F12: () => { if (confirm('Cancelar a venda?')) { state.itens = []; state.sel = -1; state.atual = null; render(); } },
  F9: () => { if (state.itens.length) alert('Finalizar venda: ' + $('total').textContent); },
};
document.addEventListener('keydown', e => { if (acoes[e.key] && document.activeElement.id !== 'barcode' || e.key === 'F5' || e.key.startsWith('F')) { if (acoes[e.key]) { e.preventDefault(); acoes[e.key](); } } });
document.querySelectorAll('.keys button').forEach(b => b.onclick = () => acoes[b.dataset.k]?.());

setInterval(() => { const d = new Date(); $('clock').textContent = d.toLocaleDateString('pt-BR') + '  ' + d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }); }, 1000);
['1001', '1002', '1003'].forEach(adicionar); state.sel = 0; state.atual = PRODUTOS['1001']; render(); $('barcode').focus();
