# Extensão da auditoria P6–P10

O roadmap original terminava em P5. Esta extensão foi definida para aprofundar a cobertura dos incidentes e fechar lacunas de QA, sem alterar o modelo comercial. Base: PR #33, branch qa/customer-regressions-p0-p5, commit a5367fd4de7bfe44bd3c86378463161b910e3be8.

| Fase | Escopo                                       | Evidência                                                                                                                                      |
| ---- | -------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| P6   | Recuperação transacional e falha de gravação | Teste SQLite real com RAISE(ROLLBACK), estado antes/depois, nova venda e quick_check. Não equivale a disco físico cheio.                       |
| P7   | Auditoria de pagamento e autoria             | Reenvio mantém paidBy original e usa evento order.pay.replay; evento original continua único.                                                  |
| P8   | Concorrência e conciliação                   | Oito reenvios concorrentes por outro usuário em HTTP autenticado; exportação de 601 vendas em XLSX e virada do dia em São Paulo.               |
| P9   | Integridade da distribuição                  | Rejeição de redirecionamento externo e checksum ambíguo, limpeza do download. Não executa upgrade entre duas releases reais.                   |
| P10  | QA permanente e evidência independente       | Extração de nome, preço e código por página PDF via Poppler; checkout Electron por controles reais; inclusão no comando test:customer e no CI. |

## Validação e pendências

O PR #33 teve CI Linux completo verde e 141 testes Node Windows aprovados. O Electron falhou aguardando resposta de pagamento pelo F9. Esta extensão troca a jornada automatizada para o checkout avançado F10; isso não comprova a operação F9 com prompt nativo, que requer teste separado. O teste é de Electron de desenvolvimento, não do instalador comercial.

Manter os gates do PR e a validação Windows antes de integrar. Hardware físico, endurance prolongado, disco físico cheio, upgrade entre releases e demais lacunas listadas em customer-regressions.md continuam sujeitos a validação. Nenhum serviço pago obrigatório foi adicionado.
