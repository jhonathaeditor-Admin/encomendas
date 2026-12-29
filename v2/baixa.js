// Dar baixa: aponte para o QR do cupom assinado e toque em quem retirou. A foto do cupom sai do próprio quadro da câmera.
// A câmera continua lendo enquanto a baixa é gravada: dá para passar um cupom atrás do outro.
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
  hora,
  dataHora,
  quemRetirou,
  porQuem,
  toque,
  redesenhar,
  haSegundos,
  mudouSozinha,
} from './tela.js';
import { estado, mudou, pendentesDa, ouProcurar } from './estado.js';
import { buscarEncomendas, codigoDoCupom, preparar } from './achar.js';
import { gravar, rpc, semResposta, explicar, usuario } from './servidor.js';
import { Visor, LeitorQr, jpegs, qrDaFoto, GUARDAR } from './camera.js';
import {
  guardarFoto,
  guardarOperacao,
  guardarNoAparelho,
  encerrarOperacao,
  operacoesGuardadas,
  fotoGuardada,
} from './fotos.js';
import { verFoto, desfazerBaixa } from './acoes.js';
import { campoBusca } from './busca.js';
import { rota, lembrar } from './rotas.js';

let atual = null; // a encomenda na mão do porteiro: { e, foto: 'qr' (quadro da câmera) | Blob | null, inteiro, outra, nome, conferindo }
let consulta = null; // código lido que não está nas pendentes: { codigo, situacao: procurando | sem-rede | nao-existe | retirada, e }
let refazendo = null; // baixa já registrada que vai ganhar outra foto
let recentes = []; // { op, e, pedido, situacao: salvando | sem-resposta | registrada | ja-retirada | desfeita | erro, erro, mini, foto, versao }
let aberta = false,
  tratado = null; // tratado = QR que já foi atendido: só vale de novo depois de sair da câmera
const PREFERE = 'central-v2-camera',
  usaCamera = () =>
    Visor.existe() &&
    localStorage.getItem(PREFERE) !== 'aparelho' &&
    (toque || localStorage.getItem(PREFERE) === 'pagina');

// ---------- câmera ----------
const visor = new Visor(() => pintarVisor()),
  leitor = new LeitorQr(visor, aoQuadro, () => atual?.e.codigo || consulta?.codigo || null);
let relogioDica;
const dica = h('p.dica', { role: 'status', hidden: true });
function dizer(t) {
  if (dica.textContent !== t) dica.textContent = t;
  mostrar(dica, true);
  clearTimeout(relogioDica);
  relogioDica = setTimeout(() => {
    mostrar(dica, false);
    dica.textContent = '';
  }, 2600);
}
function aoQuadro({ texto, inteiro }) {
  if (!texto || refazendo) return;
  const agora = performance.now(),
    codigo = codigoDoCupom(texto);
  if (atual) {
    if (codigo === atual.e.codigo) {
      visor.mexeu();
      if (!(atual.foto instanceof Blob) && (atual.foto !== 'qr' || (inteiro && !atual.inteiro))) {
        atual.foto = 'qr';
        atual.inteiro = inteiro;
        pintarEntrega();
      }
    } else if (codigo) dizer('Há outro cupom na câmera. Termine este primeiro.');
    return;
  }
  if (busca.campo.value) return codigo && dizer('Apague a busca para ler o cupom.'); // não tira da tela o que o porteiro está procurando
  if (tratado?.texto === texto && agora - tratado.em < 2000) {
    tratado.em = agora;
    return;
  }
  tratado = { texto, em: agora };
  if (!codigo) return dizer('Este QR não é de um cupom da portaria.');
  abrirCodigo(codigo, 'qr', inteiro);
}
const arquivo = h('input', {
  type: 'file',
  accept: 'image/*',
  capture: toque ? 'environment' : null,
  hidden: true,
  onchange: () => {
    const f = arquivo.files[0];
    arquivo.value = '';
    if (f) fotoDoCupom(f);
  },
});

// ---------- achar a encomenda ----------
async function abrirCodigo(codigo, foto = null, inteiro = false) {
  visor.mexeu();
  tirarMensagem('cupom');
  if (recentes.some((r) => r.e.codigo === codigo && ['salvando', 'sem-resposta'].includes(r.situacao)))
    return dizer('Esta baixa já está sendo gravada.');
  const e = estado.pendentes.find((x) => x.codigo === codigo);
  if (e) return comecar(e, foto, inteiro);
  if (recentes.some((r) => r.e.codigo === codigo && r.situacao === 'registrada' && haSegundos(r.em) < 60))
    return dizer('Esta baixa acabou de ser registrada.'); // o cupom passou de novo na câmera
  const c = (consulta = { codigo, situacao: 'procurando', foto, inteiro });
  pintar();
  try {
    const r = await rpc('v2_por_codigo', { p_codigo: codigo });
    if (c !== consulta) return;
    if (r && r.status !== 'retirada') {
      mudou(r);
      return comecar(r, foto, inteiro);
    }
    c.situacao = r ? 'retirada' : 'nao-existe';
    c.e = r;
    mudouSozinha();
  } catch (x) {
    if (c !== consulta) return;
    c.situacao = 'sem-rede';
    c.erro = explicar(x);
  }
  sinal.errado();
  pintar();
}
function comecar(e, foto = null, inteiro = false) {
  consulta = null;
  refazendo = null;
  atual = { e, foto, inteiro, outra: false, nome: '' };
  if (foto) mudouSozinha();
  sinal.leu();
  busca.limpar();
  pintar();
  if (toque) scrollTo({ top: 0 });
  else (foto ? botaoProprio : botaoFoto).focus();
}
function cancelar() {
  if (atual?.e.codigo) tratado = { texto: 'ENC:' + atual.e.codigo, em: performance.now() };
  atual = consulta = refazendo = null;
  if (rota().nome === 'baixa') lembrar(null); // recarregar a página não abre de novo a que já terminou
  pintar();
}

/** Foto tirada de propósito (sem QR legível, câmera do aparelho ou foto refeita). */
async function fotoDoCupom(fonte) {
  const a = atual,
    r = refazendo;
  tirarMensagem('cupom');
  if (a) a.conferindo = true;
  else if (!r) consulta = { situacao: 'lendo-foto' };
  pintar();
  try {
    const q = await qrDaFoto(fonte, !!(a || r)),
      codigo = codigoDoCupom(q.texto),
      [foto] = await jpegs({}, [GUARDAR]);
    if (r) {
      if (r !== refazendo) return; // desistiu enquanto a foto era lida
      if (codigo && codigo !== r.e.codigo) {
        sinal.errado();
        mensagem(`Este cupom é de outra encomenda (${codigo}). Fotografe o cupom ${r.e.codigo}.`, 'erro', {
          chave: 'cupom',
        });
        return pintar();
      }
      r.versao++;
      r.foto = foto;
      r.mini = URL.createObjectURL(foto);
      r.semFoto = false;
      refazendo = null;
      await guardarFoto({ operacao: r.op, tipo: 'baixa', versao: r.versao, blob: foto, pronta: true });
      mensagem('Foto trocada.');
      return pintar();
    }
    if (a) {
      a.conferindo = false;
      if (a !== atual) return;
      if (codigo && codigo !== a.e.codigo) {
        const o = estado.pendentes.find((x) => x.codigo === codigo);
        sinal.errado();
        a.engano = { codigo, e: o, foto };
      } else {
        a.foto = foto;
        a.semQr = !codigo;
        a.engano = null;
      }
      pintar();
      if (!toque && a.foto) botaoProprio.focus();
      return;
    }
    consulta = null;
    if (codigo) {
      await abrirCodigo(codigo, foto, true);
      return pintar();
    }
    consulta = { situacao: 'foto-sem-qr', foto };
    sinal.errado();
    pintar();
  } catch {
    if (a) a.conferindo = false;
    consulta = null;
    pintar();
    mensagem('Não consegui usar esta foto. Tire outra.', 'erro', { chave: 'cupom' });
  }
}

// ---------- gravar ----------
function confirmar(quem) {
  const a = atual;
  if (!a || a.conferindo) return;
  if (!a.foto) {
    mensagem('Fotografe o cupom assinado antes.', 'aviso', { chave: 'cupom' });
    return;
  }
  const op = crypto.randomUUID(),
    r = {
      op,
      e: a.e,
      versao: 1,
      conta: usuario(),
      criada: Date.now(),
      situacao: 'salvando',
      pedido: { p_id: op, p_encomenda_id: a.e.id, p_retirada_por: quem },
    },
    { id, codigo, nome, apartamento, bloco } = a.e;
  const foto = a.foto === 'qr' ? jpegs({}, [GUARDAR]).then(([b]) => b) : Promise.resolve(a.foto); // pedido agora: o quadro guardado ainda é o deste cupom
  guardarNoAparelho(r, async () => {
    await guardarOperacao({
      id: op,
      tipo: 'baixa',
      pedido: r.pedido,
      e: { id, codigo, nome, apartamento, bloco },
      criada: r.criada,
    });
    try {
      r.foto = await foto;
      r.mini = URL.createObjectURL(r.foto);
      await guardarFoto({ operacao: op, tipo: 'baixa', blob: r.foto });
    } catch {
      r.semFoto = true;
    }
    pintarRecentes();
  });
  recentes.unshift(r);
  recentes = recentes.filter((v, i) => {
    const fica = i < 30 || v.situacao === 'salvando' || v.situacao === 'sem-resposta';
    if (!fica && v.mini) URL.revokeObjectURL(v.mini);
    return fica;
  });
  cancelar();
  enviar(r);
  if (!toque) busca.focar();
}
async function enviar(r) {
  r.situacao = 'salvando';
  pintarRecentes();
  try {
    const v = await gravar('v2_dar_baixa', { ...r.pedido, p_ha: haSegundos(r.criada) }, () => {
      r.lenta = true;
      pintarRecentes();
    });
    concluir(r, v);
  } catch (e) {
    r.erro = explicar(e);
    r.situacao = semResposta(e) || e.tipo === 'sessao' ? 'sem-resposta' : 'erro';
    if (r.situacao === 'erro') encerrarOperacao(r, false);
    sinal.errado();
    pintarRecentes();
    reenviarDepois();
  }
}
function concluir(r, v) {
  if (v.encomenda) {
    r.e = v.encomenda;
    mudou(v.encomenda);
  }
  r.lenta = false;
  if (v.situacao === 'baixada' || v.situacao === 'ja_gravada') {
    r.situacao = 'registrada';
    r.em = Date.now();
    encerrarOperacao(r, true);
    sinal.certo();
  } else {
    encerrarOperacao(r, false);
    sinal.errado();
    r.situacao = { ja_retirada: 'ja-retirada', desfeita_depois: 'desfeita' }[v.situacao] || 'erro';
    if (r.situacao === 'erro') {
      r.erro = 'Esta encomenda foi excluída pela Gestão.';
      mudou({ id: r.e.id, excluida: true });
    }
  }
  pintarRecentes();
}
let relogio,
  vezes = 0; // sem resposta: insiste sozinho, sempre com o mesmo número de operação
function reenviarDepois() {
  clearTimeout(relogio);
  if (recentes.some((r) => r.situacao === 'sem-resposta'))
    relogio = setTimeout(reenviar, Math.min(30_000, 3000 * 2 ** Math.min(4, vezes++)));
  else vezes = 0;
}
async function reenviar() {
  clearTimeout(relogio);
  for (const r of recentes.filter((x) => x.situacao === 'sem-resposta' && x.conta === usuario()).reverse()) {
    await enviar(r);
    if (r.situacao === 'sem-resposta') break;
  }
  reenviarDepois();
}
addEventListener('online', () => {
  vezes = 0;
  reenviar();
});
/** Página fechada antes da confirmação: manda de novo o que ficou guardado. */
async function recuperar() {
  for (const o of await operacoesGuardadas())
    if (o.tipo === 'baixa' && !recentes.some((r) => r.op === o.id)) {
      const foto = await fotoGuardada(o.id);
      recentes.push({
        op: o.id,
        e: o.e,
        pedido: o.pedido,
        versao: 1,
        conta: usuario(),
        criada: o.criada,
        situacao: 'sem-resposta',
        foto,
        mini: foto && URL.createObjectURL(foto),
        semFoto: !foto,
      });
    }
  if (recentes.length) reenviar();
}

// ---------- tela ----------
const recado = h('div.visor-recado'),
  disparo = h(
    'button.disparo',
    {
      type: 'button',
      onclick: () => {
        if (visor.pronta) {
          visor.mexeu();
          fotoDoCupom(visor.quadro());
        }
      },
    },
    icone('camera'),
    'Fotografar o cupom',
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
const legenda = h('p.legenda', 'Aponte para o QR do cupom assinado'),
  mira = h('div.mira'),
  quadro = h('div.visor.para-qr', visor.video, mira, recado, legenda, dica, lanterna, disparo),
  semCamera = h('div.cartao.pontilhado.verde'),
  trocaCamera = h('button.link.centro', { type: 'button' }),
  entrega = h('div'),
  lista = h('div.recentes', { role: 'log', 'aria-label': 'Baixas feitas agora' });
const botaoProprio = h(
    'button.acao.verde.grande',
    { type: 'button', onclick: () => confirmar(null) },
    icone('user-check'),
    'O próprio morador',
  ),
  botaoOutra = h(
    'button.acao.sec',
    {
      type: 'button',
      onclick: () => {
        atual.outra = true;
        pintarEntrega();
        nomeOutra.focus();
      },
    },
    icone('users'),
    'Outra pessoa',
  );
const nomeOutra = h('input', {
    type: 'text',
    autocomplete: 'off',
    autocapitalize: 'words',
    placeholder: 'Nome de quem retirou',
    'aria-label': 'Nome de quem retirou',
    enterKeyHint: 'done',
    oninput: () => {
      atual.nome = nomeOutra.value;
      botaoOutraOk.disabled = !nomeOutra.value.trim();
    },
  }),
  botaoOutraOk = h('button.acao.verde', { type: 'submit' }, icone('circle-check'), 'Confirmar'),
  formOutra = h(
    'form.outra',
    {
      onsubmit: (ev) => {
        ev.preventDefault();
        if (nomeOutra.value.trim()) confirmar(nomeOutra.value.trim());
      },
    },
    nomeOutra,
    botaoOutraOk,
  );
const botaoFoto = h(
  'button.acao',
  { type: 'button', onclick: () => arquivo.click() },
  icone('camera'),
  toque ? 'Fotografar o cupom' : 'Escolher foto do cupom',
);
const busca = campoBusca({
  rotulo: 'Apto, nome ou código',
  achar: (t) => ouProcurar(buscarEncomendas(t, estado.pendentes), t),
  escolher: (e) => {
    const { foto } = consulta?.situacao === 'foto-sem-qr' ? consulta : {}; // a foto sem QR legível já serve de comprovante
    comecar(e, foto || null);
    if (foto) {
      atual.semQr = true;
      pintarEntrega();
    }
  },
  item: (e) => [
    h('b', unidade(e)),
    h(
      'span',
      nomeDe(e),
      h('small', `${e.codigo} · ${haQuanto(e.recebida_em)}${e.transportadora ? ' · ' + e.transportadora : ''}`),
    ),
  ],
  vazio: (t) => {
    const c = codigoDoCupom(t);
    return !estado.pronto
      ? 'Carregando as encomendas…'
      : [
          'Nenhuma pendente com esta busca. ',
          c &&
            h(
              'button.link',
              {
                type: 'button',
                onclick: () => {
                  busca.limpar();
                  abrirCodigo(c);
                },
              },
              `Ver se ${c} já foi retirada`,
            ),
        ];
  },
});

function pintarVisor() {
  const c = usaCamera(),
    s = visor.situacao,
    manual =
      !!refazendo ||
      (atual && atual.foto !== 'qr' && !(atual.foto instanceof Blob)) ||
      consulta?.situacao === 'nao-existe';
  mostrar(quadro, c);
  mostrar(semCamera, !c && !atual);
  mostrar(trocaCamera, Visor.existe() && !atual && !refazendo);
  quadro.classList.toggle('baixo', !!atual || !!consulta);
  mostrar(mira, s === 'ligada');
  mostrar(disparo, s === 'ligada' && manual);
  mostrar(legenda, s === 'ligada' && !manual && !atual && !consulta);
  mostrar(lanterna, s === 'ligada' && visor.temLanterna());
  lanterna.setAttribute('aria-pressed', String(visor.luz));
  recado.replaceChildren(
    ...(s === 'ligada'
      ? []
      : s === 'pausada'
        ? [h('button.acao', { type: 'button', onclick: () => visor.ligar() }, icone('camera'), 'Ligar a câmera')]
        : s === 'negada' || s === 'indisponivel'
          ? [
              h(
                'p',
                s === 'negada'
                  ? 'A câmera está bloqueada para este site. Libere em Permissões, no cadeado ao lado do endereço, ou use a câmera do aparelho.'
                  : 'Não consegui abrir a câmera aqui.',
              ),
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
    h('strong', icone('qrcode'), 'Foto do cupom assinado'),
    h('p.miudo', 'O QR do cupom mostra qual é a encomenda. A foto fica guardada como comprovante.'),
    h(
      'button.acao.verde',
      { type: 'button', onclick: () => arquivo.click() },
      icone('camera'),
      toque ? 'Fotografar o cupom' : 'Escolher foto do cupom',
    ),
  );
  trocaCamera.textContent = c ? 'A câmera não lê bem? Usar a câmera do aparelho' : 'Usar a câmera dentro da página';
  trocaCamera.onclick = () => {
    localStorage.setItem(PREFERE, c ? 'aparelho' : 'pagina');
    if (c) {
      leitor.desligar();
      visor.desligar();
    } else {
      visor.ligar();
      leitor.ligar();
    }
    pintarVisor();
  };
}
const cabecalho = (e, ...mais) =>
  h(
    'div.escolhido',
    h('div.apto', e.apartamento || '?', e.bloco && h('small', 'Bl ' + e.bloco)),
    h(
      'div',
      h('b', nomeDe(e)),
      h(
        'span',
        'Código ',
        h('strong', e.codigo),
        ` · recebida ${haQuanto(e.recebida_em)}${e.transportadora ? ' · ' + e.transportadora : ''}`,
      ),
      ...mais,
    ),
  );
function pintarEntrega() {
  const a = atual,
    c = consulta;
  pintarVisor();
  mostrar(busca.raiz, !a && !refazendo);
  const fechar = (t = 'Cancelar') => h('button.link.centro', { type: 'button', onclick: cancelar }, t);
  if (refazendo)
    return entrega.replaceChildren(
      h(
        'div.cartao',
        { role: 'status' },
        h('b', `Outra foto para ${unidade(refazendo.e)} · ${refazendo.e.codigo}`),
        h('p.miudo', 'Enquadre o cupom inteiro, com a assinatura.'),
        ...(usaCamera() ? [] : [botaoFoto]),
        fechar('Deixar como está'),
      ),
    );
  if (a) {
    const g = a.engano,
      trocar = () => {
        const { e, codigo, foto } = g;
        if (e) comecar(e, foto, true);
        else {
          atual = null;
          abrirCodigo(codigo, foto, true);
        }
      };
    if (g)
      return entrega.replaceChildren(
        h(
          'div.cartao',
          cabecalho(a.e),
          h(
            'div.alerta.forte',
            { role: 'alert' },
            icone('alert-triangle'),
            h(
              'div',
              h('b', 'Este cupom é de outra encomenda'),
              h('span', g.e ? `${unidade(g.e)} · ${nomeDe(g.e)} · código ${g.codigo}` : `Código ${g.codigo}`),
              h(
                'div.botoes',
                h(
                  'button.acao.sec',
                  {
                    type: 'button',
                    onclick: () => {
                      a.engano = null;
                      pintar();
                    },
                  },
                  'Tirar outra foto',
                ),
                h('button.acao', { type: 'button', onclick: trocar }, 'Usar a do cupom'),
              ),
            ),
          ),
          fechar(),
        ),
      );
    const semFoto = !a.foto;
    botaoProprio.disabled = semFoto || !!a.conferindo;
    botaoOutra.disabled = semFoto || !!a.conferindo;
    if (nomeOutra.value !== a.nome) nomeOutra.value = a.nome;
    botaoOutraOk.disabled = !a.nome.trim() || semFoto;
    const situacaoFoto = a.conferindo
      ? h('p.miudo', h('i.giro'), 'Conferindo a foto…')
      : semFoto
        ? h('p.miudo.destaque', icone('camera'), 'Agora mostre o cupom assinado para a câmera.')
        : a.foto === 'qr' && !a.inteiro
          ? h('p.miudo.atencao', icone('alert-triangle'), 'A assinatura pode ter ficado fora da foto. Afaste um pouco.')
          : a.semQr
            ? h('p.miudo.atencao', icone('alert-triangle'), 'Não achei o QR nesta foto. Confira se é o cupom certo.')
            : h('p.miudo.bom', icone('circle-check'), 'Foto do cupom pronta');
    const partes = [
      cabecalho(a.e),
      situacaoFoto,
      ...(semFoto && !usaCamera() ? [botaoFoto] : []),
      h('p.rotulo', 'Quem retirou?'),
      ...(a.outra ? [formOutra] : [botaoProprio, botaoOutra]),
      a.outra
        ? h(
            'button.link',
            {
              type: 'button',
              onclick: () => {
                a.outra = false;
                pintarEntrega();
              },
            },
            'Voltar',
          )
        : fechar(),
    ];
    const focado = document.activeElement;
    entrega.replaceChildren(h('div.cartao.entrega', { role: 'group', 'aria-label': 'Baixa em andamento' }, partes));
    if (entrega.contains(focado)) focado.focus();
    return; // redesenhar não tira o foco do botão (Enter no computador)
  }
  if (!c) return entrega.replaceChildren();
  const caixa = (classe, ...x) => entrega.replaceChildren(h('div.cartao' + classe, { role: 'alert' }, ...x));
  if (c.situacao === 'procurando' || c.situacao === 'lendo-foto')
    return entrega.replaceChildren(
      h(
        'div.cartao',
        { role: 'status' },
        h('p.miudo', h('i.giro'), c.codigo ? `Procurando ${c.codigo}…` : 'Lendo o QR da foto…'),
      ),
    );
  if (c.situacao === 'sem-rede')
    return caixa(
      '.erro',
      h('b', icone('wifi-off'), `Não consegui consultar ${c.codigo}`),
      h('p.miudo', c.erro),
      h(
        'div.botoes',
        h('button.acao.sec', { type: 'button', onclick: cancelar }, 'Fechar'),
        h('button.acao', { type: 'button', onclick: () => abrirCodigo(c.codigo, c.foto, c.inteiro) }, 'Tentar de novo'),
      ),
    );
  if (c.situacao === 'nao-existe')
    return caixa(
      '.erro',
      h('b', icone('alert-triangle'), `Código ${c.codigo} não encontrado`),
      h('p.miudo', 'Confira o cupom ou busque pelo apartamento.'),
      fechar('Fechar'),
    );
  if (c.situacao === 'foto-sem-qr')
    return caixa(
      '',
      h('b', icone('qrcode'), 'Não achei o QR nesta foto'),
      h('p.miudo', 'Tire outra mais de perto ou busque a encomenda abaixo.'),
      fechar('Fechar'),
    );
  const e = c.e;
  caixa(
    '.ja-retirada',
    h('p.selo.vermelho', icone('hand-stop'), 'JÁ FOI RETIRADA'),
    cabecalho(e),
    h('p', `Retirada em ${dataHora(e.retirada_em)} ${porQuem(e.retirada_por)}.`),
    h(
      'div.botoes',
      e.comprovante &&
        h(
          'button.acao.sec',
          { type: 'button', onclick: () => verFoto('Comprovante', e.comprovante) },
          icone('photo'),
          'Ver comprovante',
        ),
      h(
        'button.acao.sec',
        {
          type: 'button',
          onclick: async () => {
            const v = await desfazerBaixa(e);
            if (v) {
              if (c === consulta) consulta = null;
              pintar();
            }
          },
        },
        'Foi engano: desfazer',
      ),
    ),
    fechar('Fechar'),
  );
}
const TEXTO = {
  salvando: ['azul', 'Salvando…'],
  'sem-resposta': ['amarelo', 'Ainda não confirmada'],
  registrada: ['verde', 'Baixa registrada'],
  'ja-retirada': ['vermelho', 'Já tinha sido retirada'],
  desfeita: ['amarelo', 'Baixa desfeita'],
  erro: ['vermelho', 'Falha ao salvar'],
};
function pintarRecentes() {
  redesenhar(
    lista,
    recentes.map((r, i) => {
      const [cor, texto] = TEXTO[r.situacao],
        e = r.e,
        sobram = i === 0 && r.situacao === 'registrada' ? pendentesDa(e.apartamento && preparar(e), e.id) : [];
      const linha =
        r.situacao === 'registrada'
          ? `${quemRetirou(e.retirada_por)} · ${hora(e.retirada_em)}`
          : r.situacao === 'salvando'
            ? r.lenta
              ? 'Internet lenta. Continuo tentando…'
              : ''
            : r.situacao === 'sem-resposta'
              ? 'Sem resposta do servidor. Tento de novo sozinho.'
              : r.situacao === 'ja-retirada'
                ? `${quemRetirou(e.retirada_por)} · ${dataHora(e.retirada_em)}`
                : r.erro || '';
      return h(
        `div.recente.${cor}` + (i ? '' : '.agora'),
        { dados: { op: r.op } },
        r.mini
          ? h(
              'button.mini',
              { type: 'button', 'aria-label': 'Ver foto do cupom', onclick: () => verRecente(r) },
              h('img', { src: r.mini, alt: '' }),
            )
          : h('span.mini', icone(r.situacao === 'salvando' ? 'clock' : 'photo')),
        h(
          'div',
          h(
            'p.selo.' + cor,
            r.situacao === 'salvando'
              ? h('i.giro')
              : icone({ registrada: 'circle-check', 'sem-resposta': 'wifi-off' }[r.situacao] || 'alert-triangle'),
            texto,
          ),
          h('b', `${unidade(e)} · ${e.codigo}`),
          h('span', linha),
          r.semFoto &&
            r.situacao === 'registrada' &&
            h('button.link', { type: 'button', onclick: () => refazer(r) }, 'Ficou sem foto. Tirar agora'),
        ),
        r.situacao === 'registrada' &&
          h(
            'button.link',
            {
              type: 'button',
              onclick: async () => {
                const v = await desfazerBaixa(e);
                if (v) {
                  r.situacao = 'desfeita';
                  r.e = v;
                  r.erro = 'Voltou para as pendentes.';
                  pintarRecentes();
                }
              },
            },
            'Desfazer',
          ),
        r.situacao === 'sem-resposta' &&
          h(
            'button.link',
            {
              type: 'button',
              onclick: () => {
                vezes = 0;
                reenviar();
              },
            },
            'Tentar agora',
          ),
        sobram.length > 0 &&
          h(
            'button.info',
            {
              type: 'button',
              onclick: () => {
                busca.campo.value = `${e.apartamento} ${e.bloco || ''}`.trim();
                busca.atualizar();
                busca.raiz.scrollIntoView({ block: 'start' });
              },
            },
            `Este apartamento ainda tem ${sobram.length}: ${sobram
              .slice(0, 4)
              .map((x) => x.codigo)
              .join(', ')}${sobram.length > 4 ? '…' : ''}`,
          ),
      );
    }),
  );
}
const refazer = (r) => {
  atual = consulta = null;
  refazendo = r;
  pintar();
  scrollTo({ top: 0 });
  if (usaCamera()) visor.ligar();
};
async function verRecente(r) {
  const v = await verFoto(`${unidade(r.e)} · ${r.e.codigo}`, r.foto, (fechar) =>
    r.situacao === 'registrada'
      ? [h('button.acao.sec', { type: 'button', onclick: () => fechar('outra') }, icone('camera'), 'Tirar outra foto')]
      : [],
  );
  if (v === 'outra') refazer(r);
}
function pintar() {
  pintarEntrega();
  pintarRecentes();
}
const tela = h(
  'section#tela-baixa.tela',
  h('h2.so-leitor', 'Dar baixa'),
  quadro,
  semCamera,
  entrega,
  busca.raiz,
  lista,
  trocaCamera,
  arquivo,
);

export default {
  tela,
  titulo: 'Dar baixa',
  recuperar,
  abrir(dados) {
    aberta = true;
    const e = dados?.id && estado.pendentes.find((x) => x.id === dados.id);
    if (e && atual?.e.id !== e.id) comecar(e);
    else if (!e && dados?.codigo && atual?.e.id !== dados.id) {
      atual = null;
      abrirCodigo(dados.codigo); // registrada agora por outro aparelho: ainda não está na memória
    } else pintar();
    if (usaCamera()) {
      visor.ligar();
      leitor.ligar();
    } else if (!atual && !toque) busca.focar();
  },
  fechar() {
    aberta = false;
    leitor.desligar();
    visor.desligar();
  },
  dados() {
    if (busca.campo.value) busca.atualizar();
    if (atual) {
      const e = estado.pendentes.find((x) => x.id === atual.e.id);
      if (e) atual.e = e;
    }
    if (aberta) pintarRecentes();
  },
};
