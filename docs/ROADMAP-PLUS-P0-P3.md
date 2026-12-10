# Roadmap Plus P0–P3

- P0: backup SQLite validado e JSON, migração conservadora de compras comprovadas. Restauração nativa de cópia local com prévia, checksum e preservação da base anterior; mensagens explícitas de bloqueio, corrupção e disco cheio. Recuperação offline por chave de uso único já incorporada à main no PR #30; preservada nesta compatibilização.
- P1: turnos independentes por operador autenticado (terminal lógico), consolidação e perfil gerente restrito, fechamento cego. Acesso administrativo continua local; terminais de caixa HTTPS LAN são opt-in e exigem conta de caixa distinta.
- P2: cartão manual 2–12x, taxa por plano fixa/percentual absorvida ou repassada, previsão mensal das vendas selecionadas (não conciliação), histórico e líquido antes de devoluções.
- P3: combinação ótima de kits, prioridade de desempate, preço por kg em peso mínimo e preço base promocional de produto com adicionais, margem estimada e histórico de campanhas. Etiquetas com preço embutido e combos personalizados não participam dessas regras. Limite explícito de 200 mil avaliações por componente.

CI e homologação Chromium pendentes. Sem nova dependência paga.
