// Receber encomenda: fotografar → conferir o morador → confirmar. O cupom sai sozinho e a câmera já fica pronta para a próxima caixa.
import {
  h,
  icone,
  mostrar,
  mensagem,
  tirarMensagem,
  sinal,
  unidade,
  nomeDe,
  haQuanto,
  toque,
  plural,
  telaPintada,
  redesenhar,
  haSegundos,
  mudouSozinha,
} from './tela.js';
import {
  estado,
  mudou,
  moradorDe,
  pendentesDa,
  comRastreio,
  ouProcurar,
  atualizar as buscarNovidades,
} from './estado.js';
import { identificar, buscarMoradores, simples } from './achar.js';
import { ir } from './rotas.js';
import { gravar, funcao, rpc, semResposta, explicar, Falha, usuario } from './servidor.js';
import { Visor, jpegs, GUARDAR, PARA_IA } from './camera.js';
import { imprimeAqui, aindaPodeAbrir, aquecerCupom } from './cupom.js';
import { imprimirCupom, verFoto } from './acoes.js';
import {
  guardarFoto,
  guardarOperacao,
  guardarNoAparelho,
  encerrarOperacao,
  operacoesGuardadas,
  fotoGuardada,
} from './fotos.js';
import { campoBusca } from './busca.js';

const TRANSPORTADORAS = [
  'Correios',
  'Mercado Livre',
  'Shopee',
  'Amazon',
  'Shein',
  'AliExpress',
  'TikTok Shop',
  'Jadlog',
  'Loggi',
  'Total Express',
];
const colado = (t) => simples(t).replace(/ /g, ''),
  padronizar = (t) => TRANSPORTADORAS.find((x) => colado(x) === colado(t)) || t.trim();
const PREFERE = 'central-v2-camera';

// ---------- a caixa em andamento ----------
// situacao: aberta → salvando → (gravada: vira a última) | sem-resposta (pode ter gravado) | erro
const nova = () => ({
  op: crypto.randomUUID(),
  foto: null,
  mini: null,
  paraIa: null,
  lendo: false,
  lido: null,
  achado: null,
  falhaLeitura: '',
  morador: null,
  por: '',
  recusou: false,
  transportadora: '',
  rastreio: '',
  peso: '',
  obs: '',
  mexeu: {},
  outraCaixa: false,
  terminando: false,
  repetida: null,
  situacao: 'aberta',
  erro: '',
  lenta: false,
});
let caixa = nova(),
  ultima = null,
  aberta = false,
  editando = false,
  semConfirmar = [];
const vazia = (c) => !c.foto && !c.lendo && !c.morador && !c.pedido; // com pedido feito, já é uma caixa em andamento
/** O pedido já saiu (ou pode ter sido gravado): trocar o morador agora mudaria só a tela, não a gravação. */
const presa = (c) => c.situacao === 'salvando' || c.situacao === 'sem-resposta' || c.terminando;
/** Caixa começada sem foto (morador escolhido à mão): ainda dá para fotografar a etiqueta. */
const faltaFoto = (c) => !vazia(c) && !c.foto && !c.lendo && !presa(c);
function recomecar() {
  if (caixa.mini) URL.revokeObjectURL(caixa.mini);
  caixa = nova();
  editando = false;
  busca.limpar();
  pintar();
  if (aberta && usaCamera()) visor.ligar();
}

// ---------- câmera ----------
const visor = new Visor(() => pintarVisor()),
  usaCamera = () =>
    Visor.existe() &&
    localStorage.getItem(PREFERE) !== 'aparelho' &&
    (toque || localStorage.getItem(PREFERE) === 'pagina');
const arquivo = h('input', {
  type: 'file',
  accept: 'image/*',
  capture: toque ? 'environment' : null,
  hidden: true,
  onchange: () => {
    const f = arquivo.files[0];
    arquivo.value = '';
    if (f) fotografar({ arquivo: f });
  },
});
const preferir = (o) => {
  localStorage.setItem(PREFERE, o);
  if (o === 'pagina') visor.ligar();
  else visor.desligar();
  pintarVisor();
};
const disparo = h(
  'button.disparo',
  {
    type: 'button',
    onclick: () => {
      if (!visor.pronta) return;
      visor.mexeu();
      fotografar({ img: visor.quadro({ soVisivel: true }) });
    },
  },
  icone('camera'),
  'Fotografar etiqueta',
);
const lanterna = h(
  'button.lanterna',
  {
    type: 'button',
    'aria-label': 'Lanterna',
    'aria-pressed': 'false',
    onclick: async () => {
      await visor.lanterna(!visor.luz);
      pintarVisor();
    },
  },
  icone('bulb'),
);
const recado = h('div.visor-recado'),
  quadro = h('div.visor', visor.video, recado, lanterna, disparo),
  trocaCamera = h('button.link.centro', { type: 'button' }),
  semCamera = h('div.cartao.pontilhado');
function pintarVisor() {
  const c = usaCamera(),
    s = visor.situacao;
  const semFoto = faltaFoto(caixa) && !editando;
  mostrar(quadro, c && (vazia(caixa) || semFoto));
  quadro.classList.toggle('baixo', semFoto);
  mostrar(semCamera, !c && (vazia(caixa) || semFoto));
  mostrar(trocaCamera, vazia(caixa) && Visor.existe());
  mostrar(disparo, s === 'ligada');
  mostrar(lanterna, s === 'ligada' && visor.temLanterna());
  lanterna.setAttribute('aria-pressed', String(visor.luz));
  recado.replaceChildren(
    ...(s === 'ligada'
      ? []
      : s === 'pausada'
        ? [h('button.acao', { type: 'button', onclick: () => visor.ligar() }, icone('camera'), 'Ligar a câmera')]
        : s === 'negada'
          ? [
              h(
                'p',
                'A câmera está bloqueada para este site. Libere em Permissões, no cadeado ao lado do endereço, ou use a câmera do aparelho.',
              ),
              h(
                'button.acao',
                { type: 'button', onclick: () => arquivo.click() },
                icone('camera'),
                'Usar a câmera do aparelho',
              ),
            ]
          : s === 'indisponivel'
            ? [
                h('p', 'Não consegui abrir a câmera aqui.'),
                h(
                  'button.acao',
                  { type: 'button', onclick: () => arquivo.click() },
                  icone('camera'),
                  'Usar a câmera do aparelho',
                ),
                h('button.link', { type: 'button', onclick: () => visor.ligar() }, 'Tentar de novo'),
              ]
            : [h('p', 'Abrindo a câmera…')]),
  );
  semCamera.replaceChildren(
    h('strong', icone('camera-plus'), 'Ler etiqueta por foto'),
    h('p.miudo', 'A leitura preenche os dados. Confira o apartamento e o bloco antes de confirmar.'),
    h(
      'button.acao',
      { type: 'button', onclick: () => arquivo.click() },
      icone('camera'),
      toque ? 'Fotografar etiqueta' : 'Escolher foto da etiqueta',
    ),
  );
  trocaCamera.textContent = c ? 'A foto não ficou boa? Usar a câmera do aparelho' : 'Usar a câmera dentro da página';
  trocaCamera.onclick = () => preferir(c ? 'aparelho' : 'pagina');
}

// ---------- foto e leitura da etiqueta ----------
async function fotografar(fonte) {
  const antes = faltaFoto(caixa) && caixa.por === 'porteiro' && !caixa.pedido ? caixa : null; // escolheu o morador primeiro: a escolha fica
  recomecar();
  const c = caixa;
  if (antes)
    for (const k of ['morador', 'por', 'transportadora', 'rastreio', 'peso', 'obs', 'mexeu', 'outraTransp'])
      c[k] = antes[k];
  c.lendo = true;
  tirarMensagem('foto');
  sinal.leu();
  pintar();
  try {
    c.fotografando = jpegs(fonte, [PARA_IA, GUARDAR], (i, v) => {
      if (i || c !== caixa) return;
      c.paraIa = v;
      ler(c); // a leitura já sai: não espera a cópia que vai ser guardada
    }).then(([, guardar]) => {
      c.foto = guardar;
      if (c === caixa) c.mini = URL.createObjectURL(guardar);
    });
    await c.fotografando;
    if (c === caixa) pintar();
  } catch {
    if (c !== caixa) return;
    recomecar();
    mensagem('Não consegui usar esta foto. Tire outra.', 'erro', { chave: 'foto' });
  }
}
async function ler(c) {
  c.lendo = true;
  c.falhaLeitura = '';
  pintar();
  try {
    const r = await funcao('ler-etiqueta', { imagemBase64: c.paraIa, mime: 'image/jpeg' }, 20_000);
    await c.fotografando;
    if (c !== caixa) return;
    if (!r?.ok) throw new Falha('recusado', 'leitura');
    usarLeitura(c, r.dados || {});
  } catch (e) {
    if (c !== caixa) return;
    c.falhaLeitura = semResposta(e)
      ? 'A leitura não respondeu. Busque o morador abaixo.'
      : 'Não consegui ler a etiqueta. Busque o morador abaixo.';
  } finally {
    if (c === caixa) {
      c.lendo = false;
      mudouSozinha();
      pintar();
      if (!toque && c.morador && !/^(INPUT|SELECT)$/.test(document.activeElement?.tagName)) confirma.focus(); // quem está digitando não perde o lugar
    }
  }
}
function usarLeitura(c, d) {
  const t = (v) => String(v ?? '').trim();
  c.lido = { nome: t(d.nome), apartamento: t(d.apartamento), bloco: t(d.bloco) };
  if (!c.mexeu.transportadora && t(d.transportadora)) c.transportadora = padronizar(t(d.transportadora));
  if (!c.mexeu.rastreio && t(d.rastreio)) c.rastreio = t(d.rastreio);
  procurarMorador(c);
  if (!c.achado.certo) buscarNovidades().catch(() => {}); // pode ser alguém que a Gestão acabou de cadastrar
}
function procurarMorador(c) {
  c.achado = identificar(c.lido, estado.moradores);
  if (!c.morador && !c.recusou && c.achado.certo && !busca.campo.value) {
    // quem já está procurando à mão não perde a lista; se a etiqueta disser outra pessoa, a tela avisa depois
    c.morador = c.achado.certo;
    c.por = 'etiqueta';
  }
}
function escolher(m) {
  if (presa(caixa)) return;
  caixa.morador = m;
  caixa.por = 'porteiro';
  caixa.erro = '';
  if (caixa.situacao === 'erro') caixa.situacao = 'aberta';
  busca.limpar();
  pintar();
  if (!toque) confirma.focus();
  else scrollTo({ top: 0 });
}

/** Confirmou antes de a leitura voltar: espera um pouco por transportadora e rastreio, que saem no cupom.
 *  Se a etiqueta disser outra coisa (outro morador, rastreio já registrado), para e mostra. */
async function terminarLeitura(c) {
  c.terminando = true;
  pintar();
  for (let i = 0; i < 35 && c.lendo; i++) await new Promise((ok) => setTimeout(ok, 100));
  c.terminando = false;
  pintar();
  if (c !== caixa || !c.morador) return false;
  if (!outroDaEtiqueta(c) && !jaRegistrada(c)) return true;
  sinal.errado();
  return false;
}
/** Quem a etiqueta diz que é, quando o porteiro escolheu outra pessoa. */
const outroDaEtiqueta = (c) =>
  c.morador && c.por === 'porteiro' && c.achado?.certo && c.achado.certo.id !== c.morador.id ? c.achado.certo : null;

// ---------- gravar ----------
async function confirmar() {
  const c = caixa;
  if (c.situacao === 'salvando' || c.terminando) return;
  if (!c.morador) {
    mensagem('Escolha o morador.', 'aviso', { chave: 'morador' });
    busca.focar();
    return;
  }
  if (c.lendo && !(await terminarLeitura(c))) return;
  c.situacao = 'salvando';
  c.conta = usuario();
  c.confirmadaEm ??= Date.now();
  c.lenta = false;
  c.erro = '';
  c.repetida = null;
  tirarMensagem('morador');
  pintar();
  const peso = parseFloat(String(c.peso).replace(',', '.'));
  c.pedido = {
    p_id: c.op,
    p_morador_id: c.morador.id,
    p_transportadora: c.transportadora || null,
    p_rastreio: c.rastreio || null,
    p_peso: Number.isFinite(peso) ? peso : null,
    p_obs: c.obs || null,
    p_outra_caixa: c.outraCaixa,
  };
  guardarNoAparelho(c, async () => {
    await guardarOperacao({ id: c.pedido.p_id, tipo: 'recebimento', pedido: c.pedido, criada: Date.now() });
    await c.fotografando?.catch(() => {});
    if (c.foto) await guardarFoto({ operacao: c.pedido.p_id, tipo: 'recebimento', blob: c.foto });
  });
  try {
    const r = await gravar('v2_registrar', { ...c.pedido, p_ha: haSegundos(c.confirmadaEm) }, () => {
      c.lenta = true;
      pintar();
    });
    concluir(c, r);
  } catch (e) {
    c.situacao = semResposta(e) || e.tipo === 'sessao' ? 'sem-resposta' : 'erro';
    c.erro = explicar(e);
    sinal.errado();
    if (c.situacao === 'erro') encerrarOperacao(c, false);
    pintar();
    insistir();
    if (!aberta)
      mensagem(`A caixa de ${unidade(c.morador)} ainda não foi confirmada pelo servidor.`, 'erro', {
        chave: 'caixa',
        rotulo: 'Abrir Receber',
        acao: () => ir('receber'),
      });
  }
}
/** Sem resposta: espera o servidor voltar a responder, sem travar a tela, e aí repete o pedido (com o mesmo número de operação). */
let relogio,
  vezes = 0;
function insistir() {
  clearTimeout(relogio);
  const c = caixa;
  if (c.situacao !== 'sem-resposta') {
    vezes = 0;
    return;
  }
  if (c.conta !== usuario()) return; // entrou outra conta: só repete se a pessoa mandar
  const espera = Math.min(30_000, 3000 * 2 ** Math.min(4, vezes++));
  relogio = setTimeout(async () => {
    if (c !== caixa || c.situacao !== 'sem-resposta') return;
    try {
      await rpc('v2_consultar_operacao', { p_id: c.op }, { tentativas: 1 });
      if (c === caixa && c.situacao === 'sem-resposta') confirmar();
    } catch {
      insistir();
    }
  }, espera);
}
/** Devolve true se a caixa ficou gravada; false se ainda falta uma decisão do porteiro. */
function concluir(c, r) {
  tirarMensagem('caixa');
  clearTimeout(relogio);
  vezes = 0;
  mudouSozinha();
  if (r.situacao === 'gravada' || r.situacao === 'ja_gravada') {
    encerrarOperacao(c, true);
    mudou(r.encomenda);
    sinal.certo();
    ultima = { e: r.encomenda, impressao: r.encomenda.impresso ? 'enviada' : '' };
    semConfirmar = semConfirmar.filter((x) => x.op !== c.op);
    if (c === caixa) recomecar();
    else pintar();
    if (!r.encomenda.impresso) imprimirUltima(true); // já pode ter sido impressa por Encomendas enquanto a resposta não vinha
    if (!toque && aberta) busca.focar();
    return true;
  }
  encerrarOperacao(c, false);
  c.situacao = 'aberta';
  if (r.situacao === 'rastreio_repetido') {
    c.repetida = r.encomenda;
    sinal.errado();
  } else if (r.situacao === 'morador_indisponivel') {
    c.morador = null;
    c.erro = 'Este morador não está mais ativo no cadastro. Escolha outro.';
    buscarNovidades({ tudo: true }).catch(() => {});
  } else {
    c.op = crypto.randomUUID();
    c.erro = 'O registro desta caixa foi excluído pela Gestão. Confirme de novo só se ela for mesmo entrar.';
  }
  pintar();
  return false;
}
function deixarParaDepois() {
  semConfirmar.push(caixa);
  caixa = nova();
  recomecar();
}

// ---------- cupom ----------
async function imprimirUltima(automatica) {
  const u = ultima;
  if (!imprimeAqui) {
    u.impressao = 'no-pda';
    return pintarUltima();
  }
  if (automatica) await telaPintada(); // primeiro aparece "Registrada"; o cupom vem logo em seguida
  if (automatica && !aindaPodeAbrir()) {
    u.impressao = 'falta';
    return pintarUltima();
  }
  try {
    await imprimirCupom(u.e);
    u.impressao = 'enviada';
  } catch {
    u.impressao = 'falhou';
  }
  pintarUltima();
}

// ---------- o que ficou sem confirmação (internet caiu, página fechada no meio) ----------
async function recuperar() {
  for (const o of await operacoesGuardadas()) {
    if (o.tipo !== 'recebimento' || o.id === caixa.op || semConfirmar.some((x) => x.op === o.id)) continue;
    try {
      const r = await rpc('v2_consultar_operacao', { p_id: o.id });
      if (r.situacao === 'gravada') {
        tinhaGravado({ op: o.id }, r.encomenda);
        continue;
      }
    } catch {
      /* sem rede: fica na lista para o porteiro resolver */
    }
    const p = o.pedido,
      foto = await fotoGuardada(o.id);
    semConfirmar.push({
      ...nova(),
      op: o.id,
      pedido: p,
      morador: moradorDe(p.p_morador_id) || { id: p.p_morador_id },
      transportadora: p.p_transportadora || '',
      rastreio: p.p_rastreio || '',
      peso: String(p.p_peso ?? '').replace('.', ','),
      obs: p.p_obs || '',
      foto,
      mini: foto && URL.createObjectURL(foto),
      confirmadaEm: o.criada,
      situacao: 'sem-resposta',
    });
    pintar();
  }
}
/** O servidor respondeu que a caixa duvidosa tinha entrado: mostra o código, manda a foto e oferece o cupom. */
function tinhaGravado(c, e) {
  encerrarOperacao(c, true);
  semConfirmar = semConfirmar.filter((x) => x.op !== c.op);
  if (e) {
    ultima = { e, impressao: e.impresso ? 'enviada' : 'falta' };
    mudou(e);
    mensagem(`A caixa de ${unidade(e)} tinha sido gravada: código ${e.codigo}.`, 'aviso');
  }
  pintar();
}
async function resolver(c, botao) {
  botao.disabled = true;
  c.erro = ''; // o da tentativa anterior
  c.repetida = null;
  try {
    if (!concluir(c, await gravar('v2_registrar', { ...c.pedido, p_ha: haSegundos(c.confirmadaEm) }))) assumir(c);
  } catch (e) {
    botao.disabled = false;
    mensagem(explicar(e), 'erro', { chave: 'resolver' });
  }
}
/** A caixa guardada precisa de uma decisão: vem para a tela, a não ser que já haja outra em andamento. */
function assumir(c) {
  if (vazia(caixa)) {
    semConfirmar = semConfirmar.filter((x) => x !== c);
    caixa = c;
  }
  pintar();
}
async function largar(c, botao) {
  if (c.situacao === 'sem-resposta') {
    botao.disabled = true; // antes de jogar fora, pergunta se ela chegou a ser gravada
    try {
      const r = await rpc('v2_consultar_operacao', { p_id: c.op });
      if (r.situacao === 'gravada') return tinhaGravado(c, r.encomenda);
    } catch (e) {
      botao.disabled = false;
      return mensagem(`${explicar(e)} Só dá para descartar depois de conferir se ela foi gravada.`, 'erro', {
        chave: 'resolver',
      });
    }
  }
  semConfirmar = semConfirmar.filter((x) => x !== c);
  encerrarOperacao(c, false);
  pintar();
}
addEventListener('online', () => {
  if (caixa.situacao === 'sem-resposta' && caixa.conta === usuario()) confirmar();
});

// ---------- tela ----------
const faixa = h('div.faixa', { role: 'status', hidden: true }),
  restos = h('div'),
  leitura = h('div.leitura', { hidden: true }),
  escolhido = h('div'),
  sugestoes = h('div.sugestoes'),
  alerta = h('div'),
  detalhes = h('div.detalhes'),
  info = h('p.info', { hidden: true });
let procurava = false;
const busca = campoBusca({
  rotulo: 'Apto, bloco ou nome',
  achar: (t) => ouProcurar(buscarMoradores(t, estado.moradores), t),
  escolher,
  aoDigitar: () => {
    const p = !!busca.campo.value;
    if (p === procurava) return;
    if (!p && caixa.lido && !caixa.lendo && !caixa.morador) procurarMorador(caixa); // desistiu de procurar: volta o que a etiqueta diz
    pintar();
  },
  item: (m) => linhaMorador(m),
  vazio: () =>
    !estado.pronto
      ? 'Carregando os moradores…'
      : estado.papel === 'gestao'
        ? 'Nenhum morador. Cadastre em Moradores.'
        : 'Nenhum morador. Peça à Gestão para cadastrar.',
});
const confirma = h('button.acao.grande', { type: 'button', onclick: confirmar }),
  aviso2 = h('div.barra-aviso', { role: 'alert' }),
  barra = h('div.barra', { hidden: true }, aviso2, confirma);
const linhaMorador = (m) => [h('b', unidade(m)), h('span', m.nome)];

function pintarUltima() {
  const { e, impressao: i } = ultima || {},
    pendente = i === 'falta' || i === 'falhou';
  // com outra caixa em andamento, "Registrada" confundiria; só fica se o cupom da anterior ainda não saiu
  mostrar(faixa, !!ultima && (vazia(caixa) || pendente));
  if (!ultima) return;
  faixa.className = 'faixa' + (pendente ? ' pendente' : '');
  redesenhar(
    faixa,
    icone(pendente ? 'printer' : 'circle-check'),
    h(
      'div',
      h('b', `${pendente && !vazia(caixa) ? 'Cupom anterior' : 'Registrada'} · ${e.codigo}`),
      h('span', `${unidade(e)} · ${nomeDe(e)}`),
      ...[
        {
          falta: 'Falta imprimir o cupom.',
          falhou: 'O cupom não abriu. Tente de novo.',
          'no-pda': 'Imprima no PDA, em Encomendas › Falta imprimir.',
        }[i],
      ]
        .filter(Boolean)
        .map((t) => h('span.situacao', t)),
    ),
    ...(imprimeAqui
      ? [
          h(
            'button' + (i === 'falta' || i === 'falhou' ? '.acao.curto' : '.acao.sec.curto'),
            { type: 'button', onclick: () => imprimirUltima(false) },
            icone('printer'),
            i === 'enviada' ? 'Reimprimir' : 'Imprimir',
          ),
        ]
      : []),
  );
}
function pintarLeitura(c) {
  mostrar(leitura, !!(c.foto || c.lendo));
  if (leitura.hidden) return;
  const l = c.lido,
    tem = l && (l.nome || l.apartamento || l.bloco);
  redesenhar(
    leitura,
    c.mini
      ? h(
          'button.mini',
          {
            type: 'button',
            'aria-label': 'Ver a foto da etiqueta',
            dados: { op: c.op },
            onclick: () => verFoto('Etiqueta', c.foto),
          },
          h('img', { src: c.mini, alt: '' }),
        )
      : h('div.mini'),
    h(
      'div.leitura-texto',
      { role: 'status', dados: { op: c.op } },
      c.lendo
        ? [h('b.selo.azul', h('i.giro'), 'Lendo a etiqueta'), h('span', 'Se preferir, já busque o morador.')]
        : c.falhaLeitura
          ? [
              h('b.selo.amarelo', icone('alert-triangle'), 'Sem leitura'),
              h('span', c.falhaLeitura),
              h('button.link', { type: 'button', onclick: () => ler(c) }, 'Tentar ler de novo'),
            ]
          : tem
            ? [
                h('b.selo.verde', icone('circle-check'), 'Etiqueta lida'),
                h(
                  'span',
                  [
                    l.nome,
                    l.apartamento && 'Apto ' + l.apartamento,
                    l.bloco && 'Bl ' + l.bloco.replace(/^bl(oco)?\.?\s*/i, ''),
                  ]
                    .filter(Boolean)
                    .join(' · '),
                ),
              ]
            : [
                h('b.selo.amarelo', icone('alert-triangle'), 'Etiqueta ilegível'),
                h('span', 'Tire outra foto ou busque o morador abaixo.'),
              ],
    ),
    (!presa(c) && h('button.link', { type: 'button', onclick: recomecar }, 'Outra foto')) || '',
  );
}
function pintarMorador(c) {
  const m = c.morador,
    trava = presa(c),
    outro = outroDaEtiqueta(c);
  redesenhar(
    escolhido,
    ...(m
      ? [
          h(
            'div.escolhido',
            { role: 'status', dados: { op: c.op } },
            h('div.apto', m.apartamento || '?', m.bloco && h('small', 'Bl ' + m.bloco)),
            h(
              'div',
              h('b', nomeDe(m)),
              c.por !== 'etiqueta'
                ? h('span', 'Escolhido por você')
                : c.achado?.como === 'parecido'
                  ? h('span.atencao', icone('alert-triangle'), 'Parecido com a etiqueta. Confira o nome.')
                  : h('span', `${c.achado?.como === 'igual' ? 'Igual à' : 'Nome abreviado na'} etiqueta. Confira.`),
            ),
            !trava &&
              h(
                'button.link',
                {
                  type: 'button',
                  onclick: () => {
                    c.morador = null;
                    c.por = '';
                    c.recusou = true;
                    pintar();
                    if (!c.achado?.lista.length) busca.focar();
                  },
                },
                'Trocar',
              ),
          ),
          outro &&
            h(
              'div.alerta',
              { dados: { id: outro.id } },
              icone('alert-triangle'),
              h('span', `A etiqueta parece ser de ${outro.nome}, ${unidade(outro)}.`),
              !trava && h('button.link', { type: 'button', onclick: () => escolher(outro) }, 'Trocar'),
            ),
        ]
      : []
    ).filter(Boolean),
  );
  const procurando = !!busca.campo.value, // enquanto digita, a lista da busca não muda de lugar
    s = !m && !c.lendo && !procurando && c.achado?.lista.length ? c.achado : null,
    ninguem = !m && !c.lendo && !procurando && !s && c.lido && (c.lido.nome || c.lido.apartamento);
  procurava = procurando;
  mostrar(sugestoes, !!s || !!ninguem);
  if (ninguem) redesenhar(sugestoes, h('p.rotulo', 'Não achei ninguém do cadastro com esta etiqueta. Busque abaixo.'));
  else if (!s) redesenhar(sugestoes);
  else
    redesenhar(
      sugestoes,
      h(
        'p.rotulo',
        s.temNome && s.unidade && !s.nomeNaUnidade
          ? 'Este nome não está no cadastro do apartamento. Quem é?'
          : 'Quem é o morador?',
      ),
      ...s.lista.map((x) =>
        h('button.resultado', { type: 'button', dados: { id: x.id }, onclick: () => escolher(x) }, linhaMorador(x)),
      ),
      ...(s.mais ? [h('p.nada', `E mais ${s.mais}. Se não estiver aqui, busque abaixo.`)] : []),
    );
  mostrar(busca.raiz, !m);
}
const jaRegistrada = (c) => {
  const r = c.repetida || (c.situacao === 'aberta' && !c.outraCaixa ? comRastreio(c.rastreio) : null);
  return r && r.id !== c.op ? r : null;
};
const escolhaCaixa = h(
  'div.botoes',
  h(
    'button.acao.sec',
    {
      type: 'button',
      onclick: () => {
        const r = jaRegistrada(caixa);
        if (r) ultima = { e: r, impressao: r.impresso ? 'enviada' : 'falta' };
        recomecar();
        mensagem('Certo, não gravei de novo.');
      },
    },
    'É a mesma caixa',
  ),
  h(
    'button.acao.sec',
    {
      type: 'button',
      onclick: () => {
        caixa.outraCaixa = true;
        caixa.repetida = null;
        pintar();
        if (caixa.morador) confirmar();
      },
    },
    'É outra caixa',
  ),
);
function pintarAlerta(c) {
  const r = jaRegistrada(c);
  mostrar(escolhaCaixa, !!r);
  mostrar(confirma, !r);
  if (!r) return redesenhar(alerta);
  redesenhar(
    alerta,
    h(
      'div.alerta.forte',
      { role: 'alert' },
      icone('copy'),
      h(
        'div',
        h('b', 'Este rastreio já foi registrado'),
        h(
          'span',
          `${unidade(r)} · ${nomeDe(r)} · código ${r.codigo} · ${haQuanto(r.recebida_em)}${r.status === 'retirada' ? ' · já retirada' : ''}`,
        ),
      ),
    ),
  );
}
let acertarCampos = () => {};
function pintarDetalhes(c) {
  mostrar(detalhes, !vazia(c));
  if (detalhes.hidden) return;
  const resumo = [c.transportadora, c.rastreio, c.peso && c.peso + ' kg', c.obs].filter(Boolean).join(' · ');
  const trava = presa(c);
  if (!editando || trava)
    return redesenhar(
      detalhes,
      h(
        'div.resumo',
        icone('truck-delivery'),
        h('span', resumo || 'Sem transportadora'),
        !trava &&
          h(
            'button.link',
            {
              type: 'button',
              onclick: () => {
                editando = true;
                pintar();
              },
            },
            resumo ? 'Editar' : 'Preencher',
          ),
      ),
    );
  if (detalhes.dataset.op === c.op && detalhes.querySelector('.chips')) return acertarCampos(); // já está aberto: não redesenha por cima do que está sendo digitado
  detalhes.dataset.op = c.op;
  const livre = h('input', {
    value: TRANSPORTADORAS.includes(c.transportadora) ? '' : c.transportadora,
    placeholder: 'Digite a transportadora',
    'aria-label': 'Outra transportadora',
    oninput: () => {
      c.transportadora = livre.value.trim();
      c.mexeu.transportadora = true;
    },
  });
  const chips = h('div.chips'),
    pintarChips = () => {
      const outra = c.outraTransp || (c.transportadora && !TRANSPORTADORAS.includes(c.transportadora));
      if (outra && livre !== document.activeElement && livre.value.trim() !== c.transportadora)
        livre.value = c.transportadora;
      redesenhar(
        chips,
        ...TRANSPORTADORAS.map((t) =>
          h(
            'button.chip',
            {
              type: 'button',
              'aria-pressed': String(c.transportadora === t && !outra),
              onclick: () => {
                c.transportadora = c.transportadora === t ? '' : t;
                c.outraTransp = false;
                c.mexeu.transportadora = true;
                pintarChips();
              },
            },
            t,
          ),
        ),
        h(
          'button.chip',
          {
            type: 'button',
            'aria-pressed': String(!!outra),
            onclick: () => {
              c.outraTransp = true;
              c.transportadora = livre.value.trim();
              c.mexeu.transportadora = true;
              pintarChips();
              livre.focus();
            },
          },
          'Outra…',
        ),
      );
      mostrar(livre, !!outra);
    };
  pintarChips();
  const campos = {},
    campo = (rotulo, chave, extra = {}) =>
      h(
        'label',
        rotulo,
        (campos[chave] = h('input', {
          value: c[chave],
          autocomplete: 'off',
          ...extra,
          oninput: (e) => {
            c[chave] = e.target.value.trim();
            c.mexeu[chave] = true;
            if (chave === 'rastreio') {
              c.outraCaixa = false;
              c.repetida = null;
              pintarAlerta(c);
            }
          },
        })),
      );
  acertarCampos = () => {
    // a leitura terminou com o formulário aberto: preenche o que o porteiro não mexeu
    pintarChips();
    for (const [chave, i] of Object.entries(campos))
      if (!c.mexeu[chave] && i !== document.activeElement && i.value !== c[chave]) i.value = c[chave];
  };
  detalhes.replaceChildren(
    h('p.rotulo', 'Transportadora'),
    chips,
    livre,
    campo('Código de rastreio (opcional)', 'rastreio', {
      placeholder: 'Ex.: BR123456789BR',
      autocapitalize: 'characters',
    }),
    campo('Peso (kg, opcional)', 'peso', { inputMode: 'decimal', placeholder: '0,00' }),
    campo('Observações (opcional)', 'obs', { placeholder: 'Ex.: caixa grande, frágil' }),
    h(
      'button.link',
      {
        type: 'button',
        onclick: () => {
          editando = false;
          delete detalhes.dataset.op;
          pintar();
        },
      },
      'Pronto',
    ),
  );
}
function pintarRestos() {
  mostrar(restos, vazia(caixa));
  redesenhar(
    restos,
    semConfirmar.map((c) => {
      const respondeu = c.situacao === 'aberta', // o servidor respondeu e falta uma decisão
        quem = unidade(moradorDe(c.pedido.p_morador_id) || c.morador);
      return h(
        'div.alerta.forte',
        { dados: { op: c.op } },
        icone(respondeu ? 'alert-triangle' : 'wifi-off'),
        h(
          'div',
          h('b', respondeu ? `A caixa de ${quem} não foi gravada` : `${quem} sem confirmação`),
          h(
            'span',
            respondeu
              ? c.erro || 'Este rastreio já foi registrado.'
              : 'A internet caiu na hora de gravar. Tentar de novo não duplica a caixa.',
          ),
          h(
            'div.botoes',
            h('button.acao.sec', { type: 'button', onclick: (e) => largar(c, e.currentTarget) }, 'Descartar'),
            respondeu
              ? h('button.acao', { type: 'button', onclick: () => assumir(c) }, 'Resolver')
              : h('button.acao', { type: 'button', onclick: (e) => resolver(c, e.currentTarget) }, 'Tentar de novo'),
          ),
        ),
      );
    }),
  );
}
function pintar() {
  const c = caixa,
    s = c.situacao,
    m = c.morador;
  tela.classList.toggle('trabalhando', !vazia(c));
  pintarVisor();
  pintarUltima();
  pintarRestos();
  pintarLeitura(c);
  pintarMorador(c);
  pintarAlerta(c);
  pintarDetalhes(c);
  const j = m ? pendentesDa(m) : [];
  mostrar(info, j.length > 0);
  if (j.length)
    info.textContent = `Este apartamento já tem ${plural(j.length, 'encomenda esperando', 'encomendas esperando')} · última ${haQuanto(j[0].recebida_em)}`;
  mostrar(barra, !vazia(c));
  barra.classList.toggle('sem-morador', !m);
  confirma.disabled = s === 'salvando' || c.terminando || !m;
  confirma.classList.toggle('esperando', s === 'salvando' || c.terminando);
  redesenhar(
    confirma,
    ...(s === 'salvando' || c.terminando
      ? [h('i.giro'), c.terminando ? 'Terminando a leitura…' : 'Salvando…']
      : s === 'sem-resposta'
        ? [icone('refresh'), 'Tentar de novo']
        : [icone('circle-check'), m ? (imprimeAqui ? 'Confirmar e imprimir' : 'Confirmar') : 'Escolha o morador']),
  );
  redesenhar(
    aviso2,
    ...(s === 'sem-resposta'
      ? [
          icone('wifi-off'),
          h('span', h('b', 'Não consegui confirmar se gravou. '), 'Tentar de novo não duplica a caixa.'),
          h('button.link', { type: 'button', onclick: deixarParaDepois }, 'Deixar para depois'),
        ]
      : c.erro
        ? [icone('alert-triangle'), h('span', h('b', s === 'erro' ? 'Falha ao salvar. ' : ''), c.erro)]
        : s === 'salvando' && c.lenta
          ? [icone('clock'), h('span', 'Internet lenta. Continuo tentando…')]
          : []),
  );
  mostrar(aviso2, aviso2.childNodes.length > 0);
}
const tela = h(
  'section#tela-receber.tela',
  h('h2.so-leitor', 'Receber encomenda'),
  faixa,
  quadro,
  semCamera,
  leitura,
  escolhido,
  alerta,
  sugestoes,
  busca.raiz,
  restos, // embaixo: a câmera e o botão de fotografar nunca saem da tela por causa de uma caixa antiga
  info,
  detalhes,
  trocaCamera,
  arquivo,
  barra,
);
barra.append(escolhaCaixa);
// as mensagens ficam acima da barra, que cresce quando tem aviso: nunca por cima dos botões
new ResizeObserver(() => document.documentElement.style.setProperty('--barra', `${barra.offsetHeight}px`)).observe(
  barra,
);

export default {
  tela,
  titulo: 'Receber',
  recuperar,
  abrir() {
    aberta = true;
    pintar();
    if (usaCamera() && vazia(caixa)) visor.ligar();
    aquecerCupom();
    if (!toque && !caixa.morador) busca.focar();
  },
  fechar() {
    aberta = false;
    visor.desligar();
  },
  /** Chegaram dados novos do servidor: refaz só o que depende deles. */
  dados() {
    const c = caixa;
    if (c.situacao === 'aberta' && c.lido && !c.morador && !c.lendo) procurarMorador(c);
    if (busca.campo.value) busca.atualizar();
    pintar();
  },
};
