# POSPDV

PDV para restaurantes e fast-food. Interface original preservada nas telas de vendas, cozinha e estoque.

## Executar

Requer Node.js 22.13 ou posterior (SQLite nativo). `npm install` (biblioteca ws MIT) e `npm start`; abra `http://127.0.0.1:3210`. Após instalar a dependência local, não requer internet nem serviços externos. Cadastre produtos em **Produtos** na frente de caixa; o catálogo inicia vazio. As telas de produtos, mesas e comandas utilizam o backend real. `npm run check` e `npm test` verificam o núcleo.

- Frente de caixa: F2 consulta, F5 código, F6 cliente, F7 desconto, F8 envio à cozinha, F9/F10 pagamento manual, F11 impressão da tela, Del remoção de item não enviado, F12 cancelamento com motivo.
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
- [Contratos e limites P0–P4](docs/P0-P4.md).

- Comunicação em tempo real via WebSocket, com fallback HTTP e reconexão automática.
