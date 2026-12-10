# Diretrizes de desenvolvimento POSPDV

- Implementar a arquitetura definitiva acordada desde a primeira entrega. Não substituir componentes planejados por versões simplificadas, mocks, polling ou atalhos temporários sem autorização explícita do responsável.
- Quando houver impedimento técnico, registrar a limitação e não declarar o recurso concluído. Não reduzir o escopo silenciosamente.
- Operação local sem mensalidade nem dependência paga obrigatória; a release comercial exige ativação pelo e-mail da Central ArtiSys. Não publicar instalador livre. Preservar operação offline após ativação.
- Comunicação operacional: WebSocket primário, reconexão e recuperação de estado; polling apenas como contingência. Persistência SQLite e validação no servidor. Respeitar permissões por papel.
- Preservar UI, dados e compatibilidade existentes. Testar regressões antes de merge; validar fluxos reais no Chromium quando aplicável. Não alegar homologação física sem equipamento.
- Fixar dependências e versionar lockfile; instalações reprodutíveis com npm ci.
- Antes de cada commit de código, executar `npm run format` e `npm run format:check` (Prettier 3.6.2). Corrigir todos os erros e repetir a verificação até aprovação; não ignorar, desabilitar nem adiar o gate de formatação. Se não for possível executar localmente, usar um runner CI e validar o resultado antes de declarar a alteração pronta ou fazer merge.
