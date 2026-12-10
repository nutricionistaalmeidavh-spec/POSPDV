# Compras e fornecedores

Acesso administrativo em Estoque → Compras e fornecedores. Cadastro com desativação lógica, pedido em rascunho, edição antes do recebimento e conferência do total. Receber a compra cria a entrada por ingrediente, com custo médio, lote FEFO opcional e uma conta a pagar do tipo estoque, sem liquidação automática. O recebimento é transacional e repetição não duplica saldo ou conta.

Limites desta entrega: recebimento integral; um registro por ingrediente em cada compra. Recebimentos parciais, devolução ao fornecedor e cancelamento de compra recebida não estão incluídos. Sem dependências pagas. Validar CI e fluxo real Chromium antes de merge.
