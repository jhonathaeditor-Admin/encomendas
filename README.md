# Central de Encomendas

Página da portaria para receber encomendas, imprimir o cupom, avisar os moradores pelo WhatsApp e dar baixa na retirada.

Existem duas versões ao mesmo tempo, usando **os mesmos dados**, e uma demonstração com dados inventados:

| | Endereço | Arquivos |
|---|---|---|
| Versão atual | `https://jhonathaeditor-admin.github.io/encomendas/` | `index.html` |
| Versão 2 | `https://spaziomontero.github.io/` | cópia da pasta `v2/`, feita pelo `publicar.sh` |
| Versão 2, endereço antigo | `https://jhonathaeditor-admin.github.io/encomendas/v2/` | pasta `v2/` |
| Demonstração | `https://jhonathaeditor-admin.github.io/encomendas/demonstracao/` | pasta `demonstracao/` |

O que é feito em uma versão aparece na outra. Enquanto a versão 2 não for ligada no banco, a página dela só oferece voltar para a versão atual.

A demonstração abre as telas da versão 2 com um servidor de mentira: nada é gravado nem enviado. No PDA, os controles dela permitem usar a câmera e a impressora de verdade, para testar o aparelho antes de ligar qualquer coisa.

## O que tem em cada pasta

- `v2/` é a versão nova. Não tem etapa de montagem: o navegador lê os arquivos como estão. As bibliotecas ficam em `v2/libs/`, com versão fixa.
- `supabase/` tem a migração do banco, como desfazer e a função que envia os avisos. O passo a passo para ligar está em [supabase/LEIA-ME.md](supabase/LEIA-ME.md).
- `demonstracao/` abre os arquivos de `v2/` como eles estão e só troca o servidor, a câmera e a impressora.
- `testes/` tem os testes, o simulador e as medições, sempre com dados fictícios. Como usar está em [testes/LEIA-ME.md](testes/LEIA-ME.md).

## Cuidados ao mexer

- **PDA antigo.** O navegador do PDA é o Chrome 101 no Android 11. Recursos mais novos que isso quebram a tela sem avisar; `testes/unidade/compat.mjs` procura por eles.
- **Banco compartilhado.** A versão atual e a versão 2 gravam nas mesmas tabelas. Mudança no banco só pode acrescentar; nada de renomear, apagar ou criar regra que recuse o que a versão atual grava.
- **Gravação com número de operação.** Toda gravação da versão 2 leva um número criado no aparelho. É ele que permite repetir um pedido sem resposta sem registrar a caixa ou a baixa duas vezes. Quem criar uma gravação nova deve seguir o mesmo caminho (`gravar` em `v2/servidor.js` e a tabela `operacoes`).
- **Credenciais.** Nenhuma senha ou chave secreta entra neste repositório, que é público. A chave que aparece em `v2/config.js` é a pública do projeto. As secretas ficam nos segredos das funções, no painel do Supabase.
- **Dois endereços, uma versão.** Depois de juntar uma mudança na `main`, rode `./publicar.sh <pasta do outro repositório>` e envie. O login, as fotos por enviar e o ícone da tela inicial são de cada endereço: quem troca de endereço entra de novo.
- **Formato do código.** `prettier --print-width 120 --single-quote` para `.js`, `.mjs` e `.ts`.
