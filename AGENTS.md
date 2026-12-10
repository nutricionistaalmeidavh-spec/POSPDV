# Diretrizes de desenvolvimento POSPDV

- Implementar a arquitetura definitiva acordada desde a primeira entrega. Não substituir componentes planejados por versões simplificadas, mocks, polling ou atalhos temporários sem autorização explícita do responsável.
- Quando houver impedimento técnico, registrar a limitação e não declarar o recurso concluído. Não reduzir o escopo silenciosamente.
- Operação local sem mensalidade nem dependência paga obrigatória; a release comercial exige ativação pelo e-mail da Central ArtiSys. Não publicar instalador livre. Preservar operação offline após ativação.
- Comunicação operacional: WebSocket primário, reconexão e recuperação de estado; polling apenas como contingência. Persistência SQLite e validação no servidor. Respeitar permissões por papel.
- Preservar UI, dados e compatibilidade existentes. Testar regressões antes de merge; validar fluxos reais no Chromium quando aplicável. Não alegar homologação física sem equipamento.
- Fixar dependências e versionar lockfile; instalações reprodutíveis com npm ci.
- Antes de cada commit de código, executar `npm run format` e `npm run format:check` (Prettier 3.6.2). Corrigir todos os erros e repetir a verificação até aprovação; não ignorar, desabilitar nem adiar o gate de formatação. Se não for possível executar localmente, usar um runner CI e validar o resultado antes de declarar a alteração pronta ou fazer merge.

## Tour e ações guiadas (Definition of Done)

- Toda funcionalidade nova ou mudança de fluxo perceptível ao usuário deve ampliar o guia correspondente em `src/onboarding-model.js`, com etapa útil, alvo real e respeito às permissões. Criar nova trilha apenas quando nenhuma existente fizer sentido.
- O guia é opcional para o usuário, mas a avaliação de impacto no guia é obrigatória para desenvolvimento. Validar em Chromium quando a interface mudar; não simular vendas, pagamentos ou outras operações reais.
- O teste `test/onboarding-policy.test.js` compara o conteúdo das etapas e arquivos alterados contra a base do PR no CI. Alterar apenas o título de um guia, reordenar ou remover etapas não atende à regra.
- Para correção interna, refatoração, segurança, desempenho ou ajuste visual sem mudança de operação, acrescentar uma exceção ao final de `docs/onboarding-exceptions.json`, indicando cada caminho exato e justificativa específica. Não reutilizar nem editar exceções antigas. Revisar a pertinência da justificativa no PR.
- O gate é conservador: mudanças em código de módulos exigem etapa do módulo; componentes compartilhados e backend exigem etapa de um fluxo afetado ou exceção. A revisão humana confirma se a orientação realmente cobre a funcionalidade, pois o teste não infere intenção semântica.
