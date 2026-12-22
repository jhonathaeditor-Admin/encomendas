# Ligar a versão 2

Faça na ordem. Os passos 1 a 3 não mudam nada na página atual, que continua funcionando o tempo todo. O melhor horário é fora do pico da portaria.

Tudo é feito no painel do Supabase, no projeto da Central.

## 1. Cópia de segurança

1. Abra **SQL Editor** e crie uma consulta nova.
2. Cole o conteúdo inteiro de `migracoes/20261222_copia_de_seguranca.sql` e clique em **Run**.
3. Aparece uma tabela com seis linhas. As colunas `em_uso` e `copiadas` precisam ter os mesmos números.

A cópia fica dentro do próprio banco, numa gaveta que o site não enxerga. As fotos não entram nela, porque a versão 2 não mexe nas que já existem.

## 2. Banco

1. No **SQL Editor**, em outra consulta nova, cole o conteúdo inteiro de `migracoes/20261222_central_v2.sql` e clique em **Run**. Se o painel perguntar se quer mesmo executar, confirme.
2. No final aparece `tudo certo` na coluna `resultado`.

Se aparecer um erro com `lock timeout`, nada foi mudado: alguém estava gravando naquele instante. É só clicar em **Run** de novo.

## 3. Função que envia os avisos

1. Abra **Edge Functions**, crie uma função nova pelo editor do painel e dê o nome `enviar-avisos`.
2. Apague o exemplo que vem pronto, cole o conteúdo inteiro de `functions/enviar-avisos/index.ts` e clique em **Deploy**.
3. Confira se **Verify JWT** está ligado.

Ela usa os segredos que a função `disparar-whatsapp` já usa (`EVOLUTION_URL`, `EVOLUTION_KEY` e `EVOLUTION_INSTANCE`). Não há nada novo para cadastrar.

Nenhuma mensagem sai sozinha por causa deste passo. As mensagens só saem quando alguém toca no botão de avisar.

## 4. Página

A página da versão 2 é publicada quando a pasta `v2/` entra na ramificação principal do repositório. Depois de um ou dois minutos, abra `https://jhonathaeditor-admin.github.io/encomendas/v2/` e entre com a mesma conta de sempre.

# Voltar atrás

- **Só parar de usar.** Volte para o endereço da versão atual, ou toque em **Mais** e **Versão antiga**. Não é preciso mexer no banco: tudo o que foi feito na versão 2 aparece lá.
- **Desligar no banco.** No **SQL Editor**, rode `migracoes/20261222_central_v2_desfazer.sql`. As encomendas registradas, as baixas e as fotos continuam; saem só as funções da versão 2. O registro de quem fez cada coisa é preservado.
- **Ligar de novo.** Rode `migracoes/20261222_central_v2.sql` outra vez. Ele pode ser repetido sem risco.

# O que cada arquivo faz

| Arquivo | Para quê |
|---|---|
| `migracoes/20261222_copia_de_seguranca.sql` | copia as seis tabelas antes de qualquer mudança |
| `migracoes/20261222_central_v2.sql` | acrescenta o que a versão 2 usa; nenhuma tabela atual ganha ou perde coluna |
| `migracoes/20261222_central_v2_desfazer.sql` | tira o que foi acrescentado e preserva os dados |
| `functions/enviar-avisos/index.ts` | envia os avisos da fila, um por vez e com intervalos |
| `base/estrutura.sql` | estrutura do banco antes da versão 2, só para montar banco de teste |
