# Testes, simulador e medições

Tudo aqui roda no computador de quem desenvolve, com dados fictícios. Nenhum teste fala com o projeto real nem envia mensagem de verdade: um simulador faz o papel do Supabase, com um Postgres local por trás, e responde nos mesmos endereços que as páginas usam.

## O que precisa ter instalado

- Node 22 ou mais novo
- PostgreSQL 16 ou mais novo (`initdb`, `pg_ctl` e `psql`)
- Playwright com o Chromium

## Preparar os bancos

São dois modelos: `antes` é a estrutura atual e `depois` é a mesma com a migração da versão 2. Cada teste trabalha numa cópia descartável.

```bash
testes/banco/subir.sh antes antes
```

```bash
testes/banco/subir.sh depois depois
```

## Abrir as páginas no computador

```bash
testes/banco/subir.sh central depois && node testes/abrir.mjs central
```

Abre um navegador na versão 2 com a câmera simulada. As contas de teste são `portaria@teste.local` e `gestao@teste.local`, com a senha `teste123`.

## Rodar os testes

| Comando | O que confere |
|---|---|
| `node --test testes/unidade/` | busca de moradores e recursos que o navegador do PDA não tem |
| `node testes/banco/testar.mjs <cópia-do-depois>` | regras do banco: permissões, repetição, duas pessoas ao mesmo tempo |
| `BANCO=<cópia-do-depois> node --test testes/servidor/avisos.mjs` | função que envia os avisos |
| `node --test testes/telas/receber.mjs` (e os outros da pasta) | as telas, como o porteiro usa, conferindo o que ficou gravado |
| `node testes/banco/ensaiar.mjs antes` | ensaio da migração: aplica com gente gravando, compara, desfaz e aplica de novo |

`testes/telas/juntas.mjs` usa a página atual e a versão 2 ao mesmo tempo no mesmo banco. `testes/telas/demonstracao.mjs` confere a demonstração, inclusive que ela não encosta no login nem nas fotos da Central de verdade que estejam no mesmo navegador.

## Medir

```bash
testes/medir/comparar.sh /tmp/medidas && node testes/medir/resumo.mjs /tmp/medidas/antes /tmp/medidas/depois
```

Para medir só uma parte, escreva o nome dela depois da pasta: `abrir`, `busca`, `receber`, `baixa` ou `lote`.

Um robô faz o mesmo roteiro nas duas versões: toca, rola e digita como uma pessoa e conta cada ação. As condições são as mesmas: tela de 360 por 592, processador seis vezes mais lento, internet de 60 ms e 10 Mb/s e os tempos de servidor vistos em uso real. As esperas são medidas; o tempo humano é um modelo e aparece separado.

O que o robô não consegue medir, porque depende do aparelho: abrir o aplicativo de câmera do Android, voltar da impressão do RawBT, foco e luz da câmera real.
