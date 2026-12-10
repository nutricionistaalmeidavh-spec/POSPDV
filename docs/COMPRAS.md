# Compras e fornecedores

Acesso administrativo em Estoque → Compras e fornecedores. Cadastro com desativação lógica, pedido em rascunho, edição antes do recebimento e conferência do total. Receber a compra cria a entrada por ingrediente, com custo médio, lote FEFO opcional e uma conta a pagar do tipo estoque, sem liquidação automática. O recebimento é transacional e repetição não duplica saldo ou conta.

Recebimento parcial por ingrediente, com saldo pendente, idempotência e conta a pagar por recebimento. O mesmo lote pode ser recebido em partes com dados idênticos e mesma compra. Devoluções vinculadas a recebimentos reduzem saldo a pagar e geram crédito a receber quando já liquidado; sem estorno automático externo. Compras antigas completas são migradas quando a conta e a origem de cada movimento/lote podem ser comprovadas; divergências são preservadas com aviso, sem movimentação automática. Sem dependências pagas. Validar CI e fluxo real Chromium antes de merge.
