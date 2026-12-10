// Ingredientes de exemplo — ligar ao banco. custo = R$ por unidade.
const ING = [
  ['ING-001','Tomate','🍅','Hortifruti',3.2,10,'kg','Ceasa RP',5.9,'08/12/2026','08/12/2026 14:32'],
  ['ING-002','Alface Americana','🥬','Hortifruti',12.5,5,'kg','Ceasa RP',7.5,'05/12/2026','08/12/2026 11:10'],
  ['ING-003','Cebola','🧅','Hortifruti',18,10,'kg','Ceasa RP',4.2,'05/12/2026','07/12/2026 18:20'],
  ['ING-004','Queijo Mussarela','🧀','Laticínios',4.8,10,'kg','Laticínios Minas',38,'01/12/2026','08/12/2026 13:05'],
  ['ING-005','Hambúrguer Bovino 120g','🥩','Carnes',36,20,'un','Frigorífico Vale',3.9,'06/12/2026','08/12/2026 12:40'],
  ['ING-006','Pão de Hambúrguer','🍞','Padaria',48,30,'un','Padaria Central',1.1,'08/12/2026','08/12/2026 09:00'],
  ['ING-007','Batata Pré-frita','🍟','Congelados',8,15,'kg','Distribuidora Norte',14.5,'02/12/2026','08/12/2026 12:15'],
  ['ING-008','Ketchup','🥫','Molhos',12,5,'kg','DistriFood',11,'28/11/2026','07/12/2026 20:00'],
].map(([cod,nome,ico,cat,atual,min,un,forn,custo,ultCompra,ultMov]) => ({cod,nome,ico,cat,atual,min,un,forn,custo,ultCompra,ultMov}));

let selCod = 'ING-001';
const $ = id => document.getElementById(id);
const n2 = v => v.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const brl = v => 'R$ ' + n2(v);
const baixo = i => i.atual < i.min;

[...new Set(ING.map(i => i.cat))].forEach(c => $('cat').add(new Option(c, c)));

function render() {
  const q = $('busca').value.toLowerCase(), c = $('cat').value;
  const lista = ING.filter(i => (!c || i.cat === c) && [i.cod, i.nome, i.forn].some(s => s.toLowerCase().includes(q)));
  $('tb').innerHTML = lista.map(i => `<tr data-cod="${i.cod}" class="${i.cod === selCod ? 'sel' : ''}">
    <td>${i.cod}</td><td><b>${i.ico} ${i.nome}</b></td><td><span class="tag ${i.cat}">${i.cat}</span></td>
    <td class="num ${baixo(i) ? 'baixo' : 'ok'}">${n2(i.atual)}</td><td class="num" style="font-weight:400">${n2(i.min)}</td><td>${i.un}</td><td>🚚 ${i.forn}</td>
    <td>${baixo(i) ? '<span class="st b">⚠ Baixo estoque</span>' : '<span class="st o">✓ OK</span>'}</td></tr>`).join('');
  $('mostrando').textContent = `Mostrando ${lista.length} de ${ING.length} itens`;
  $('k-itens').textContent = ING.length;
  $('k-baixo').textContent = ING.filter(baixo).length;
  $('k-comprar').textContent = brl(ING.filter(baixo).reduce((s, i) => s + (i.min - i.atual) * i.custo, 0));
  $('k-valor').textContent = brl(ING.reduce((s, i) => s + i.atual * i.custo, 0));
  const i = ING.find(x => x.cod === selCod), d = i.atual - i.min;
  $('det').innerHTML = `<div class="det-h"><div class="foto">${i.ico}</div><div><h2>${i.nome}</h2><span class="code">${i.cod}</span><br><span class="tag ${i.cat}">${i.cat}</span></div></div>
    <div class="grid2"><div>Estoque atual<b class="${baixo(i) ? 'baixo' : 'ok'}">${n2(i.atual)} ${i.un}</b></div><div>Estoque mínimo<b>${n2(i.min)} ${i.un}</b></div>
    <div>Diferença<b class="${d < 0 ? 'baixo' : 'ok'}">${d > 0 ? '+' : ''}${n2(d)} ${i.un}</b></div><div>Status<br>${baixo(i) ? '<span class="st b">⚠ Baixo estoque</span>' : '<span class="st o">✓ OK</span>'}</div></div>
    <button class="btn full" id="comprar">🛒 Gerar compra</button>
    <div class="two"><button id="mov">⇄ Movimentar</button><button id="ajuste">⚙ Ajustar estoque</button></div>
    <h3>Informações</h3><div class="info"><div><span>Fornecedor</span><b>${i.forn}</b></div><div><span>Custo médio</span><b>${brl(i.custo)} / ${i.un}</b></div><div><span>Última compra</span><b>${i.ultCompra}</b></div><div><span>Última movimentação</span><b>${i.ultMov}</b></div></div>`;
  $('ajuste').onclick = () => { const v = prompt('Novo estoque de ' + i.nome + ' (' + i.un + '):', i.atual); if (v !== null && !isNaN(+v.replace(',', '.'))) { i.atual = +v.replace(',', '.'); render(); } };
  $('mov').onclick = () => { const v = prompt('Entrada (+) ou saída (−) em ' + i.un + ':', '0'); if (v && !isNaN(+v.replace(',', '.'))) { i.atual = Math.max(0, i.atual + +v.replace(',', '.')); render(); } };
  $('comprar').onclick = () => alert(baixo(i) ? `Pedido para ${i.forn}: ${n2(i.min - i.atual)} ${i.un} de ${i.nome}` : 'Estoque OK, sem compra necessária.');
}
$('tb').onclick = e => { const tr = e.target.closest('tr'); if (tr) { selCod = tr.dataset.cod; render(); } };
$('busca').oninput = $('cat').onchange = render;
render();
