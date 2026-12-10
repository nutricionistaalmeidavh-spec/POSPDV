# Migração progressiva P14 e backup P15

O SQLite migra o JSON legado para metadados e registros individuais em uma transação.
O snapshot legado permanece intacto para inspeção, nunca é usado depois da migração.
Não fazer downgrade sobre a mesma pasta: o executável anterior não conhece as novas tabelas.
O contrato da API e do JSON de backup permanece compatível. O domínio ainda trabalha com uma visão completa do estado; consultas paginadas e normalização de itens, pagamentos e índices de negócio não foram concluídas.
Backup local diário, retenção de 14 dias, gravação atômica e limite compartilhado de 256 MiB entre exportação e restauração.
A licença e o certificado LAN são arquivos separados e não são substituídos pelo restore. Copie a pasta de dados para armazenamento externo regularmente.

O benchmark usa uma venda real como modelo de histórico sintético (10 mil, 50 mil, 100 mil), depois reabre a base e realiza outra venda pelos comandos reais. Não equivale a 100 mil operações HTTP simultâneas. Fotos reais são carregadas exclusivamente no QA visual, não no produto instalado.

## P16 — tabelas de negócio e gravação incremental

`orders` (colunas indexadas: número, status, mesa, cartão, cliente, turno, datas e restrições de unicidade),
`records` (demais coleções) e `meta`. Migra automaticamente de `pos_meta`/`pos_records` (P14) ou de
`pos_state`; as tabelas anteriores ficam intactas e não são mais lidas. O estado fica em memória no servidor e
cada comando grava somente as linhas alteradas (rastreadas por Proxy); falhas restauram memória e banco.
`npm run test:perf` com 100 mil vendas: venda em ~12 ms. Consultas paginadas: `GET /api/orders`.

## P17 — histórico fora da memória

`orders` passa a ter chave por `id` (conversão automática do P16). A memória guarda só pedidos quentes:
abertos, do turno aberto, fechados nas últimas 48 h ou com entrega/produção em andamento; os demais saem
ao abrir e a cada 500 comandos. Relatórios leem o período por SQL (`closed_at`), turnos têm pagamentos
agregados em SQL (`json_each`), backup exporta todos os pedidos do banco e a reimpressão traz um pedido
antigo de volta temporariamente. `npm run test:perf` (vendas espalhadas por 365 dias): com 100 mil vendas,
~550 pedidos em memória e venda em ~2 ms. Ainda em memória: tickets, movimentos de estoque e eventos.
