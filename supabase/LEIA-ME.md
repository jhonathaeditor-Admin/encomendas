# Ligar a versão 2

Faça na ordem. Nenhum passo muda a página atual, que continua funcionando o tempo todo. O melhor horário é fora do pico da portaria.

Os passos 1 a 3 são feitos no painel do Supabase, no projeto da Central.

## Antes de começar: teste no PDA

Com a pasta `v2/` já publicada, abra no PDA `https://jhonathaeditor-admin.github.io/encomendas/demonstracao/`. Em **Controles**, escolha **Câmera de verdade** e **Imprimir de verdade**. Fotografe uma etiqueta qualquer, confirme, assine o cupom que sair e dê baixa nele. Os moradores são inventados e nada é gravado. Se a câmera, a impressão e a leitura do cupom funcionarem ali, funcionam na versão 2.

## 1. Cópia de segurança

1. Abra **SQL Editor** e crie uma consulta nova.
2. Cole o conteúdo inteiro de `migracoes/20261222_copia_de_seguranca.sql` e clique em **Run**.
3. Aparece uma tabela com seis linhas. As colunas `em_uso` e `copiadas` precisam ter os mesmos números.

A cópia fica dentro do próprio banco, numa gaveta que o site não enxerga. As fotos não entram nela, porque a versão 2 não mexe nas que já existem.

## 2. Banco

1. No **SQL Editor**, em outra consulta nova, cole o conteúdo inteiro de `migracoes/20261222_central_v2.sql` e clique em **Run**. Se o painel perguntar se quer mesmo executar, confirme.
2. No final aparece `tudo certo` na coluna `resultado`.

Se aparecer `tudo certo no banco, mas há conta sem perfil`, alguma conta de login não está na tabela `perfis`. Ela só entra na versão 2 depois de ganhar uma linha nessa tabela, com o papel `portaria` ou `gestao`.

Se aparecer um erro com `lock timeout`, nada foi mudado: alguém estava gravando naquele instante. É só clicar em **Run** de novo.

## 3. Função que envia os avisos

1. Abra **Edge Functions**, crie uma função nova pelo editor do painel e dê o nome `enviar-avisos`.
2. Apague o exemplo que vem pronto, cole o conteúdo inteiro de `functions/enviar-avisos/index.ts` e clique em **Deploy**.
3. Confira se **Verify JWT** está ligado.

Ela usa os segredos que a função `disparar-whatsapp` já usa (`EVOLUTION_URL`, `EVOLUTION_KEY` e `EVOLUTION_INSTANCE`). Não há nada novo para cadastrar.

Nenhuma mensagem sai sozinha por causa deste passo. As mensagens só saem quando alguém toca no botão de avisar.

## 4. Página

Abra `https://spaziomontero.github.io/` e entre com a mesma conta de sempre. Até o passo 2, essa página só dizia que a versão nova ainda não tinha sido ligada.

A página é publicada quando a pasta `v2/` entra na ramificação principal do repositório, e leva um ou dois minutos para aparecer. Isso pode ser feito antes de tudo, sem risco.

## 5. PDA

1. **Impressão direta.** No aplicativo RawBT, em **Settings**, marque **Start printing automatically on the default printer** e confira a impressora escolhida em **Your printers**. Sem isso, o RawBT pergunta a impressora a cada cupom.
2. **Ícone.** No Chrome, com a Central aberta, toque nos três pontinhos e em **Adicionar à tela inicial**. Pelo ícone ela abre sem a barra de endereço, e o recarregar fica em **Mais**, **Atualizar**.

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
