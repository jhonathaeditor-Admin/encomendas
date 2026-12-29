// Importar planilha: escolher o arquivo → conferir as colunas → ver o que vai mudar → gravar. A conferência usa a mesma regra da gravação, no servidor.
import { h, icone, mensagem, plural, perguntar } from './tela.js';
import { simples } from './achar.js';
import { rpc, explicar } from './servidor.js';

const PISTAS = {
  nome: ['nome', 'morador', 'residente'],
  apartamento: ['apart', 'apto', 'unidade', 'ap', 'numero'],
  bloco: ['bloco', 'torre', 'ala'],
  telefone: ['tel', 'cel', 'whats', 'zap', 'fone', 'contato'],
}; // valem no começo de uma palavra: "ap" não é "whatsapp"
const ler = (arquivo) =>
  new Promise((ok, erro) => {
    const w = new Worker(new URL('planilha-worker.js', import.meta.url));
    w.onmessage = ({ data }) => {
      w.terminate();
      if (data.erro) erro(new Error());
      else ok(data);
    };
    w.onerror = () => {
      w.terminate();
      erro(new Error());
    };
    w.postMessage(arquivo);
  });

export default function importar(aoTerminar) {
  const corpo = h('div.formulario'),
    aviso = h('p.erro', { role: 'alert' }),
    caixa = h('div.cartao', h('strong', icone('file-spreadsheet'), 'Importar planilha'), corpo, aviso);
  let nomeArquivo = '';
  const falhou = (t) => {
    aviso.textContent = t;
  };
  function inicio() {
    const a = h('input', {
      type: 'file',
      accept: '.xlsx,.xls,.csv',
      'aria-label': 'Arquivo da planilha',
      onchange: async () => {
        const f = a.files[0];
        if (!f) return;
        aviso.textContent = '';
        nomeArquivo = f.name;
        try {
          const d = await ler(f);
          if (!d.linhas.length) return falhou('A planilha está vazia.');
          colunas(d);
        } catch {
          falhou('Não consegui ler o arquivo. Use Excel (.xlsx) ou CSV.');
        }
      },
    });
    corpo.replaceChildren(
      h('p.miudo', 'Excel (.xlsx) ou CSV, com uma linha por morador. Nada é gravado antes de você conferir.'),
      a,
      h('button.link', { type: 'button', onclick: () => caixa.remove() }, 'Fechar'),
    );
  }
  function colunas({ colunas: cols, linhas }) {
    const usadas = new Set(),
      escolha = {},
      campo = (chave, rotulo) => {
        const i = cols.findIndex(
          (c, k) => !usadas.has(k) && PISTAS[chave].some((p) => ` ${simples(c)}`.includes(' ' + p)),
        );
        if (i >= 0) usadas.add(i);
        const s = h(
          'select',
          h('option', { value: '' }, 'Não tem'),
          ...cols.map((c, k) => h('option', { value: k, selected: k === i }, c)),
        );
        escolha[chave] = s;
        return h('label', rotulo, s);
      };
    // o palpite do telefone vem antes: "Número de telefone" não é o número do apartamento
    const nome = campo('nome', 'Nome'),
      telefone = campo('telefone', 'Telefone'),
      apartamento = campo('apartamento', 'Apartamento'),
      bloco = campo('bloco', 'Bloco');
    corpo.replaceChildren(
      h(
        'p.miudo',
        `${plural(linhas.length, 'linha lida', 'linhas lidas')} de ${nomeArquivo}. Confira qual coluna é qual:`,
      ),
      h('div.dupla', nome, apartamento),
      h('div.dupla', bloco, telefone),
      h(
        'div.botoes',
        h('button.acao.sec', { type: 'button', onclick: inicio }, 'Outro arquivo'),
        h(
          'button.acao',
          {
            type: 'button',
            onclick: async (e) => {
              const b = e.currentTarget,
                q = Object.fromEntries(Object.entries(escolha).map(([k, s]) => [k, s.value === '' ? null : +s.value]));
              aviso.textContent = '';
              if (q.nome == null || q.apartamento == null)
                return falhou('Escolha ao menos as colunas de Nome e Apartamento.');
              const pega = (l, i) => (i == null ? '' : l[i] || ''),
                v = linhas
                  .map((l) => ({
                    nome: pega(l, q.nome),
                    apartamento: pega(l, q.apartamento),
                    bloco: pega(l, q.bloco),
                    telefone: pega(l, q.telefone),
                  }))
                  .filter((x) => x.nome && x.apartamento);
              b.disabled = true;
              try {
                const r = await rpc('v2_importar_moradores', { p_linhas: v }, { prazo: 30_000 });
                conferir(v, r, q, linhas.length - v.length);
              } catch (x) {
                falhou(explicar(x));
              } finally {
                b.disabled = false;
              }
            },
          },
          'Conferir',
        ),
      ),
    );
  }
  function conferir(v, r, q, ignoradas) {
    const arquivar = h('input', { type: 'checkbox' }),
      conhecidos = r.linhas - r.novos,
      podeArquivar = r.arquivar > 0 && !ignoradas && conhecidos > 0, // com linha faltando, arquivaria quem ainda mora no prédio
      alertas = [
        ignoradas > 0 &&
          `${plural(ignoradas, 'linha ficou de fora', 'linhas ficaram de fora')} por estar sem nome ou sem apartamento.`,
        !conhecidos && 'Nenhum nome da planilha bate com o cadastro. Confira se as colunas estão certas.',
        q.bloco == null && 'A planilha está sem a coluna Bloco: moradores podem ser cadastrados em dobro.',
        r.novos > 20 &&
          r.novos > r.linhas * 0.3 &&
          'Muitos nomes novos de uma vez. Confira se apartamento e bloco estão nas colunas certas.',
      ].filter(Boolean);
    const numero = (n, t) => h('div', h('b', n.toLocaleString('pt-BR')), h('span', t)),
      exemplos = (t, l) => l.length > 0 && h('p.miudo', `${t}: ${l.join(', ')}${l.length === 5 ? '…' : ''}`);
    const partes = [
      h(
        'div.conferencia',
        numero(r.novos, 'novos'),
        numero(r.atualizados, 'atualizados'),
        numero(r.arquivar, 'fora da planilha'),
      ),
      ...alertas.map((t) => h('p.alerta', icone('alert-triangle'), h('span', t))),
      exemplos('Novos', r.exemplos_novos),
      exemplos('Fora da planilha', r.exemplos_arquivar),
      r.telefones_mantidos > 0 &&
        h(
          'p.miudo',
          `${plural(r.telefones_mantidos, 'telefone já cadastrado será mantido', 'telefones já cadastrados serão mantidos')}, porque na planilha ${r.telefones_mantidos === 1 ? 'ele está vazio ou incompleto' : 'eles estão vazios ou incompletos'}.`,
        ),
      podeArquivar && h('label.marcar', arquivar, `Arquivar os ${r.arquivar} que não estão na planilha`),
      r.arquivar > 0 &&
        h(
          'p.miudo',
          podeArquivar
            ? 'Deixe desmarcado se a planilha tem só alguns moradores. Marque só quando for a lista completa do prédio.'
            : 'Para arquivar quem saiu, a planilha precisa ter nome e apartamento em todas as linhas.',
        ),
      h(
        'div.botoes',
        h('button.acao.sec', { type: 'button', onclick: inicio }, 'Cancelar'),
        h(
          'button.acao.verde',
          {
            type: 'button',
            onclick: async (e) => {
              const b = e.currentTarget;
              if (
                arquivar.checked &&
                !(await perguntar(
                  `Arquivar ${plural(r.arquivar, 'morador', 'moradores')}?`,
                  'Eles deixam de aparecer em Receber. As encomendas que já têm continuam na lista. Para trazer alguém de volta, use Cadastrar morador.',
                  'Arquivar e gravar',
                  { perigo: true },
                ))
              )
                return;
              b.disabled = true;
              aviso.textContent = '';
              try {
                const x = await rpc(
                  'v2_importar_moradores',
                  { p_linhas: v, p_arquivar: arquivar.checked, p_aplicar: true, p_arquivo: nomeArquivo },
                  { prazo: 45_000 },
                );
                mensagem(
                  `Planilha gravada: ${x.novos} novos, ${x.atualizados} atualizados, ${x.arquivados} arquivados.`,
                  'aviso',
                );
                aoTerminar();
              } catch (y) {
                falhou(explicar(y));
                b.disabled = false;
              }
            },
          },
          'Gravar',
        ),
      ),
    ];
    corpo.replaceChildren(...partes.filter(Boolean));
  }
  inicio();
  return caixa;
}
