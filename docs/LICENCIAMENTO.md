# POSPDV — ativação comercial obrigatória na distribuição Windows

O instalador empacotado exige a licença POSPDV da Central ArtiSys antes do login local, inclusive quando já existem dados.
A Central emite um código de seis dígitos associado ao e-mail e ao produto POSPDV. O comprovante assinado P-256 é validado offline e guardado junto da identidade da instalação, separadamente do SQLite.
Não há mensalidade ou dependência de internet durante a operação após ativação válida. A verificação periódica não bloqueia por falha de rede.
A recuperação de senha usa o e-mail da licença, o usuário administrador existente, o código da Central e a nova senha; revoga sessões sem apagar dados.
O código-fonte e testes locais permanecem executáveis sem serviço externo; nenhum instalador livre é publicado.
A Central e o relay de e-mail precisam ser atualizados e homologados antes de distribuição. Não publicar release antes de testar ativação, recuperação e reinstalação real.

## Computadores adicionais (2.0.9)

O segundo computador não tem licença nem banco próprios: ele se conecta ao principal (`server/terminal.js`) e ocupa uma vaga da mesma licença. O principal pede a vaga em `POST /v1/pospdv/terminals`; o limite é o **Alterar limite** da Central, com padrão 1.
O código tem 6 caracteres, vale 15 minutos e uma única conexão. As duas pontas provam que conhecem o código sem enviá-lo, e a prova inclui o certificado da conexão; depois o segundo computador só aceita aquele certificado e usa credencial própria, guardada com hash no principal.
A vaga é liberada em Configurações (Remover) ou na Central (Desativar PC adicional). Sem internet, um computador já conectado continua funcionando.
A porta usada é a 3212 do principal. O acesso de caixa pelo navegador, com rede HTTPS e certificado instalado à mão, continua disponível e não ocupa vaga.
