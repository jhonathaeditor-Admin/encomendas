// Relatórios: o filtro roda no banco; a tela mostra até 200 linhas e a planilha (CSV) traz todas.
import { h, icone, mensagem, unidade, nomeDe, dataHora, porQuem } from './tela.js';
import { estado } from './estado.js';
import { rpc, explicar } from './servidor.js';

const op = (v, t) => h('option', { value: v }, t),
  bloco = h('select'),
  situacao = h('select', op('todas', 'Todas'), op('pendentes', 'Pendentes'), op('retiradas', 'Retiradas')),
  morador = h('input', { placeholder: 'Nome ou número do apartamento', autocomplete: 'off' }),
  periodo = h(
    'select',
    op('0', 'Tudo'),
    op('7', 'Últimos 7 dias'),
    op('30', 'Últimos 30 dias'),
    op('90', 'Últimos 90 dias'),
  );
const gerar = h('button.acao', { type: 'submit' }, icone('chart-bar'), 'Gerar relatório'),
  resultado = h('div.lista');
let vez = 0;
const pedir = (f, limite) =>
  rpc(
    'v2_relatorio',
    {
      p_situacao: f.situacao,
      p_bloco: f.bloco || null,
      p_morador: f.morador || null,
      p_dias: +f.periodo,
      p_limite: limite,
    },
    { prazo: 20_000 },
  );
async function rodar(ev) {
  ev.preventDefault();
  const n = ++vez,
    f = { situacao: situacao.value, bloco: bloco.value, morador: morador.value.trim(), periodo: periodo.value };
  gerar.disabled = true;
  resultado.replaceChildren(h('p.nada', h('i.giro'), ' Gerando relatório…'));
  try {
    const r = await pedir(f, 200);
    if (n !== vez) return;
    const numero = (x, t) => h('div', h('b', x.toLocaleString('pt-BR')), h('span', t));
    resultado.replaceChildren(
      h(
        'div.cartao',
        h(
          'div.conferencia',
          numero(r.total, 'total'),
          numero(r.total - r.retiradas, 'pendentes'),
          numero(r.retiradas, 'retiradas'),
        ),
        r.total > 0 &&
          h(
            'button.acao.sec',
            { type: 'button', onclick: (e) => baixar(f, r.total, e.currentTarget) },
            icone('download'),
            'Baixar planilha (CSV)',
          ),
      ),
      (r.total > r.linhas.length &&
        h(
          'p.nada',
          `Mostrando ${r.linhas.length} de ${r.total.toLocaleString('pt-BR')} na tela. A planilha traz todas.`,
        )) ||
        '',
      ...r.linhas.map((e) =>
        h(
          'article.item' + (e.status === 'retirada' ? '.cinza' : ''),
          h('b', `${unidade(e)} · ${nomeDe(e)}`),
          h('p.miudo', `Código ${e.codigo}${e.transportadora ? ' · ' + e.transportadora : ''} · ${e.status}`),
          h(
            'p.miudo',
            `Recebida ${dataHora(e.recebida_em)}${e.status === 'retirada' ? ` · Retirada ${dataHora(e.retirada_em)} ${porQuem(e.retirada_por)}` : ''}`,
          ),
        ),
      ),
      r.total ? '' : h('p.nada', 'Nenhuma encomenda com esses filtros.'),
    );
  } catch (e) {
    if (n === vez) resultado.replaceChildren(h('p.nada', explicar(e)));
  } finally {
    gerar.disabled = false;
  }
}
const celula = (c) => {
  const t = String(c ?? '');
  return `"${(/^[=+\-@\t]/.test(t) ? "'" + t : t).replace(/"/g, '""')}"`;
}; // texto lido de etiqueta nunca vira fórmula no Excel
async function baixar(f, total, botao) {
  botao.disabled = true;
  try {
    const { linhas } = await pedir(f, total + 100),
      v = [
        [
          'Apartamento',
          'Bloco',
          'Morador',
          'Codigo',
          'Transportadora',
          'Rastreio',
          'Status',
          'Recebido',
          'Retirado em',
          'Retirado por',
        ],
        ...linhas.map((e) => [
          e.apartamento,
          e.bloco,
          e.nome,
          e.codigo,
          e.transportadora,
          e.rastreio,
          e.status,
          dataHora(e.recebida_em),
          dataHora(e.retirada_em),
          e.retirada_por,
        ]),
      ];
    const url = URL.createObjectURL(
      new Blob(['\ufeff' + v.map((l) => l.map(celula).join(',')).join('\n')], { type: 'text/csv;charset=utf-8' }),
    );
    h('a', { href: url, download: 'relatorio_encomendas.csv' }).click();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  } catch (e) {
    mensagem(explicar(e), 'erro', { chave: 'csv' });
  } finally {
    botao.disabled = false;
  }
}
function pintarBlocos() {
  const atual = bloco.value,
    v = [...new Set(estado.moradores.map((m) => m.bloco).filter(Boolean))].sort((a, b) =>
      a.localeCompare(b, 'pt', { numeric: true }),
    );
  if (bloco.children.length === v.length + 1) return;
  bloco.replaceChildren(op('', 'Todos'), ...v.map((b) => op(b, b)));
  bloco.value = atual;
}
const tela = h(
  'section#tela-relatorios.tela',
  h('h2', 'Relatórios'),
  h(
    'form.cartao',
    { onsubmit: rodar },
    h('div.dupla', h('label', 'Bloco', bloco), h('label', 'Situação', situacao)),
    h('label', 'Morador ou apartamento (opcional)', morador),
    h('label', 'Período', periodo),
    gerar,
  ),
  resultado,
);
export default { tela, titulo: 'Relatórios', abrir: pintarBlocos, fechar() {}, dados: pintarBlocos };
