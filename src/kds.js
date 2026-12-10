// Pedidos de exemplo — ligar ao backend/IPC. t = segundos desde a entrada no status.
const LIMITE_PREPARO = 6 * 60; // após 6 min em preparo vira "atrasado"
const ICON = { burger: '🍔', batata: '🍟', refri: '🥤', suco: '🧃' };
const pedidos = [
  { id: 1058, local: 'Balcão', st: 'rec', t: 18, itens: [[1,'X-Burger','burger'],[1,'Batata média','batata'],[1,'Refrigerante 350 ml','refri']] },
  { id: 1062, local: 'Delivery', st: 'rec', t: 11, itens: [[2,'X-Tudo','burger'],[1,'Batata grande','batata'],[2,'Refrigerante 350 ml','refri']] },
  { id: 1055, local: 'Mesa 04', st: 'pre', t: 272, itens: [[1,'X-Bacon','burger'],[1,'Batata média','batata']] },
  { id: 1059, local: 'Mesa 02', st: 'pre', t: 201, itens: [[1,'X-Salada','burger'],[1,'Suco de laranja 500 ml','suco']] },
  { id: 1060, local: 'Delivery', st: 'pre', t: 167, itens: [[1,'X-Tudo','burger'],[1,'Refrigerante 1 L','refri']] },
  { id: 1052, local: 'Mesa 07', st: 'pro', t: 59, itens: [[1,'X-Burger','burger'],[1,'Batata média','batata'],[1,'Refrigerante 350 ml','refri']] },
  { id: 1056, local: 'Balcão', st: 'pro', t: 72, itens: [[1,'X-Tudo','burger'],[1,'Batata grande','batata']] },
  { id: 1050, local: 'Mesa 06', st: 'atr', t: 494, itens: [[2,'X-Bacon','burger'],[1,'Batata grande','batata'],[2,'Refrigerante 350 ml','refri']] },
];
const COLS = {
  rec: { nome: 'Recebido', tempo: 'Há', acao: 'Iniciar preparo', prox: 'pre' },
  pre: { nome: 'Em preparo', tempo: 'Em preparo há', acao: '✓ Marcar como pronto', prox: 'pro' },
  pro: { nome: 'Pronto', tempo: 'Pronto há', acao: 'Entregar / Servir', prox: null },
  atr: { nome: 'Atrasado', tempo: 'Atrasado há', acao: '⏩ Priorizar agora', prox: 'pro' },
};
const tempos = [];
const mmss = s => String(Math.floor(s / 60)).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0');
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

function render() {
  const board = document.getElementById('board');
  board.innerHTML = Object.entries(COLS).map(([k, c]) => {
    const ps = pedidos.filter(p => p.st === k);
    document.getElementById('n-' + k).textContent = ps.length;
    return `<section class="col c-${k}"><h2>${c.nome}<span>${ps.length}</span></h2><div class="list">${ps.map(p => `
      <article class="ped"><div class="ped-h"><b>#${p.id}</b><span>${esc(p.local)}</span></div>
      <div class="tempo">⏱ ${c.tempo} <b>${mmss(p.t)}</b></div>
      ${p.itens.map(([q, n, i]) => `<div class="it">${ICON[i] || '•'} <b>${q}×</b> ${esc(n)}</div>`).join('')}
      ${k === 'pre' ? `<div class="bar"><i style="width:${Math.min(100, p.t / LIMITE_PREPARO * 100)}%"></i></div>` : ''}
      <button class="act" data-id="${p.id}">${c.acao}</button></article>`).join('')}</div></section>`;
  }).join('');
  const m = tempos.length ? tempos.reduce((a, b) => a + b, 0) / tempos.length : 266;
  document.getElementById('media').textContent = mmss(Math.round(m));
}

document.getElementById('board').addEventListener('click', e => {
  const b = e.target.closest('.act'); if (!b) return;
  const i = pedidos.findIndex(p => p.id === +b.dataset.id), p = pedidos[i], prox = COLS[p.st].prox;
  if (p.st === 'pre' || p.st === 'atr') tempos.push(p.t);
  if (prox) { p.st = prox; p.t = 0; } else pedidos.splice(i, 1);
  render();
});

setInterval(() => {
  pedidos.forEach(p => { p.t++; if (p.st === 'pre' && p.t > LIMITE_PREPARO) p.st = 'atr'; });
  render();
}, 1000);
render();
