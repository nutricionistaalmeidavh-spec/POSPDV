# Otimização de renderização P0–P7

Otimização do JavaScript nativo sem framework, serviços externos ou dependências pagas.

| Fase | Implementação e evidência |
| --- | --- |
| P0 | Baseline de gravação redundante com SQLite real: trigger rejeita atualização de payload idêntico. Run 48812862285 reproduziu a falha. Métricas de bytes, latência, mutações DOM, heap e requisições em qa-artifacts/performance/render-mutations.json. |
| P1 | Índices Map para cálculo de custos em lote; consolidação SQL reaproveitada; GET /api/state?scope=... reduz campos e evita custos, board e resumos fora dos fluxos que necessitam. API sem scope permanece compatível. |
| P2 | Alterações persistidas determinam as coleções notificadas; telas interessadas pedem snapshots diferenciais por entidade. Revisão do snapshot evita GET duplicado após ação própria; lacunas, reconexão e eventos sem escopo forçam recuperação completa. Permissões continuam no servidor. |
| P3 | Patch de DOM por chave, reconciliação de linhas e guardas de projeção; preservação de nós não afetados no caixa, KDS, garçom, catálogo, mesas, comandas e financeiro. |
| P4 | Catálogo, cardápio remoto, consulta F2 e favoritos paginados em até 100 itens; busca indexada, debounce nas listas principais. Consulta paginada no servidor e seleção de referências por busca. |
| P5 | Proxies ignoram atribuições idênticas; SQL condicional evita regravar payloads iguais e coleções inteiras; contagem por coleção de gravações efetivas. A auditoria continua sendo persistida. |
| P6 | Cache de custos, totais de caixa e até três relatórios de no máximo 10 mil vendas; invalidação por coleção. Financeiro atualiza seções por projeções; BI não reconstrói gráficos se os dados forem iguais. |
| P7 | Suite Node e Chromium com 50 mil SKUs, limite de 100 linhas, latência de busca, tarefas longas, heap, mutações, identidade das linhas, impressão não afeta telas não relacionadas e apenas um GET após comando KDS. |

## Critérios e limites

- Busca: meta de referência 150 ms, limite de regressão do CI 350 ms (runner compartilhado). Medir p95 de cinco pesquisas e registrar valores reais.
- Heap: coleta de lixo via CDP antes/depois de 20 pesquisas, limite de crescimento de 20 MiB. Não equivale a endurance de várias horas.
- Sem mutações na lista ao ajustar quantidade; nó de item existente preservado após adicionar outro.
- Sem GET para caixa/KDS/financeiro após alteração de impressora; um GET após avanço no KDS.
- Testes não representam periféricos físicos ou hardware do cliente. Não declarar ganho percentual sem medição comparável.
- Usar npm run test:render isoladamente ou npm run test:browser no CI, além de npm test, npm run check, npm run format:check e build Windows.

Nenhuma dependência paga, nenhuma alteração no modelo de licenciamento, nenhum envio de telemetria externa.

## Complemento: consulta sob demanda e delta por entidade

As telas migradas optam por compact=1 e sync=1; o endpoint sem parâmetros mantém o contrato antigo para integrações. Produtos são consultados por página (100 resumos) ou até 100 códigos exatos, sem perda de zeros à esquerda. Fotos e adicionais completos chegam somente na consulta de detalhes. Fichas e promoções solicitam custo apenas com autorização administrativa. A sessão de garçom não recebe produtos inativos.

O servidor mantém cursores opacos vinculados à identidade e projeção, limitados a 32 entradas e 16 MiB. Respostas diferenciais incluem upserts, remoções, campos alterados e, quando necessário, ordem. Cursor ausente, inválido, expirado ou reconexão retorna snapshot completo da projeção autorizada. WebSocket continua transportando invalidações por coleção; o HTTP transfere entidades alteradas. O servidor ainda compara snapshots e mantém o catálogo indexado em memória. Não é replicação de banco entre dispositivos.

Validação intermediária em CI com 50 mil SKUs: estado do catálogo 180 bytes, página de 100 produtos 16.684 bytes, busca máxima de cinco medições 96 ms, heap de 1.818.252 para 1.962.608 bytes em 20 buscas. A execução anterior à migração dos módulos administrativos foi aprovada; revalidar a branch final integralmente.
