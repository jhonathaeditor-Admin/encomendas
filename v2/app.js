// Liga tudo: entrada, menu, conexão e atualização das telas.
import { h, icone, mostrar, mensagem, perguntar, plural, android, redesenhar } from './tela.js';
import { estado, ouvir, atualizar, idade } from './estado.js';
import { temSessao, entrar, sair, quandoPerderSessao, explicar } from './servidor.js';
import { ligarFila, ouvirFotos, fotosNaFila, fotosAtrasadas, fotosSoNaMemoria, operacoesGuardadas } from './fotos.js';
import { quandoTrocar, rota, ir } from './rotas.js';
import { acordarEnvio, andamento } from './avisar.js';
import { aquecer } from './camera.js';
import { VERSAO_ANTIGA } from './config.js';
import inicio from './inicio.js';
import receber from './receber.js';
import baixa from './baixa.js';

const $ = (s) => document.querySelector(s),
  principal = $('main');
$('#demora').remove(); // todos os arquivos chegaram

// ---------- telas ----------
const PRONTAS = { inicio, receber, baixa };
const DEPOIS = {
  encomendas: () => import('./encomendas.js'),
  avisos: () => import('./avisos.js'),
  moradores: () => import('./moradores.js'),
  relatorios: () => import('./relatorios.js'),
  mais: async () => ({ default: telaMais() }),
};
let atual = null,
  vez = 0;
async function abrirTela() {
  const { nome, dados } = rota(),
    n = ++vez;
  let t = PRONTAS[nome];
  if (!t) {
    if (!DEPOIS[nome]) return ir('inicio');
    try {
      t = PRONTAS[nome] = (await DEPOIS[nome]()).default;
    } catch {
      if (n === vez)
        mensagem('Não consegui abrir esta tela. Verifique a internet e recarregue a página.', 'erro', {
          chave: 'tela',
          rotulo: 'Recarregar',
          acao: recarregarTudo,
        });
      return;
    }
    if (n !== vez) return;
  }
  if (atual === t) {
    t.abrir(dados);
    return;
  }
  atual?.fechar();
  atual = t;
  if (!t.tela.isConnected) principal.append(t.tela);
  for (const s of principal.children) s.hidden = s !== t.tela; // inclusive o Início, que já vem à vista no index.html
  scrollTo(0, 0);
  document.body.dataset.tela = nome;
  document.title = `${t.titulo} · Central de Encomendas`;
  for (const b of document.querySelectorAll('nav a')) {
    const minha = b.hash === '#' + nome || (b.hash === '#mais' && ['avisos', 'moradores', 'relatorios'].includes(nome));
    if (minha) b.setAttribute('aria-current', 'page');
    else b.removeAttribute('aria-current');
  }
  t.abrir(dados);
  if (estado.pronto && idade() > 5000) atualizar().catch(() => {}); // o que outro aparelho fez aparece ao abrir a tela, sem esperar o próximo minuto
}
/** Publicaram uma atualização com a página aberta: busca todos os arquivos de novo, para não misturar versões, e recarrega. */
async function recarregarTudo() {
  const nomes = [...Object.keys(DEPOIS).filter((n) => n !== 'mais'), 'importar', 'imagens-worker', 'planilha-worker'],
    arquivos = [...document.querySelectorAll('link[rel=modulepreload], link[rel=stylesheet]')].map((l) => l.href);
  await Promise.all(
    [location.pathname, ...arquivos, ...nomes.map((n) => new URL(n + '.js', import.meta.url).href)].map((u) =>
      fetch(u, { cache: 'reload' }).catch(() => {}),
    ),
  );
  location.reload();
}
quandoTrocar(abrirTela);
/** Teclado do PDA aberto: a página encolhe, e o campo que está sendo preenchido precisa continuar à vista, longe da barra de baixo. */
let altura = innerHeight;
addEventListener('resize', () => {
  const encolheu = innerHeight < altura - 100,
    campo = document.activeElement;
  altura = innerHeight;
  if (encolheu && campo?.matches?.('.detalhes input, .outra input, #entrada input'))
    campo.scrollIntoView({ block: 'center' });
});
addEventListener('popstate', () => {
  if (!document.querySelector('.janela[open]') && atual !== PRONTAS[rota().nome]) abrirTela();
});
document.addEventListener('click', (e) => {
  const a = e.target.closest('a[href^="#"]');
  if (!a || e.ctrlKey || e.metaKey) return;
  e.preventDefault();
  if (a.hash.slice(1) !== rota().nome) ir(a.hash.slice(1));
  else scrollTo({ top: 0, behavior: 'smooth' });
});

/** Aberta pelo ícone da tela inicial: sem barra de endereço, também some o botão de recarregar do navegador. */
const peloIcone = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
function telaMais() {
  const opcao = (nome, ic, titulo, texto) =>
    h('a.opcao', { href: '#' + nome }, icone(ic), h('span', h('b', titulo), h('small', texto)), icone('chevron-right'));
  const tela = h(
    'section.tela',
    h('h2', 'Mais'),
    opcao('avisos', 'brand-whatsapp', 'Avisos', 'Andamento do envio, reaviso e teste'),
    opcao('moradores', 'users', 'Moradores', 'Consultar telefones e cadastro'),
    opcao('relatorios', 'chart-bar', 'Relatórios', 'Filtrar por período e baixar planilha'),
    h(
      'a.opcao',
      { href: VERSAO_ANTIGA },
      icone('arrow-back-up'),
      h('span', h('b', 'Versão antiga'), h('small', 'Os dados são os mesmos nas duas')),
      icone('chevron-right'),
    ),
    ...(peloIcone
      ? [
          h(
            'button.opcao',
            {
              type: 'button',
              onclick: (e) => {
                e.currentTarget.disabled = true;
                recarregarTudo();
              },
            },
            icone('refresh'),
            h('span', h('b', 'Atualizar'), h('small', 'Busca a versão mais nova da Central')),
            icone('chevron-right'),
          ),
        ]
      : []),
    h(
      'button.opcao',
      { type: 'button', onclick: tentarSair },
      icone('logout'),
      h('span', h('b', 'Sair'), h('small', 'Só deste aparelho')),
      icone('chevron-right'),
    ),
  );
  return { tela, titulo: 'Mais', abrir() {}, fechar() {}, dados() {} };
}

// ---------- conexão ----------
const faixa = $('#conexao'),
  fotos = $('#fotos-na-fila');
const semAcesso = (e) => e && ['versao', 'acesso'].includes(e.tipo); // não é a internet: tentar de novo sozinho não resolve
function pintarConexao() {
  const f = estado.falha;
  $('#situacao').textContent = semAcesso(f)
    ? 'Sem acesso'
    : f
      ? 'Sem conexão'
      : estado.pronto
        ? 'Conectado'
        : 'Conectando…';
  document.body.classList.toggle('sem-conexao', !!f);
  $('#papel').textContent = estado.pronto ? (estado.papel === 'gestao' ? 'Gestão' : 'Portaria') : '';
  mostrar(faixa, !!f && f.tipo !== 'sessao' && !semAcesso(f));
  if (f)
    redesenhar(
      faixa,
      icone('wifi-off'),
      h(
        'span',
        navigator.onLine === false
          ? 'Sem internet neste aparelho.'
          : estado.pronto
            ? 'Sem conexão. Tentando de novo…'
            : 'Não consegui carregar os dados. Tentando de novo…',
      ),
      h('button.link', { type: 'button', onclick: () => carregar() }, 'Tentar agora'),
    );
}
let falhas = 0,
  relogio;
async function carregar() {
  clearTimeout(relogio);
  if (!temSessao()) return pedirEntrada();
  await atualizar().catch(() => {});
  const e = estado.falha;
  if (!e) {
    if ($('nav').hidden) return location.reload(); // o acesso voltou
    falhas = 0;
    fecharEntrada();
    acordarEnvio().catch(() => {});
    return agendar();
  }
  if (e.tipo === 'sessao') return;
  if (semAcesso(e) && (!estado.pronto || falhas >= 2)) return impedido(e); // com a página em uso, só depois de três recusas seguidas: há uma caixa na tela
  relogio = setTimeout(carregar, Math.min(30_000, 2000 * 2 ** Math.min(4, falhas++)));
}
const agendar = () => {
  clearTimeout(relogio);
  relogio = setTimeout(() => (document.hidden ? agendar() : carregar()), andamento() ? 10_000 : 60_000);
}; // com avisos saindo, acompanha mais de perto
function impedido(e) {
  atual?.fechar();
  $('nav').hidden = true; // nada funciona até recarregar
  principal.replaceChildren(
    h(
      'div.cartao.centro',
      icone('alert-triangle'),
      h('p', e.message),
      h(
        'div.botoes',
        h('a.acao.sec', { href: VERSAO_ANTIGA }, 'Usar a versão antiga'),
        h(
          'button.acao',
          { type: 'button', onclick: () => (e.tipo === 'acesso' ? tentarSair() : location.reload()) },
          e.tipo === 'acesso' ? 'Entrar com outra conta' : 'Tentar de novo',
        ),
      ),
    ),
  );
}
ouvir(() => {
  pintarConexao();
  atual?.dados();
});
ouvirFotos(() => {
  const n = fotosAtrasadas();
  mostrar(fotos, n > 0);
  redesenhar(fotos, icone('photo-up'), h('span', plural(n, 'foto aguardando envio', 'fotos aguardando envio')));
});
addEventListener('online', () => {
  falhas = 0;
  carregar();
});
addEventListener('offline', () => {
  carregar(); // falha na hora e o topo já passa a dizer "Sem conexão"
});
let escondidaEm = 0;
document.addEventListener('visibilitychange', () => {
  if (document.hidden) escondidaEm = Date.now();
  else if (Date.now() - escondidaEm > 5000) carregar();
});
addEventListener('beforeunload', (e) => {
  if (fotosNaFila() && !android) e.preventDefault();
}); // no computador, avisa antes de fechar com foto por enviar (no PDA a foto fica guardada)

// ---------- entrada ----------
const entrada = $('#entrada'),
  formulario = $('#entrada form'),
  aviso = $('#entrada-aviso');
function pedirEntrada(texto = '') {
  aviso.textContent = texto;
  if (!entrada.hidden) return;
  entrada.hidden = false;
  entrada.showModal(); // por cima de qualquer janela aberta, que continua embaixo com o que foi digitado
  $('#email').focus();
}
function fecharEntrada() {
  entrada.hidden = true;
  if (entrada.open) entrada.close();
}
entrada.addEventListener('cancel', (e) => e.preventDefault());
entrada.addEventListener('close', () => {
  if (!entrada.hidden) entrada.showModal(); // Esc ou Voltar não dispensam a entrada
});
quandoPerderSessao(() => pedirEntrada('Sua sessão terminou. Entre de novo: o que você estava fazendo continua aqui.'));
formulario.addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const email = $('#email').value.trim(),
    senha = $('#senha').value,
    b = formulario.querySelector('button');
  if (!email || !senha) {
    aviso.textContent = 'Preencha e-mail e senha.';
    return;
  }
  b.disabled = true;
  aviso.textContent = 'Entrando…';
  try {
    await entrar(email, senha);
    $('#senha').value = '';
    aviso.textContent = '';
    fecharEntrada();
    estado.falha = null;
    dispatchEvent(new Event('online')); /* retoma na hora o que ficou esperando */
  } catch (e) {
    aviso.textContent = explicar(e);
    aviso.scrollIntoView({ block: 'nearest' });
    $('#senha').select();
  } finally {
    b.disabled = false;
  }
});
async function tentarSair() {
  const n = fotosNaFila(),
    perdidas = fotosSoNaMemoria(),
    duvidosas = (await operacoesGuardadas()).length,
    textos = [
      duvidosas > 0 &&
        `${duvidosas === 1 ? 'Há 1 registro' : `Há ${duvidosas} registros`} sem confirmação do servidor. Espere a internet voltar antes de sair; se sair agora, só esta mesma conta consegue terminar.`,
      perdidas > 0 &&
        `${perdidas === 1 ? '1 foto não coube' : `${perdidas} fotos não couberam`} na memória do aparelho e ${perdidas === 1 ? 'será perdida' : 'serão perdidas'} se você sair agora.`,
      n > perdidas &&
        `Ainda ${n - perdidas === 1 ? 'há 1 foto' : `há ${n - perdidas} fotos`} sem enviar. ${n - perdidas === 1 ? 'Ela fica guardada' : 'Elas ficam guardadas'} neste aparelho e ${n - perdidas === 1 ? 'sobe' : 'sobem'} quando alguém entrar de novo.`,
    ].filter(Boolean);
  if (
    await perguntar(
      'Sair deste aparelho?',
      textos.join(' ') || 'Será preciso digitar e-mail e senha para voltar.',
      'Sair',
    )
  ) {
    await sair();
    location.replace(location.pathname);
  }
}
$('#sair').addEventListener('click', tentarSair);

/** Com a tela parada, traz as outras telas: elas abrem na hora e são sempre da mesma versão desta página. */
async function carregarTelas() {
  for (const n of ['encomendas', 'moradores', 'avisos', 'relatorios']) await DEPOIS[n]();
  await import('./importar.js');
}

// ---------- começo ----------
let comecou = false;
ouvir(() => {
  if (comecou || !estado.pronto) return;
  comecou = true;
  ligarFila();
  receber.recuperar();
  baixa.recuperar();
  const folga = window.requestIdleCallback || ((f) => setTimeout(f, 800));
  folga(() => {
    aquecer();
    carregarTelas().catch(() => {});
  });
});
abrirTela();
pintarConexao();
carregar();
