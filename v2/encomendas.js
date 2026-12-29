// Encomendas: consulta e ações avulsas. As pendentes estão sempre na memória; o histórico é buscado no banco só quando pedido.
import {
  h,
  icone,
  mensagem,
  janela,
  unidade,
  nomeDe,
  dataHora,
  dias,
  haQuanto,
  porQuem,
  nota,
  plural,
  toque,
  redesenhar,
  mudouSozinha,
} from './tela.js';
import { estado, falta, gestao, mudou, temFone, ouProcurar } from './estado.js';
import { buscarEncomendas, paraHistorico } from './achar.js';
import { rpc, explicar } from './servidor.js';
import { ir, lembrar } from './rotas.js';
import { avisar } from './avisar.js';
import { verFoto, imprimirCupom, desfazerBaixa, excluirEncomenda } from './acoes.js';
import { imprimeAqui } from './cupom.js';
import { campoBusca } from './busca.js';

const PASSO = 30,
  tudo = () => true;
const NA_MEMORIA = {
  pendentes: tudo,
  falta_avisar: falta.avisar,
  avisado: (e) => !falta.avisar(e),
  falta_imprimir: falta.imprimir,
  atrasadas: falta.retirarHa7,
};
const NOMES = {
  pendentes: 'Pendentes',
  falta_avisar: 'Falta avisar',
  avisado: 'Avisadas',
  falta_imprimir: 'Falta imprimir',
  atrasadas: 'Há mais de 7 dias',
  retiradas: 'Retiradas',
  todas: 'Todas',
  recebidas_hoje: 'Recebidas hoje',
  retiradas_hoje: 'Retiradas hoje',
  recebidas_mes: 'Recebidas no mês',
  sem_comprovante: 'Baixas sem foto (30 dias)',
};
const FIXOS = ['pendentes', 'retiradas', 'todas', 'falta_avisar', 'avisado', 'falta_imprimir', 'atrasadas']; // os três primeiros cabem no PDA sem rolar; os que faltam aqui chegam pelos números do Início
let filtro = 'pendentes',
  quantas = PASSO,
  linhas = [],
  mais = false,
  buscando = false,
  erro = '',
  vez = 0,
  desenhado = '';
const doBanco = () => !NA_MEMORIA[filtro],
  texto = () => busca.campo.value.trim();

// ---------- dados ----------
async function buscar(continuar = false, refazer = false) {
  if (!refazer) erro = '';
  if (!doBanco()) return desenhar();
  const n = ++vez,
    u = continuar && linhas.at(-1),
    por = ['retiradas', 'retiradas_hoje', 'sem_comprovante'].includes(filtro) ? 'retirada_em' : 'recebida_em';
  buscando = !refazer; // refazer = as mesmas linhas de novo, sem mexer na tela enquanto não chegam
  if (!refazer) {
    if (!continuar) linhas = [];
    desenhar();
  }
  try {
    const r = await rpc('v2_historico', {
      p_filtro: filtro,
      p_busca: paraHistorico(texto(), estado.moradores) || null,
      p_antes: u ? u[por] : null,
      p_antes_id: u ? u.id : null,
      p_limite: refazer ? Math.max(PASSO, linhas.length) : PASSO,
    });
    if (n !== vez) return;
    linhas = continuar ? [...linhas, ...r.linhas] : r.linhas;
    mais = r.mais;
  } catch (e) {
    // resposta de uma busca antiga nunca passa por cima da nova
    if (n !== vez || refazer) return;
    erro = explicar(e);
  }
  buscando = false;
  desenhar();
}
let espera;
function digitou() {
  quantas = PASSO;
  clearTimeout(espera);
  if (doBanco()) espera = setTimeout(buscar, 350);
  else desenhar();
}
function filtrar(f) {
  filtro = f;
  quantas = PASSO;
  lembrar({ filtro });
  pintarFiltros();
  buscar();
}
const trocarLinha = (id, nova) => {
  linhas = nova ? linhas.map((x) => (x.id === id ? nova : x)) : linhas.filter((x) => x.id !== id);
  desenhado = '';
  desenhar();
};

// ---------- ações de uma encomenda ----------
async function imprimir(e) {
  if (!imprimeAqui) return mensagem('O cupom sai pelo PDA. Aqui ele não é impresso.', 'aviso', { chave: 'imprimir' });
  try {
    await imprimirCupom(e);
    trocarLinha(e.id, { ...e, impresso: true });
    mensagem('Cupom enviado para a impressora.');
  } catch {
    mensagem('Não consegui abrir a impressora. Tente de novo.', 'erro', { chave: 'imprimir' });
  }
}
function textoAviso(e) {
  const apto = (e.apartamento || '') + (e.bloco ? ' Bl ' + e.bloco : '');
  return `Olá ${e.nome || ''}! 📦\n\nChegou uma encomenda para o apartamento *${apto}* na portaria do Spazio Montero.\n\nCódigo de retirada: *${e.codigo}*\n${e.transportadora ? `Transportadora: ${e.transportadora}\n` : ''}\nRetire na portaria apresentando o código. Obrigado!\n— Portaria Spazio Montero`;
}
async function avisarUma(e) {
  if (!temFone(e))
    return mensagem(
      `${nomeDe(e)} está sem telefone completo no cadastro. ${gestao() ? 'Corrija em Moradores.' : 'Peça à Gestão para corrigir.'}`,
      'aviso',
      { chave: 'avisar' },
    );
  const contato = rpc('v2_contato', { p_encomenda_id: e.id }); // pedido já: o navegador só abre o WhatsApp logo depois do toque
  contato.catch(() => {});
  const como = await janela(`Avisar ${unidade(e)}`, (fechar) => [
    h('p', `${nomeDe(e)} · código ${e.codigo}`),
    h('button.acao', { type: 'button', onclick: () => fechar('sistema') }, icone('send'), 'Enviar pelo sistema'),
    h(
      'button.acao.sec',
      { type: 'button', onclick: () => fechar('aparelho') },
      icone('brand-whatsapp'),
      'Abrir no WhatsApp deste aparelho',
    ),
  ]);
  if (como === 'sistema' && (await avisar('chegada', e.id))) mensagem('Aviso na fila de envio.');
  if (como !== 'aparelho') return;
  try {
    const { numero } = await contato;
    if (!numero) return mensagem('Este morador está sem telefone completo no cadastro.', 'aviso', { chave: 'avisar' });
    const url = `https://wa.me/${numero}?text=${encodeURIComponent(textoAviso(e))}`;
    if (!window.open(url, '_blank', 'noopener')) {
      /* com noopener o navegador sempre devolve nulo */
    }
    const enviou = await janela('A mensagem foi enviada?', (fechar) => [
      h('p', `Só marque se você apertou enviar no WhatsApp de ${nomeDe(e)}.`),
      h(
        'div.botoes',
        h('button.acao.sec', { type: 'button', onclick: () => fechar(false) }, 'Não enviei'),
        h('button.acao', { type: 'button', onclick: () => fechar(true) }, 'Enviei'),
      ),
    ]);
    if (enviou) {
      const r = await rpc('v2_marcar_avisada', { p_encomenda_id: e.id });
      if (r.encomenda) {
        mudou(r.encomenda);
        trocarLinha(e.id, r.encomenda);
      }
      mensagem('Marcada como avisada.');
    }
  } catch (x) {
    mensagem(explicar(x), 'erro', { chave: 'avisar' });
  }
}
const PASSOS = {
  recebimento: 'Recebida',
  baixa: 'Baixa',
  baixa_desfeita: 'Baixa desfeita',
  baixa_trocada: 'Baixa alterada',
  exclusao: 'Excluída',
  aviso_enviado: 'Aviso enviado',
  aviso_na_fila: 'Aviso na fila',
  aviso_enviando: 'Aviso sendo enviado',
  aviso_falhou: 'Aviso não enviado',
  aviso_incerto: 'Aviso sem confirmação',
  aviso_cancelado: 'Aviso cancelado',
};
function verHistorico(e) {
  const area = h('div.historico', h('p.miudo', h('i.giro'), 'Buscando…'));
  const carregar = async () => {
    try {
      const v = await rpc('v2_rastro', { p_encomenda_id: e.id });
      area.replaceChildren(
        ...(v.length
          ? v.map((x) => {
              const d = x.detalhe || {};
              return h(
                'div.passo',
                h('b', PASSOS[x.tipo] || x.tipo),
                h('span', [dataHora(x.em), x.quem].filter(Boolean).join(' · ')),
                d.motivo && h('span', d.motivo),
                d.retirada_em && h('span', `Tinha saído em ${dataHora(d.retirada_em)} ${porQuem(d.retirada_por)}`),
                d.comprovante &&
                  h(
                    'button.link',
                    { type: 'button', onclick: () => verFoto('Comprovante da baixa desfeita', d.comprovante) },
                    icone('photo'),
                    'Ver comprovante',
                  ),
              );
            })
          : [h('p.nada', 'Sem registros.')]),
      );
    } catch (x) {
      area.replaceChildren(
        h('p', explicar(x)),
        h('button.link', { type: 'button', onclick: carregar }, 'Tentar de novo'),
      );
    }
  };
  carregar();
  janela(`Histórico · ${unidade(e)} · ${e.codigo}`, () => [area]);
}

// ---------- tela ----------
const botao = (classe, ic, t, onclick) => h('button.acao.curto' + classe, { type: 'button', onclick }, icone(ic), t),
  elo = (ic, t, onclick) => h('button.link', { type: 'button', onclick }, icone(ic), t);
const AVISO = {
  na_fila: ['azul', 'clock', 'Aviso na fila'],
  enviando: ['azul', 'clock', 'Enviando aviso'],
  falhou: ['vermelho', 'alert-triangle', 'Aviso não enviado'],
  incerto: ['amarelo', 'alert-triangle', 'Aviso sem confirmação'],
};
function cartao(e) {
  const saiu = e.status === 'retirada',
    n = dias(e.recebida_em),
    nova = falta.avisar(e),
    [cor, ic, t] =
      AVISO[e.aviso] ||
      (saiu
        ? ['cinza', 'circle-check', 'Retirada']
        : nova
          ? ['vermelho', 'bell', 'Falta avisar']
          : ['verde', 'bell-ringing', 'Avisada']);
  return h(
    `article.item.${cor}`,
    h(
      'div.item-topo',
      h(
        'div',
        h('span.selo.' + cor, icone(ic), t),
        h('div.apto', e.apartamento || '?', e.bloco && h('small', 'Bl ' + e.bloco)),
        h('b', nomeDe(e)),
      ),
      h('span.codigo', e.codigo),
    ),
    h(
      'p.miudo',
      nota('truck-delivery', [e.transportadora, dataHora(e.recebida_em)].filter(Boolean).join(' · ')),
      e.obs && nota('info-circle', e.obs),
    ),
    h(
      'p.miudo',
      !e.impresso && nota('printer', 'Falta imprimir', '.falta'),
      !saiu &&
        nota(
          'clock',
          n === 0 ? `Chegou ${haQuanto(e.recebida_em)}` : `${plural(n, 'dia', 'dias')} na portaria`,
          n >= 7 ? '.falta' : n >= 3 ? '.parada' : '',
        ),
      saiu && nota('user-check', `Retirada em ${dataHora(e.retirada_em)} ${porQuem(e.retirada_por)}`),
      saiu && !e.comprovante && nota('camera-off', 'Sem foto do cupom', '.falta'),
    ),
    h(
      'div.elos',
      e.foto && elo('photo', 'Etiqueta', () => verFoto(`Etiqueta · ${unidade(e)} · ${e.codigo}`, e.foto)),
      e.comprovante &&
        elo('photo', 'Comprovante', () => verFoto(`Comprovante · ${unidade(e)} · ${e.codigo}`, e.comprovante)),
      elo('history', 'Histórico', () => verHistorico(e)),
      e.impresso && elo('printer', 'Reimprimir', () => imprimir(e)),
      gestao() &&
        h(
          'button.link.perigo',
          {
            type: 'button',
            onclick: async () => {
              if (await excluirEncomenda(e)) trocarLinha(e.id, null);
            },
          },
          icone('trash'),
          'Excluir',
        ),
    ),
    h(
      'div.comandos',
      !saiu &&
        botao('.verde', 'qrcode', 'Dar baixa', () => ir('baixa', { id: e.id, codigo: e.codigo }, { empilhar: true })),
      !saiu &&
        !['na_fila', 'enviando'].includes(e.aviso) &&
        botao('.sec', 'brand-whatsapp', nova ? 'Avisar' : 'Reavisar', () => avisarUma(e)),
      !e.impresso && botao(saiu ? '.sec' : '', 'printer', 'Imprimir', () => imprimir(e)),
      saiu &&
        botao('.sec', 'arrow-back-up', 'Desfazer baixa', async () => {
          const v = await desfazerBaixa(e);
          if (v) trocarLinha(e.id, filtro === 'todas' || filtro.startsWith('recebidas') ? v : null);
        }),
    ),
  );
}
const busca = campoBusca({ rotulo: 'Apto, nome ou código', aoDigitar: digitou }),
  filtros = h('div.chips.rolar', { role: 'group', 'aria-label': 'Filtros' }),
  conta = h('p.total', { role: 'status' }),
  lista = h('div.lista'),
  pe = h('div.pe');
function pintarFiltros() {
  const f = FIXOS.includes(filtro) ? FIXOS : [filtro, ...FIXOS];
  filtros.replaceChildren(
    ...f.map((x) =>
      h('button.chip', { type: 'button', 'aria-pressed': String(x === filtro), onclick: () => filtrar(x) }, NOMES[x]),
    ),
  );
  filtros.querySelector('[aria-pressed=true]')?.scrollIntoView?.({ block: 'nearest', inline: 'center' });
}
/** Nas listas do banco, o que ainda está pendente aparece com a situação de agora (aviso, impressão), que já está na memória. */
const naMemoria = (e) => estado.pendentes.find((x) => x.id === e.id),
  deAgora = (e) => (e.status !== 'retirada' && naMemoria(e)) || e;
function desenhar({ sozinha = false } = {}) {
  const banco = doBanco(),
    todas = banco
      ? linhas.map(deAgora)
      : ouProcurar(buscarEncomendas(texto(), estado.pendentes), texto()).filter(NA_MEMORIA[filtro]),
    v = banco ? todas : todas.slice(0, quantas),
    temMais = banco ? mais : todas.length > quantas,
    carregando = banco ? buscando : !estado.pronto;
  redesenhar(
    conta,
    ...(carregando && !v.length
      ? [h('i.giro'), estado.falha && !banco ? 'Sem conexão. Tentando de novo…' : 'Buscando…']
      : [
          `${banco && mais ? `Mostrando ${v.length}` : plural(todas.length, 'encomenda', 'encomendas')} · ${NOMES[filtro].toLowerCase()}${texto() ? ` · "${texto()}"` : ''}`,
        ]),
  );
  const assinatura = JSON.stringify([filtro, gestao(), v.map((e) => [dias(e.recebida_em), e])]);
  if (assinatura !== desenhado) {
    if (sozinha && desenhado) mudouSozinha();
    desenhado = assinatura;
    lista.replaceChildren(...v.map(cartao));
  } // nada mudou: não mexe na tela que o porteiro está lendo
  redesenhar(
    pe,
    ...(erro
      ? [
          h('p.nada', erro),
          h('button.acao.sec', { type: 'button', onclick: () => buscar(linhas.length > 0) }, 'Tentar de novo'),
        ]
      : temMais
        ? [
            h(
              'button.acao.sec',
              {
                type: 'button',
                disabled: buscando,
                onclick: () => {
                  if (doBanco())
                    buscar(true); // o botão pode ter ficado do filtro anterior: decide no toque
                  else {
                    quantas += PASSO;
                    desenhar();
                  }
                },
              },
              buscando ? 'Buscando…' : 'Mostrar mais',
            ),
          ]
        : !v.length && !carregando
          ? [
              h('p.nada', 'Nenhuma encomenda aqui.'),
              !banco &&
                texto() &&
                h(
                  'button.acao.sec',
                  { type: 'button', onclick: () => filtrar('todas') },
                  'Procurar também nas retiradas',
                ),
            ].filter(Boolean)
          : []),
  );
}
const tela = h('section#tela-encomendas.tela', h('h2.so-leitor', 'Encomendas'), busca.raiz, filtros, conta, lista, pe);

export default {
  tela,
  titulo: 'Encomendas',
  abrir(d) {
    if (NOMES[d?.filtro] && (d.limpa || d.filtro !== filtro)) {
      filtro = d.filtro;
      quantas = PASSO;
      busca.limpar();
      lembrar({ filtro });
    }
    pintarFiltros();
    buscar();
    if (!toque) busca.focar();
  },
  fechar() {
    vez++;
    buscando = false;
  },
  dados() {
    // saiu, voltou ou foi excluída por outro aparelho: a lista do banco é buscada de novo, sem piscar
    if (doBanco() && !buscando && linhas.some((e) => (e.status !== 'retirada') !== !!naMemoria(e))) buscar(false, true);
    else desenhar({ sozinha: true });
  },
};
