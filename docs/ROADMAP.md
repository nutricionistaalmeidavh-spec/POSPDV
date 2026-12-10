# POSPDV — roadmap vigente (sem fiscal)

P0–P8: arquitetura, vendas, produtos, mesas, KDS, garçons, estoque, delivery, equipamentos. P9: financeiro e BI; P10: infraestrutura e segurança; P11: QA; P12: desktop Windows. **Emissão fiscal, NF-e, NFC-e, SEFAZ e certificado fiscal não fazem parte do projeto.** Comprovantes não fiscais. Certificado HTTPS local é apenas para criptografar LAN.

Nenhuma dependência comercial obrigatória. Validar cada execução CI, o instalador e os periféricos físicos antes da distribuição. Releases somente por tag deliberada, não por todo merge.

## Escalabilidade de dados e comandas sem mesa (dez/2026)

- Persistência normalizada em SQLite: `orders` (uma linha por pedido, colunas indexadas: número, status,
  mesa, cartão, cliente, turno, datas), `records` (demais coleções, uma linha por registro) e `meta`.
  Cada comando grava apenas as linhas alteradas; antes, o banco inteiro era um único JSON regravado a cada venda.
- Restrições no banco: `UNIQUE(number)`, `UNIQUE(id)`, mesa e cartão únicos entre pedidos abertos
  (índices parciais), código de produto único.
- Migração automática do formato antigo (`pos_state` → `pos_state_legacy`, mantido como cópia).
- `/api/state` envia apenas o conjunto operacional (abertas, turno atual, últimas 24 h, janelas de
  movimentos/eventos/impressões). Histórico via `GET /api/orders?q=&status=&limit=&before=` (paginação por cursor).
- Busca global de comandas no caixa (F3) e em Comandas: nº do pedido, nº do cartão, cliente, mesa ou canal.
- Comanda sem mesa: campo `card` (cartão físico), canal `Comanda`, único entre abertas e reutilizável; garçom
  abre/seleciona por cartão; ação `order.card` troca o cartão.
- Medição (3 comandos por venda): 146 ms/venda com 6 mil vendas → ~2 ms/venda com 20 mil vendas.

Limitações registradas: o estado continua carregado inteiro em memória no servidor (leitura rápida, mas a RAM
cresce com o histórico — ~1 KB por pedido); arquivamento de pedidos antigos fora da memória e relatórios
calculados por SQL são o próximo passo. Não há seletor de "modo de operação" (mesa/comanda): os dois
convivem sempre.
