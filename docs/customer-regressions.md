# Regressões de clientes — POSPDV

Escopo: PDV-ARTISYS, PDV Plus (pdv-better), PDVNexus e POSPDV. Base: POSPDV 2.0.0.
Todos os cenários usam fixtures descartáveis e ferramentas OSS; nenhum dado de cliente ou serviço pago é necessário.

| Origem                       | Cenário                                                                  | Evidência automatizada nesta branch                                                                                                                     |
| ---------------------------- | ------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Nexus #16 / Plus #22         | SQLite ocupado, falha de gravação e processo encerrado durante transação | customer-regressions.test.js; falha física por disco cheio ainda não reproduzida                                                                        |
| Nexus #52                    | Backups crescem por aninhamento                                          | customer-regressions.test.js: 16 dias, retenção e tamanho; carga com snapshot legado inflado ainda pendente                                             |
| Nexus #47/#49                | Catálogo grande, histórico e latência de venda                           | perf.mjs: 1k/10k/50k produtos com 10k/50k/100k vendas; não equivale a endurance contínuo                                                                |
| Nexus #48 / ArtiSys #178     | Campo de código em viewport compacto                                     | customer-regressions-browser.mjs: 1024×768 e 1366×768                                                                                                   |
| Nexus #51                    | Impressora indisponível ou reinício em envio                             | customer-regressions.test.js: falha, estado incerto, retry deliberado                                                                                   |
| Plus #37/#38                 | Etiqueta PT260 quebrada                                                  | customer-regressions-browser.mjs: HTML real, PDF e MediaBox em cinco formatos, duas cópias; validação física e extração independente de texto pendentes |
| ArtiSys #170                 | Scanner preserva zeros à esquerda                                        | customer-regressions-browser.mjs: dois SKUs distintos                                                                                                   |
| ArtiSys #180/#181            | 20 itens personalizados, sem fantasmas, preço e comprovante              | customer-regressions.test.js                                                                                                                            |
| ArtiSys #170                 | Reenvio de pagamento integral                                            | customer-regressions.test.js; correção da persistência da chave de idempotência                                                                         |
| Plus #42 / ArtiSys #214/#215 | Ajuste de saldo e inativação/reativação sem perder venda                 | customer-regressions.test.js; motivo e delta auditável do ajuste ainda pendentes                                                                        |
| Plus #41                     | Recuperação com falha de backup                                          | commercial-http.test.js; snapshot SQLite obrigatório antes da troca de senha                                                                            |
| Plus #44                     | Download interrompido                                                    | customer-regressions.test.js; limpeza e nova tentativa, sem instalar                                                                                    |
| ArtiSys #203                 | Primeiro cadastro até venda real                                         | customer-regressions-electron.mjs: login, catálogo, caixa, pagamento e SQLite reaberto                                                                  |
| Plus #29                     | Fuso, fiado, relatórios acima de 500                                     | suítes existentes analytics-model, checkout-plus, escalabilidade; reprodução específica de timezone e exportação completa ainda deve ser ampliada       |
| ArtiSys #176/#200            | Cadastro independente de destino KDS                                     | domínio canônico existente; teste de falha da interface específico pendente                                                                             |
| ArtiSys #182/#184            | Primeiro host, pareamento, reativação                                    | pairing/commercial existentes; reinstalação com nova identidade pendente                                                                                |
| ArtiSys #215/#228            | Operadores, cancelamentos, edição e KDS                                  | auth-browser, comandas-browser, approval-http, caixa-estoque-fefo existentes; cinco jornadas completas no Electron ainda pendentes                      |
| Plus #44 / Nexus #10         | Atualização entre versões reais, reinício e consentimento                | update.test.js e instalação/reinstalação Windows existentes; upgrade entre duas versões publicadas ainda pendente                                       |

## Gates

- `npm test`: inclui a suíte de regressão.
- `npm run test:customer`: execução direcionada.
- `npm run test:browser`: inclui o novo fluxo Chromium e salva PDFs/capturas em qa-artifacts.
- `npm run test:perf`: vendas e catálogo combinados.
- `npm run test:customer:electron`: jornada autenticada em Electron real de desenvolvimento.
- Windows: smoke do executável empacotado e instalação/reinstalação legada existentes, mais jornada Electron.
- Releases por tag exigem o QA Chromium e desempenho no job Windows antes da publicação.
- A homologação de PT260, POS80 e balança serial reais não é substituída pela CI.

Não declarar fases completas nem publicar release enquanto os gates do commit integrado não estiverem verdes. Esta matriz distingue testes existentes, regressões novas e cenários que ainda precisam de execução ou implementação.
