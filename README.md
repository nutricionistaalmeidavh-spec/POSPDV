# POSPDV

PDV para restaurantes e fast-food. Interface original preservada nas telas de vendas, cozinha e estoque.

## Executar

Requer Node.js 22.13 ou posterior (SQLite nativo). `npm start` e abra `http://127.0.0.1:3210`. Não requer instalação de pacotes ou serviços externos. Cadastre produtos em **Produtos** na frente de caixa; o catálogo inicia vazio. A tela de cadastro é provisória. `npm run check` e `npm test` verificam o núcleo.

- Frente de caixa: F2 consulta, F5 código, F6 cliente, F7 desconto, F8 envio à cozinha, F9/F10 pagamento manual, F11 impressão da tela, Del remoção de item não enviado, F12 cancelamento com motivo.
- KDS: pedidos reais por estação, cronômetros, fila, prioridade e entrega.
- Estoque: protótipo visual, não integrado nesta fase.
- Dados em `data/pos.sqlite`; não apagar nem versionar a pasta.
- [Contratos e limites P0–P4](docs/P0-P4.md).
