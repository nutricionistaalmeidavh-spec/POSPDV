# HP0–HP7 — periféricos POSPDV

## Origem e adaptação

- PDVNexus commit 830e1710e43cbf1cfd73f2a031c9b6817bae7b6d, Windows 10: contratos de balança, protocolos Toledo/Filizola/genérico, layouts EAN, arquivos MGV/Urano, encoder Code128 e etiquetas. FEFO foi adaptado à movimentação de ingredientes (não copiado como saldo de produto).
- PDV-Nexus-2.0 commit f3debcb06193c7a4939b2a512fb4c1744e36970f: driver RAW Winspool e módulo retail-hardware portados; captura com duas leituras consistentes; fila e deduplicação adaptadas ao estado transacional do POSPDV.
- Nenhum serviço comercial obrigatório, nenhum módulo fiscal. Núcleo offline.

## Operação

Equipamentos: perfil da impressora com destino Caixa, estação ou Delivery; TCP privado, Windows USB/rede via spooler RAW, serial COM, 58/80 mm; A4 meia folha via driver Windows/GDI. A impressão automática é opt-in por perfil. O KDS permanece independente da impressão. Cada trabalho guarda seu perfil e conteúdo; recebimento de bytes pelo transporte não prova impressão física. Jobs interrompidos ou com falha são indeterminados; reenvio somente após conferência explícita. Reimpressão exige motivo e administrador. Backup restaurado não dispara automaticamente trabalhos pendentes. Gaveta manual depende da permissão e caixa aberto; automática somente em pagamento em dinheiro, perfil de caixa com gaveta e autoimpressão. Ajuste pino e pulso ao equipamento.
Balança: selecione porta detectada, baud, bits, paridade, modo streaming ou ENQ, divisor inteiro, perfil de etiqueta. Capture duas leituras estáveis após início da captura; frames inválidos, instáveis, negativos e sobrecarga não entram na venda. Leitura manual permanece alternativa explícita. Ramuza genérico NÃO significa modelo homologado. Etiqueta EAN-13 com checksum, peso/valor e SKU; código cadastrado exato tem precedência. Preço embutido incompatível com arredondamento do cadastro é recusado; não troca preço silenciosamente. Arquivos Toledo/Urano exigem SKU numérico compatível; validade em dias no catálogo.
Lotes: entrada com fabricação/validade, custo, quantidade, código interno Code128; etiquetas por driver do SO com dimensões e cópias. FEFO exclui vencidos na produção, prioriza data menor, registra alocações de lote e custo histórico. Estoque legado sem lote continua identificado como não rastreado, usado somente após lotes válidos. Descarte por lote é explícito. Validade é informada pelo operador, não inferida automaticamente.

## Homologação

Testes automatizados simulam protocolo, transporte TCP, fila, concorrência, rastreabilidade e navegador. Testar fisicamente modelo, cabo, driver, caracteres, corte, tamanho, leitura, tara, gaveta e reenvio antes de afirmar compatibilidade comercial. O Windows pode exigir driver do fabricante; não é dependência de serviço pago. Não expor periféricos na internet.
