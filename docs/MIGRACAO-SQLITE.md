# Migração progressiva P14 e backup P15

O SQLite migra o JSON legado para metadados e registros individuais em uma transação.
O snapshot legado permanece intacto para inspeção, nunca é usado depois da migração.
Não fazer downgrade sobre a mesma pasta: o executável anterior não conhece as novas tabelas.
O contrato da API e do JSON de backup permanece compatível. O domínio ainda trabalha com uma visão completa do estado; consultas paginadas e normalização de itens, pagamentos e índices de negócio não foram concluídas.
Backup local diário, retenção de 14 dias, gravação atômica e limite compartilhado de 256 MiB entre exportação e restauração.
A licença e o certificado LAN são arquivos separados e não são substituídos pelo restore. Copie a pasta de dados para armazenamento externo regularmente.

O benchmark usa uma venda real como modelo de histórico sintético (10 mil, 50 mil, 100 mil), depois reabre a base e realiza outra venda pelos comandos reais. Não equivale a 100 mil operações HTTP simultâneas. Fotos reais são carregadas exclusivamente no QA visual, não no produto instalado.
