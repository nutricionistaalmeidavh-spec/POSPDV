# Integração ArtiSys P3, P4 e P6

Núcleo local, SQLite, sem API paga ou dependência de internet para operações do PDV.

## P3

- Promoções por quantidade e kits existentes; programação de dias e horários de happy hour no fuso de São Paulo, inclusive atravessando a meia-noite. Vigência congelada no primeiro item da comanda.
- Variantes são produtos com SKU, estoque e preço independentes, vinculados a um produto base. Cada variante possui cadastro próprio; adicionais existentes continuam separados.
- Histórico imutável de fichas técnicas; restaurar gera uma nova versão.

## P4

- Cadastro de clientes e vários endereços; histórico paginado por ID de cliente acessível ao administrador.
- Cardápio de consulta por QR geral ou mesa, opt-in, via HTTPS na rede privada. Sem pedidos pelo celular e sem dados pessoais públicos. Pode exigir confiar no certificado local.
- Comprovante não fiscal por texto, copiável offline ou abertura opcional do WhatsApp para envio manual. Não há API de disparo.

## P6

- Permissões granulares por grupo de ações para caixas, mantendo administração exclusiva. Usuários antigos conservam as permissões legadas. Chave de recuperação local de uso único, gerada previamente por administrador; armazenar fora do computador; gerar nova chave após restaurar backup.
- Auditoria de comandos por usuário e aprovação, com paginação e busca; diagnóstico local sem senhas.
- Contagem de caixa por denominação, motivo e aprovação administrativa opcional. Mantido um turno de caixa aberto por instalação.
- Comissão percentual opcional sobre receita líquida de venda vinculada ao garçom, separada de gorjeta, com conta a pagar. Devoluções reduzem comissão ainda não liquidada; comissões já pagas não são estornadas automaticamente.
- P5 da integração ArtiSys (especialização por segmentos: pizzarias, padarias e conveniências) descartado por decisão do responsável em 10/12/2026. Não integra o backlog futuro. Esta decisão não altera a numeração do roadmap histórico do POSPDV.
- Validar fluxos, persistência, segurança LAN, CI e instalador antes de publicar.
