# POSPDV
## Tela de vendas (PDV)

`src/index.html` — tela de vendas do FoodPDV Pro em HTML/CSS/JS puro, pronta para carregar no Electron (`win.loadFile('src/index.html')`) ou abrir no navegador.

- Códigos de exemplo: `1001`, `1002`, `1003` (Enter no campo de código).
- Atalhos: F5 código, F9 finalizar, Del cancelar item, F12 cancelar venda.
- Catálogo em `src/app.js` (`PRODUTOS`) é mock — ligar à base real.

## Telas Nexus

- `src/kds.html` — Cozinha (KDS) em Kanban: Recebido → Em preparo → Pronto, com cronômetro ao vivo; pedido passa a "Atrasado" após 6 min em preparo (`LIMITE_PREPARO` em `kds.js`).
- `src/estoque.html` — Controle de Estoque: KPIs calculados, busca/filtro por categoria, painel do item selecionado com ajuste e movimentação.
- Estilo compartilhado em `src/nexus.css`. Dados são mock em cada `.js`.
