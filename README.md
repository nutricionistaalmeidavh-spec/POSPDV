# POSPDV

PDV para restaurantes e fast-food. Interface original preservada nas telas de vendas, cozinha e estoque.

## Executar

Requer Node.js 22.13 ou posterior (SQLite nativo). `npm ci --omit=dev` (biblioteca ws MIT) e `npm start`; abra `http://127.0.0.1:3210`. Após instalar a dependência local, não requer internet nem serviços externos. Cadastre produtos em **Produtos** na frente de caixa; o catálogo inicia vazio. As telas de produtos, mesas e comandas utilizam o backend real. Para desenvolvimento: `npm ci`, `npm run check`, `npm test` e `npx playwright install chromium && npm run test:browser`.

- Frente de caixa: F2 consulta, F5 código, F6 cliente, F7 desconto, F8 envio à cozinha, F9/F10 pagamento manual, F11 cupom da venda, Del remoção de item não enviado, F12 cancelamento com motivo.
- KDS: pedidos reais por estação, cronômetros, fila, prioridade e entrega.
- Produtos: editor de adicionais, variações e combos sem JSON manual.
- Mesas: grade, planta arrastável, reserva, abertura, transferência e união.
- Comandas: filtro, histórico, envio à cozinha, pagamentos mistos e cancelamento.
- Garçons: interface móvel, tokens individuais e API LAN restrita.
- Estoque: ingredientes, compras, perdas, fichas técnicas e baixa na produção.
- Delivery: clientes, regiões, taxas, entregadores e fluxo operacional.
- Equipamentos: ESC/POS TCP, impressão do sistema, venda por kg e serial opcional.
- [Configuração e limitações P5–P8](docs/P5-P8.md).
- Dados em `data/pos.sqlite`; não apagar nem versionar a pasta.
- [Banco v5, fonte única de estoque e migração](docs/BANCO-V5-ESTOQUE.md).
- [Contratos e limites P0–P4](docs/P0-P4.md).

- Comunicação em tempo real via WebSocket, com fallback HTTP e reconexão automática.

## Roadmap final sem fiscal

[Roadmap P0–P12](docs/ROADMAP.md) · [Financeiro, LAN segura, backup e Windows](docs/P9-P12.md)

- Abra o caixa no Financeiro antes de receber pagamentos.
- Configurações: credenciais dos garçons/cozinha, rede HTTPS/WSS, backup e equipamentos.
- Desktop Windows: instalador NSIS pelo workflow Windows; releases por tag deliberada. O aplicativo verifica atualizações e pede confirmação antes de abrir o download.

## Periféricos e FEFO

[HP0–HP7 — drivers, fila de impressão, balanças e rastreabilidade](docs/PERIFERICOS.md).
