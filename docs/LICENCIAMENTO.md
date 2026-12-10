# POSPDV — ativação comercial obrigatória na distribuição Windows

O instalador empacotado exige a licença POSPDV da Central ArtiSys antes do login local, inclusive quando já existem dados.
A Central emite um código de seis dígitos associado ao e-mail e ao produto POSPDV. O comprovante assinado P-256 é validado offline e guardado junto da identidade da instalação, separadamente do SQLite.
Não há mensalidade ou dependência de internet durante a operação após ativação válida. A verificação periódica não bloqueia por falha de rede.
A recuperação de senha usa o e-mail da licença, o usuário administrador existente, o código da Central e a nova senha; revoga sessões sem apagar dados.
O código-fonte e testes locais permanecem executáveis sem serviço externo; nenhum instalador livre é publicado.
A Central e o relay de e-mail precisam ser atualizados e homologados antes de distribuição. Não publicar release antes de testar ativação, recuperação e reinstalação real.
