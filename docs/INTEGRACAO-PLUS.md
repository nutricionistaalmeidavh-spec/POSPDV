# Integração PDV Plus

Núcleo local, SQLite, funcionamento offline, sem serviços pagos obrigatórios.

- Pix estático: QR Code e copia e cola, confirmação manual no banco.
- Recorrência: 1–60 meses, valor, vencimento e competência individual, edição posterior sem liquidação.
- Caixa rápido: favoritos por operador/dispositivo, cadastro rápido autorizado e desfazer último item pendente.
- Financeiro: Kanban, previsão de contas e filtros favoritos.
- F10 e pagamento avançado de comandas: divisão por valor ou por item inteiro, fiado com cliente cadastrado e vencimento; conta a receber vinculada, sem receita duplicada.
- Taxas: percentual e fixo por crédito/débito, com absorção ou repasse explícito. O total de serviço é separado.
- Promoções: preços por quantidade e kit de produtos simples unitários sem adicionais; melhores faixas ou um tipo de kit repetível, com faixas nos itens restantes. Regras são congeladas no primeiro item da comanda para preservar preços. Não empilha kits distintos.
- Compras e fornecedores: cadastro, pedidos, recebimento integral com estoque/lotes e conta a pagar, agora consolidados nesta branch.

Limites: não há conciliação bancária/TEF, parcelamento automático de cartão, recebimento parcial de compra, estorno de vendas concluídas ou divisão de unidades de uma mesma linha em modo por item (usar divisão por valor nesse caso). Nenhuma cobrança externa automática.

Validar CI, Chromium, persistência e compatibilidade com taxa de serviço antes do merge.
