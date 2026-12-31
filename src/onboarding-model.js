const step = (page, target, title, text) => ({ page, target, title, text });
export const guides = [
  {
    id: 'inicio',
    title: 'Conheça o POSPDV',
    description: 'Menu, frente de caixa e atalhos.',
    steps: [
      step(
        'index.html',
        '#menu-btn',
        'Encontre os módulos',
        'O menu reúne as telas disponíveis para seu perfil. Alt+M recolhe ou expande o menu lateral.',
      ),
      step(
        'index.html',
        '#banner',
        'Confira o caixa',
        'Antes de vender, confira se existe um turno aberto. O aviso indica quando é preciso abrir o caixa.',
      ),
      step(
        'index.html',
        '#barcode',
        'Localize produtos',
        'Use F5 para digitar ou bipar um código. F2 permite consultar produtos.',
      ),
      step(
        'index.html',
        '[data-k="F9"]',
        'Conheça os atalhos',
        'F3 busca comandas, F6 informa cliente, F8 envia à cozinha e F9 abre o pagamento. Nenhuma operação é executada por este guia.',
      ),
      step(
        'index.html',
        '.notice-trigger',
        'Veja as mensagens da ArtiSys',
        'O ícone de mensagem no topo mostra novidades e dicas. Quem administra também recebe ofertas e pode desligá-las no próprio painel. Nada aparece sem internet.',
      ),
    ],
  },
  {
    id: 'configuracao',
    title: 'Prepare o estabelecimento',
    description: 'Identidade, equipe, equipamentos e segurança.',
    admin: true,
    steps: [
      step(
        'configuracoes.html',
        '#business-form',
        'Identidade da loja',
        'Abra o painel Identidade do estabelecimento e configure nome, logo e tema. Salve somente quando estiver correto. Gerencie permissões, chaves offline, auditoria e comissões. Configure os dias e horários de happy hour e ative o cardápio QR somente na rede local.',
      ),
      step(
        'configuracoes.html',
        '#public-menu-qr',
        'Teste o cardápio QR',
        'Habilite a rede HTTPS local e reinicie o servidor. Selecione um dos IPs exibidos, gere o QR e clique no endereço para testar no navegador. Instale o certificado local no dispositivo antes de abrir o cardápio.',
      ),
      step(
        'configuracoes.html',
        '#user-form',
        'Cadastre a equipe',
        'Em Usuários locais, crie acessos individuais e atribua permissões conforme a função.',
      ),
      step(
        'configuracoes.html',
        '#setup-network',
        'Conecte os dispositivos',
        'Se usar garçons ou cozinha em rede, abra o assistente existente de conexão e siga suas instruções.',
      ),
      step(
        'configuracoes.html',
        '#service-form',
        'Configure a taxa de serviço',
        'Informe 10% ou outro percentual, ou zero para desativar. Escolha o rateio individual, proporcional ou coletivo conforme a política do estabelecimento. Defina também se a taxa de vendas fiado é repassada quando o cliente pagar ou já na venda. Vale para novas vendas.',
      ),
      step(
        'configuracoes.html',
        '#setup-network',
        'Abra o acesso do garçom',
        'O garçom abre comandas por mesa ou cartão com sua credencial. O responsável é vinculado automaticamente; confira o serviço separado do total e solicite o fechamento ao caixa.',
      ),
      step(
        'configuracoes.html',
        '#setup-hardware',
        'Configure equipamentos',
        'Use o assistente de equipamentos caso tenha impressora, balança ou gaveta.',
      ),
      step(
        'configuracoes.html',
        '#auto-backup-form',
        'Proteja seus dados',
        'Configure a rotina de backup e baixe a cópia JSON ou SQLite. A cópia nativa local pode ser conferida e restaurada após fechar os caixas. A base anterior é preservada.',
      ),
      step(
        'configuracoes.html',
        '#pix-form',
        'Configure o Pix local',
        'Informe os dados do recebedor. A confirmação de recebimento continua manual.',
      ),
      step(
        'configuracoes.html',
        '#promotion-new',
        'Crie promoções automáticas',
        'Configure preços por quantidade ou kits de produtos simples. O sistema combina kits compatíveis e faixas sem consumir a mesma unidade duas vezes.',
      ),
      step(
        'configuracoes.html',
        '#multi-cash-form',
        'Separe os caixas por operador',
        'Feche todos os turnos e ative caixas independentes. Cada operador tem seu terminal lógico; habilite HTTPS LAN, configure o certificado e abra o endereço do servidor no outro computador. Entre com uma conta de caixa. A recuperação de senha e a administração ficam no computador principal.',
      ),
      step(
        'configuracoes.html',
        '#second-computer',
        'Use em um segundo computador',
        'Instale o POSPDV no outro computador da mesma rede, escolha Este é o segundo computador e digite o código gerado aqui. Os dois usam as mesmas vendas e o mesmo estoque; deixe este ligado. Cada computador ocupa uma vaga da licença.',
      ),
      step(
        'configuracoes.html',
        '#blind-cash-form',
        'Fechamento cego',
        'Ative para exigir conferência por forma de pagamento nos próximos turnos. O caixa não verá o valor esperado antes de fechar.',
      ),
      step(
        'configuracoes.html',
        '#payment-fees-form',
        'Configure taxas de cartão',
        'Informe o percentual e valor fixo de crédito e débito, e se será absorvido pela loja ou repassado.',
      ),
      step(
        'configuracoes.html',
        '#promotion-new',
        'Promoções avançadas',
        'Configure peso mínimo, adicionais cobrados separadamente e prioridade de desempate. Confira a margem estimada.',
      ),
      step(
        'configuracoes.html',
        '.page-tabs',
        'Configurações por assunto',
        'Loja, Equipe, Vendas e caixa, Pagamentos, Rede e aparelhos e Backup ficam em abas. A busca procura em todas. Criar cópia de hoje sempre grava os dados do momento.',
      ),
    ],
  },
  {
    id: 'produto',
    title: 'Cadastre seu primeiro produto',
    description: 'Do cadastro à publicação no cardápio.',
    catalog: true,
    steps: [
      step('catalogo.html', '#new', 'Novo produto', 'Clique em Novo produto para iniciar um cadastro.'),
      step(
        'catalogo.html',
        '#form [name="name"]',
        'Preencha o cadastro',
        'Informe nome, preço e quantidade, que são obrigatórios. Confira a unidade e a disponibilidade; código, foto e opções complementares ficam no editor. Cadastre cada variante com SKU, preço e estoque próprios.',
      ),
      step(
        'catalogo.html',
        '#advanced',
        'Personalize se necessário',
        'Adicione foto, variações, adicionais ou composição de combo apenas quando fizerem sentido para o produto.',
      ),
      step(
        'catalogo.html',
        '#form button[type="submit"]',
        'Salve no cardápio',
        'Revise os dados e clique em Salvar no cardápio. Confira o resultado na lista antes de concluir.',
      ),
      step(
        'catalogo.html',
        '#stock-box',
        'Escolha como controlar o estoque',
        'Por quantidade: informe o saldo inicial e depois use Movimentar estoque para entradas, perdas e contagem. Com ficha técnica ou combo, a baixa é feita nos ingredientes ou componentes. Mudar preço ou foto não altera o saldo.',
      ),
      step(
        'catalogo.html',
        '#filter',
        'Informe quanto o produto custa',
        'O administrador preenche o Preço de custo da mercadoria pronta, como bebidas, e vê o lucro na hora. Com ficha técnica ou combo, o custo vem de lá. O filtro Sem custo informado mostra o que falta; o custo novo vale para as próximas vendas.',
      ),
    ],
  },
  {
    id: 'planilhas',
    title: 'Importe e exporte planilhas',
    description: 'Cadastro em lote, mapeamento, prévia e exportação.',
    admin: true,
    steps: [
      step(
        'catalogo.html',
        '#spreadsheet-open',
        'Planilhas do cardápio',
        'Abra Planilhas e baixe o modelo Excel ou importe XLSX/CSV. Nome, preço e quantidade são obrigatórios; zero é permitido, saldo negativo não. A coluna Preço de custo é opcional e preenche o custo de vários produtos de uma vez.',
      ),
      step(
        'catalogo.html',
        '#spreadsheet-open',
        'Revise antes de importar',
        'Escolha o tratamento dos registros existentes, confira as colunas e gere a prévia. Corrija os erros e confirme apenas quando os dados estiverem corretos.',
      ),
      step(
        'estoque.html',
        '#spreadsheet-open',
        'Planilhas do estoque',
        'Informe código, nome, unidade e quantidade. O saldo importado é absoluto, não uma entrada adicional. Confira a prévia antes de confirmar.',
      ),
      step(
        'estoque.html',
        '#stock-logistics',
        'Locais e reservas',
        'Separe estoque principal e depósitos. Transfira os lotes, registre reservas e libere o saldo antes do consumo. A produção utiliza o estoque principal livre.',
      ),
      step(
        'estoque.html',
        '#spreadsheet-open',
        'Exporte ou edite os registros',
        'Use Exportar Excel, Exportar CSV ou Editar planilha atual. As alterações em lote só são aplicadas após a confirmação.',
      ),
    ],
  },
  {
    id: 'caixa',
    title: 'Abra e feche o caixa',
    description: 'Turno, suprimento, sangria e conferência.',
    steps: [
      step(
        'financeiro.html',
        '#shift-actions',
        'Abra o turno',
        'Em Caixa atual, escolha a abertura e informe o valor inicial. Confirme apenas se estiver iniciando um turno real. Confira comissões a pagar e contagem por cédulas e moedas.',
      ),
      step(
        'financeiro.html',
        '#moves',
        'Movimentações',
        'Registre suprimentos e sangrias pelos controles do caixa quando necessário. Confira o histórico.',
      ),
      step(
        'financeiro.html',
        '#shift-actions',
        'Fechamento',
        'No fim do expediente, confira os valores reais. O administrador também vê o lucro das vendas do turno. Se o fechamento cego estiver ativo, informe o dinheiro e cada forma de pagamento antes de visualizar as diferenças.',
      ),
    ],
  },
  {
    id: 'venda',
    title: 'Registre uma venda',
    description: 'Produto, quantidade, cozinha e pagamento.',
    steps: [
      step(
        'index.html',
        '#banner',
        'Verifique os pré-requisitos',
        'É preciso ter caixa aberto e pelo menos um produto cadastrado e disponível.',
      ),
      step(
        'index.html',
        '#barcode',
        'Adicione itens',
        'Bipe o código, ou digite parte do nome ou do código (F5). Escolha um resultado da lista ou use F2 para consultar. Confira quantidade e itens adicionados.',
      ),
      step(
        'index.html',
        '#itens',
        'Revise a comanda',
        'Confira preços, quantidades e cliente. Para comandas parcialmente pagas, F9 registra o saldo restante e F10 direciona ao mesmo fluxo.',
      ),
      step(
        'index.html',
        '[data-k="F8"]',
        'Envie para preparo',
        'Se houver preparo na cozinha, use F8. O envio é real e deve ocorrer somente em um pedido válido.',
      ),
      step(
        'index.html',
        '#comanda-atual',
        'Confira a taxa no caixa',
        'Ao retomar a comanda, confira o garçom e o valor de serviço separado do subtotal. No pagamento, confirme se o cliente aceita a taxa facultativa.',
      ),
      step(
        'index.html',
        '[data-k="F9"]',
        'Receba e finalize',
        'Use F9 ou F10 para abrir o mesmo checkout. Confira a forma de pagamento e o total, e confirme somente após receber o valor real.',
      ),
      step(
        'index.html',
        '#edit-favorites',
        'Venda com favoritos',
        'Escolha até oito produtos. Use o cadastro rápido quando autorizado e Ctrl+Z para desfazer a última remoção pendente.',
      ),
      step(
        'comandas.html',
        '#details',
        'Receba por Pix',
        'Quando a chave Pix estiver configurada, gere o QR Code e confirme o recebimento no banco antes de concluir. Compartilhe o comprovante não fiscal via WhatsApp ou copie o texto. Se o comprovante for muito longo, cole o texto copiado na conversa antes de enviar.',
      ),
      step(
        'index.html',
        '[data-k="F10"]',
        'Pagamento avançado',
        'O checkout permite dividir por valor ou produto, usar fiado com cliente cadastrado (o vencimento segue o dia do cliente ou o padrão da loja, e a taxa de serviço pode entrar no fiado) e conferir taxas de cartão antes de receber.',
      ),
      step(
        'index.html',
        '[data-k="F10"]',
        'Confira parcelamento manual',
        'Escolha um plano de cartão configurado e confira o valor, a taxa e o número de parcelas antes de concluir.',
      ),
      step(
        'index.html',
        '#grid-products',
        'Venda por toque',
        'Toque no produto para lançar. As abas separam por categoria. Adicionais abrem em botões e produtos por quilo leem a balança sozinhos; você também pode digitar o peso.',
      ),
      step(
        'index.html',
        '[data-k="F11"]',
        'Cupom e gaveta',
        'Ao concluir, o aviso mostra se o cupom saiu e oferece 2ª via ou nova tentativa. F11 imprime a última venda. Abrir gaveta aparece aqui quando há gaveta configurada e seu perfil permite.',
      ),
    ],
  },
  {
    id: 'mesas',
    title: 'Atenda mesas e comandas',
    description: 'Abertura, acompanhamento e fechamento.',
    steps: [
      step(
        'mesas.html',
        '#tables',
        'Selecione a mesa',
        'Escolha uma mesa disponível para abrir atendimento. O administrador pode cadastrar mesas pelo botão Novo.',
      ),
      step(
        'comandas.html',
        '#new',
        'Crie ou localize a comanda',
        'Use Nova comanda ou a busca para retomar um pedido existente. Não abra duplicatas.',
      ),
      step('index.html', '#retomar', 'Adicione os pedidos', 'Retome a comanda no caixa e registre os itens.'),
      step(
        'comandas.html',
        '#details',
        'Vincule o garçom',
        'Selecione uma comanda aberta. No detalhe, escolha o garçom responsável e vincule ou transfira. Confira a taxa e retire-a se o cliente não aceitar.',
      ),
      step(
        'comandas.html',
        '#details',
        'Acompanhe e encerre',
        'Selecione a comanda para transferir itens, dividir por pessoa ou item e receber parcialmente. O turno só fecha após quitar as comandas parcialmente pagas. Administradores podem devolver itens de vendas concluídas com motivo, abatimento de fiado ou estorno manual.',
      ),
      step(
        'comandas.html',
        '#details',
        'Imprima a conta ou o cupom',
        'No detalhe da comanda, Imprimir conta serve para conferência e Imprimir cupom para vendas pagas. Imprimir a conta não impede o cupom final.',
      ),
    ],
  },
  {
    id: 'cozinha',
    title: 'Opere a cozinha (KDS)',
    description: 'Fila, preparo e entrega.',
    steps: [
      step(
        'kds.html',
        '#board',
        'Confira a fila',
        'A cozinha exibe os pedidos enviados para cada estação. Escolha um pedido real recebido.',
      ),
      step(
        'kds.html',
        '#board',
        'Navegue pelas páginas da fila',
        'Cada coluna mostra até 8 pedidos e rola por dentro. Com mais pedidos, use Anterior e Próxima no rodapé da coluna; o número no topo sempre mostra o total. Trocar o setor volta todas as colunas para a primeira página.',
      ),
      step(
        'kds.html',
        '#n-pre',
        'Inicie o preparo',
        'Use a ação de início no cartão do pedido quando a produção começar. Observe o tempo de preparo.',
      ),
      step(
        'kds.html',
        '#n-pro',
        'Marque como pronto',
        'Atualize o status quando o preparo terminar e entregue conforme o fluxo do estabelecimento.',
      ),
    ],
  },
  {
    id: 'estoque',
    title: 'Controle estoque e receitas',
    description: 'Ingredientes, entradas, fichas técnicas e validade.',
    admin: true,
    steps: [
      step(
        'estoque.html',
        '#new',
        'Cadastre ingredientes',
        'Informe a unidade de medida e o saldo inicial real.',
      ),
      step(
        'estoque.html',
        '#details',
        'Registre movimentações',
        'Selecione um ingrediente e registre compras, ajustes ou perdas conforme a operação.',
      ),
      step(
        'fichas.html',
        '#recipe-form',
        'Monte a ficha técnica',
        'Selecione o produto, ingredientes e quantidades para estimar custo e vincular a produção ao estoque. Consulte as versões anteriores e restaure como uma nova versão.',
      ),
      step(
        'lotes.html',
        '#new',
        'Controle lotes e validade',
        'Informe lote, quantidade e vencimento na entrada; acompanhe os lotes para priorizar o consumo.',
      ),
      step(
        'estoque.html',
        '#search',
        'Fornecedor cadastrado',
        'Ao editar um ingrediente, escolha o fornecedor na lista de Compras e fornecedores. Se ele mudar de nome, os ingredientes acompanham.',
      ),
    ],
  },
  {
    id: 'compras',
    title: 'Organize compras e fornecedores',
    description: 'Cadastro, pedidos, recebimento e contas a pagar.',
    admin: true,
    steps: [
      step(
        'estoque.html',
        'a[href="compras.html"]',
        'Abra compras',
        'Acesse Compras e fornecedores no estoque. Cadastre os ingredientes antes de montar pedidos.',
      ),
      step(
        'compras.html',
        '#new-supplier',
        'Cadastre o fornecedor',
        'Informe os dados e mantenha ativo apenas quem fornece ao estabelecimento.',
      ),
      step(
        'compras.html',
        '#new-purchase',
        'Monte o pedido',
        'Informe quantidades, custos, vencimento e lotes quando aplicável. Salve como rascunho.',
      ),
      step(
        'compras.html',
        '#purchases',
        'Confira e receba',
        'Confirme apenas as quantidades realmente recebidas. O saldo fica pendente para nova conferência; cada recebimento atualiza o estoque e gera a conta correspondente. Para devolver, selecione o recebimento, a quantidade e o motivo; confira o crédito financeiro.',
      ),
      step(
        'compras.html',
        '#purchases',
        'Revise compras antigas',
        'Quando não for possível comprovar a origem de um recebimento antigo, o aviso é exibido e nenhum saldo é alterado.',
      ),
    ],
  },
  {
    id: 'delivery',
    title: 'Receba pedidos de delivery',
    description: 'Cliente, entrega, retirada e acompanhamento.',
    steps: [
      step(
        'delivery.html',
        '#zone-form',
        'Confira regiões e taxas',
        'Se autorizado, configure as áreas atendidas e respectivas taxas. Cadastre vários endereços por cliente e consulte seu histórico como administrador.',
      ),
      step(
        'delivery.html',
        '#new',
        'Novo pedido',
        'Informe cliente, canal e endereço quando houver entrega. Revise a taxa antes de criar o pedido.',
      ),
      step(
        'delivery.html',
        '#details',
        'Acompanhe o pedido',
        'Selecione o pedido e acompanhe produção, saída, entrega ou retirada.',
      ),
      step(
        'delivery.html',
        '.page-tabs',
        'Pedidos, entregadores e clientes',
        'As abas separam os pedidos do dia dos cadastros. O telefone identifica o cliente: um nome digitado diferente no pedido não altera o cadastro.',
      ),
    ],
  },
  {
    id: 'financeiro',
    title: 'Gerencie contas',
    description: 'Contas a pagar e receber.',
    admin: true,
    steps: [
      step(
        'financeiro.html',
        '#new-account',
        'Cadastre uma conta',
        'Informe tipo, descrição, valor e vencimento reais. Use Centro de custo para classificar e buscar lançamentos. Em Gestão financeira avançada, cadastre contas, importe OFX, confira a conciliação e gere recorrências sem prazo final.',
      ),
      step(
        'financeiro.html',
        '#accounts',
        'Acompanhe vencimentos',
        'Use o filtro para encontrar contas e revisar a situação.',
      ),
      step(
        'financeiro.html',
        '#service-balances',
        'Confira gorjetas e repasses',
        'Revise os saldos por recebedor. Registre um repasse apenas após efetuar o pagamento real; os repasses em dinheiro reduzem o caixa. A taxa lançada no fiado aparece em Aguardando fiado até o cliente pagar, salvo se a loja repassar já na venda.',
      ),
      step(
        'financeiro.html',
        '#service-payouts',
        'Consulte comprovantes',
        'No histórico de repasses, baixe o PDF do comprovante e confira o responsável, a referência e as comandas liquidadas.',
      ),
      step(
        'financeiro.html',
        '#account-detail',
        'Registre a liquidação',
        'Selecione a conta e confirme a liquidação apenas quando o recebimento ou pagamento realmente ocorrer.',
      ),
      step(
        'financeiro.html',
        '#new-account',
        'Contas recorrentes e previsão',
        'Escolha de 1 a 60 meses e personalize valor, vencimento e competência de cada mês. Use o Kanban para revisar a previsão.',
      ),
      step(
        'financeiro.html',
        '#cash-consolidated',
        'Consolidado de caixas',
        'Administradores e gerentes conferem os turnos de cada operador. O caixa registra pagamentos apenas em seu turno.',
      ),
      step(
        'financeiro.html',
        '.page-tabs',
        'Encontre cada área',
        'Caixa, Contas, Fiado por cliente, Bancos e recorrências, Gorjetas e Planejamento ficam em abas. A tela volta na última aba usada.',
      ),
      step(
        'financeiro.html',
        '#credit-search',
        'Cobre o fiado do mês',
        'Em Fiado por cliente, busque o cliente, confira o total, o lucro previsto e o extrato e defina o dia de vencimento padrão da loja ou de um cliente. Use Receber tudo ou parte para quitar várias vendas de uma vez, somente após o pagamento real.',
      ),
    ],
  },
  {
    id: 'equipamentos',
    title: 'Impressora, balança e etiquetas',
    description: 'Configuração e diagnóstico dos periféricos.',
    admin: true,
    steps: [
      step(
        'equipamentos.html',
        '#printer-form',
        'Configure a impressora',
        'Escolha o perfil e a fila instalada ou conexão de rede compatível.',
      ),
      step(
        'equipamentos.html',
        '#scale-form',
        'Configure a balança',
        'Confira modelo, porta e parâmetros. Use a leitura estável ou diagnóstico antes da operação.',
      ),
      step(
        'equipamentos.html',
        '#label-form',
        'Emita etiquetas',
        'Selecione o produto e confira a configuração da impressora antes de imprimir.',
      ),
      step(
        'equipamentos.html',
        '#detect-scale',
        'Encontre a balança',
        'Ligue a balança pelo cabo de dados, zere a tara, deixe um produto no prato e toque em Encontrar balança. Funciona com Toledo, Filizola, Systel e compatíveis. Confira se o peso mostrado é igual ao do visor antes de confirmar.',
      ),
      step(
        'equipamentos.html',
        '#scale-form',
        'Balança no segundo computador',
        'A balança ligada no segundo computador é configurada na tela dele e vale só para ele. Sem uma própria, ele usa a balança do computador principal.',
      ),
      step(
        'equipamentos.html',
        '#auto-scale',
        'Self-service por quilo',
        'Com a balança já lendo o peso, abra a Balança automática para o prato virar comanda sem ninguém clicar.',
      ),
      step(
        'balanca.html',
        '#start',
        'Balança automática',
        'Para self-service por quilo: escolha o produto e a impressora deste computador, salve e clique em Iniciar balança. Cada prato abre uma comanda e imprime o cupom; tire o prato antes do próximo.',
      ),
      step(
        'index.html',
        '#barcode',
        'Receba pelo cupom',
        'No caixa, passe o leitor no código de barras do cupom para abrir a conta. Com outra conta na tela, escolha juntar as duas ou abrir separada.',
      ),
      step(
        'equipamentos.html',
        '#jobs',
        'Cupons que não saíram',
        'Não enviado significa que nada chegou à impressora: o sistema tenta de novo sozinho e você pode reenviar. Conferir papel pede uma olhada na impressora antes de repetir.',
      ),
    ],
  },
  {
    id: 'relatorios',
    title: 'Analise resultados',
    description: 'Indicadores, períodos e exportações.',
    admin: true,
    steps: [
      step(
        'relatorios.html',
        '#sale-profit',
        'Veja o lucro de cada venda',
        'Em Lucro por venda, confira custo, lucro e margem de cada comanda e quanto do lucro do fiado já entrou. Venda com item sem custo informado fica fora da soma e mostra o que falta cadastrar.',
      ),
      step(
        'relatorios.html',
        '#period',
        'Escolha o período',
        'Defina as datas e aplique para atualizar os indicadores.',
      ),
      step(
        'relatorios.html',
        '#trend',
        'Interprete as vendas',
        'Compare faturamento líquido, pagamentos e horários. As devoluções aparecem no período do estorno.',
      ),
      step(
        'relatorios.html',
        '#menu-matrix',
        'Avalie o cardápio',
        'Confira a relação de popularidade e margem dos produtos quando houver dados de custo.',
      ),
      step(
        'relatorios.html',
        '#waiters',
        'Confira as gorjetas',
        'Compare as taxas cobradas, as lançadas no fiado e os repasses no período. O saldo acumulado é separado da receita de vendas; exporte as seções de gorjetas e repasses.',
      ),
      step(
        'relatorios.html',
        '#dre',
        'Confira descontos e taxas',
        'Confira descontos promocionais e taxas absorvidas pela loja. O fiado integra as vendas, mas entra no fluxo de caixa apenas quando recebido.',
      ),
      step(
        'relatorios.html',
        '#export-options',
        'Exporte os resultados',
        'Escolha as seções e exporte em PDF ou Excel conforme necessário.',
      ),
      step(
        'relatorios.html',
        '#flow',
        'Recebíveis e campanhas',
        'Confira a previsão das parcelas de cartão e as aplicações de promoções das vendas selecionadas. Previsão não é conciliação bancária.',
      ),
    ],
  },
];

export function availableGuides(user) {
  if (!user) return [];
  if (user.role === 'admin') return guides;
  if (user.role !== 'cashier') return [];
  return guides.filter((g) => !g.admin && (!g.catalog || user.catalogAllowed === true));
}

export function progressKey(user) {
  return 'pospdv:onboarding:v1:' + encodeURIComponent(user.id || user.role + ':' + user.name);
}

export function normalizeProgress(raw, allowed) {
  const input = raw && typeof raw === 'object' ? raw : {};
  const guide = allowed.find((g) => g.id === input.active);
  const completed = Array.isArray(input.completed) ? input.completed : [];
  return {
    welcomed: input.welcomed === true,
    hints: input.hints !== false,
    active: guide?.id || null,
    step:
      guide && Number.isInteger(input.step) && input.step >= 0 && input.step < guide.steps.length
        ? input.step
        : 0,
    paused: input.paused === true,
    completed: [...new Set(completed.filter((id) => allowed.some((g) => g.id === id)))],
  };
}
