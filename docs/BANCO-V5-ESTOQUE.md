# Esquema v5: estoque, tabelas próprias e fotos

## Migração

- Acontece uma vez, na primeira abertura, dentro de uma transação. Antes dela, uma cópia íntegra vai para `recovery-backups/pre-v5-*.sqlite`.
- **Não há volta automática:** uma versão anterior do POSPDV não lê o banco v5. Para voltar, feche o sistema e restaure a cópia `pre-v5`; as vendas feitas depois dela não estarão lá.
- Uma base de versão mais nova é recusada com aviso (`PRAGMA user_version`).

## Fonte única de estoque

| Produto            | O que baixa na venda                 |
| ------------------ | ------------------------------------ |
| Quantidade própria | `stockQty`, sempre por `moveProduct` |
| Com ficha técnica  | Ingredientes                         |
| Combo              | Componentes                          |
| Sem controle       | Nada                                 |

- A soma de `productMovements` é igual ao saldo. Salvar o cadastro pela tela não envia quantidade.
- Ao ganhar ficha técnica ou componentes, o saldo próprio é encerrado (movimento `release`). Na migração, isso vale para produtos que tinham os dois controles.
- Cancelar pedido enviado: item cujo preparo não começou volta ao saldo; iniciado vira perda. Ingredientes continuam baixados, como antes.

## Tabelas

- `products`, `customers`, `stock_movements`: o registro fica em `payload` e as colunas são geradas pelo SQLite a partir dele.
- `order_items`, `order_payments`: mantidas por gatilhos a cada gravação do pedido, com chave estrangeira para `orders`. O pedido continua sendo a fonte.
- `photos`: foto por hash do conteúdo, servida em `/foto/<hash>`. O backup JSON leva as fotos dentro dos produtos.
- Turno fechado usa o resumo gravado no fechamento. Pagamento, devolução, cancelamento, caixa, financeiro e compras só confirmam depois de gravados no disco (`synchronous=FULL`); os demais comandos usam `NORMAL`.

## Identidade

- Cliente: telefone sem máscara, +55 e zero inicial. O nome digitado no pedido não renomeia o cadastro. Duplicados antigos não são unidos automaticamente.
- Setor, categoria e fornecedor reaproveitam a grafia existente (sem diferenciar acento e maiúsculas). Garçom é agrupado por identificador.
- Devoluções abatem produto, canal, ticket e dia em que ocorreram.
