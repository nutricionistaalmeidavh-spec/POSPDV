# HP0–HP7 — periféricos POSPDV

## Origem e adaptação

- PDVNexus commit 830e1710e43cbf1cfd73f2a031c9b6817bae7b6d, Windows 10: contratos de balança, protocolos Toledo/Filizola/genérico, layouts EAN, arquivos MGV/Urano, encoder Code128 e etiquetas. FEFO foi adaptado à movimentação de ingredientes (não copiado como saldo de produto).
- PDV-Nexus-2.0 commit f3debcb06193c7a4939b2a512fb4c1744e36970f: driver RAW Winspool e módulo retail-hardware portados; captura com duas leituras consistentes; fila e deduplicação adaptadas ao estado transacional do POSPDV.
- Nenhum serviço comercial obrigatório, nenhum módulo fiscal. Núcleo offline.

## Operação

Equipamentos: perfil da impressora com destino Caixa, estação ou Delivery; TCP privado, Windows USB/rede via spooler RAW, serial COM, 58/80 mm; A4 meia folha via driver Windows/GDI. Perfis novos já imprimem ao concluir a venda; desmarque para desligar. O KDS permanece independente da impressão. Cada trabalho guarda seu perfil e conteúdo; recebimento de bytes pelo transporte não prova impressão física. Quando nada chegou à impressora (desligada, cabo solto, porta ocupada) o trabalho fica como não enviado, é repetido sozinho três vezes e pode ser reenviado sem conferência. Envio interrompido no meio pede conferência do papel. A 2ª via sai identificada, com registro, e exige administrador, salvo liberação para o caixa em Equipamentos. A conta de comanda aberta e o cupom da venda são trabalhos distintos. Backup restaurado não dispara automaticamente trabalhos pendentes. Gaveta manual depende da permissão e caixa aberto; automática em pagamento em dinheiro, sangria e suprimento, com perfil de caixa com gaveta, mesmo sem cupom automático. Ajuste pino e pulso ao equipamento.
Balança: em Equipamentos, Encontrar balança testa portas e protocolos comuns e pede conferência do peso. No caixa, produtos por quilo leem o peso ao abrir. Configuração manual: selecione porta detectada, baud, bits, paridade, modo streaming ou ENQ, divisor inteiro, perfil de etiqueta. Capture duas leituras estáveis após início da captura; frames inválidos, instáveis, negativos e sobrecarga não entram na venda. Leitura manual permanece alternativa explícita. Ramuza genérico NÃO significa modelo homologado. Systel (Croma/Clipse) segue o manual do fabricante, 9600 8N1, pedido ENQ, quadro STX peso ETX com byte de conferência e resposta ACK; o byte de conferência não é verificado, porque o manual não publica o cálculo, e a leitura exige dois pesos iguais. Falta validar com a balança física. Etiqueta EAN-13 com checksum, peso/valor e SKU; código cadastrado exato tem precedência. Preço embutido incompatível com arredondamento do cadastro é recusado; não troca preço silenciosamente. Arquivos Toledo/Urano exigem SKU numérico compatível; validade em dias no catálogo.
Lotes: entrada com fabricação/validade, custo, quantidade, código interno Code128; etiquetas por driver do SO com dimensões e cópias. FEFO exclui vencidos na produção, prioriza data menor, registra alocações de lote e custo histórico. Estoque legado sem lote continua identificado como não rastreado, usado somente após lotes válidos. Descarte por lote é explícito. Validade é informada pelo operador, não inferida automaticamente.

## Homologação

Testes automatizados simulam protocolo, transporte TCP, fila, concorrência, rastreabilidade e navegador. Testar fisicamente modelo, cabo, driver, caracteres, corte, tamanho, leitura, tara, gaveta e reenvio antes de afirmar compatibilidade comercial. O Windows pode exigir driver do fabricante; não é dependência de serviço pago. Não expor periféricos na internet.

## Homologação com periféricos virtuais

`scripts/perifericos-virtuais.mjs` abre o aplicativo real e simula impressora ESC/POS, gaveta e balança: cupom automático, corte, pulso da gaveta, 2ª via, sangria, impressora desligada e religada, produto por quilo e balança desconectada. No Windows usa uma fila real do spooler e roda em toda release. As portas COM da balança só são simuladas quando `POSPDV_QA_BALANCA` informa um par virtual. Não substitui a conferência com o equipamento físico (cabo, velocidade, modelo da balança e solenoide da gaveta).
