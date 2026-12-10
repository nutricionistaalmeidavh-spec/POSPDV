# Diretrizes de desenvolvimento POSPDV

- Implementar a arquitetura definitiva acordada desde a primeira entrega. Não substituir componentes planejados por versões simplificadas, mocks, polling ou atalhos temporários sem autorização explícita do responsável.
- Quando houver impedimento técnico, registrar a limitação e não declarar o recurso concluído. Não reduzir o escopo silenciosamente.
- Núcleo local, gratuito e open source; serviços pagos apenas como opções explícitas, jamais dependências obrigatórias. Preservar operação sem internet.
- Comunicação operacional: WebSocket primário, reconexão e recuperação de estado; polling apenas como contingência. Persistência SQLite e validação no servidor. Respeitar permissões por papel.
- Preservar UI, dados e compatibilidade existentes. Testar regressões antes de merge; validar fluxos reais no Chromium quando aplicável. Não alegar homologação física sem equipamento.
- Fixar dependências e versionar lockfile; instalações reprodutíveis com npm ci.
