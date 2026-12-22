// Liga tudo: entrada, menu, conexão e atualização das telas.
import { h, icone, mostrar, mensagem, perguntar, plural, android, redesenhar } from './tela.js';
import { estado, ouvir, atualizar } from './estado.js';
import { temSessao, entrar, sair, quandoPerderSessao, explicar } from './servidor.js';
import { ligarFila, ouvirFotos, fotosNaFila, fotosAtrasadas } from './fotos.js';
import { quandoTrocar, rota, ir } from './rotas.js';
import { acordarEnvio, andamento } from './avisar.js';
import { aquecer } from './camera.js';
import inicio from './inicio.js';
import receber from './receber.js';
import baixa from './baixa.js';

const $ = (s) => document.querySelector(s),
  principal = $('main');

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
        mensagem('Não consegui abrir esta tela. Verifique a internet.', 'erro', {
          chave: 'tela',
          rotulo: 'Tentar de novo',
          acao: abrirTela,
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
  if (atual) atual.tela.hidden = true;
  atual = t;
  if (!t.tela.isConnected) principal.append(t.tela);
  t.tela.hidden = false;
  scrollTo(0, 0);
  document.body.dataset.tela = nome;
  document.title = `${t.titulo} · Central de Encomendas`;
  for (const b of document.querySelectorAll('nav a')) {
    const minha = b.hash === '#' + nome || (b.hash === '#mais' && ['avisos', 'moradores', 'relatorios'].includes(nome));
    if (minha) b.setAttribute('aria-current', 'page');
    else b.removeAttribute('aria-current');
  }
  t.abrir(dados);
}
quandoTrocar(abrirTela);
addEventListener('popstate', () => {
  if (!document.querySelector('dialog[open]') && atual !== PRONTAS[rota().nome]) abrirTela();
});
document.addEventListener('click', (e) => {
  const a = e.target.closest('a[href^="#"]');
  if (!a || e.ctrlKey || e.metaKey) return;
  e.preventDefault();
  if (a.hash.slice(1) !== rota().nome) ir(a.hash.slice(1));
  else scrollTo({ top: 0, behavior: 'smooth' });
});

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
      { href: '../' },
      icone('arrow-back-up'),
      h('span', h('b', 'Versão antiga'), h('small', 'Os dados são os mesmos nas duas')),
      icone('chevron-right'),
    ),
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
function pintarConexao() {
  const f = estado.falha;
  $('#situacao').textContent = f ? 'Sem conexão' : estado.pronto ? 'Conectado' : 'Conectando…';
  document.body.classList.toggle('sem-conexao', !!f);
  $('#papel').textContent = estado.pronto ? (estado.papel === 'gestao' ? 'Gestão' : 'Portaria') : '';
  mostrar(faixa, !!f && f.tipo !== 'sessao');
  if (f)
    redesenhar(
      faixa,
      icone('wifi-off'),
      h('span', estado.pronto ? 'Sem conexão. Tentando de novo…' : 'Não consegui carregar os dados. Tentando de novo…'),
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
    falhas = 0;
    $('#entrada').hidden = true;
    acordarEnvio().catch(() => {});
    return agendar();
  }
  if (e.tipo === 'sessao') return;
  if (!estado.pronto && ['versao', 'acesso'].includes(e.tipo)) return impedido(e);
  relogio = setTimeout(carregar, Math.min(30_000, 2000 * 2 ** Math.min(4, falhas++)));
}
const agendar = () => {
  clearTimeout(relogio);
  relogio = setTimeout(() => (document.hidden ? agendar() : carregar()), andamento() ? 10_000 : 60_000);
}; // com avisos saindo, acompanha mais de perto
function impedido(e) {
  principal.replaceChildren(
    h(
      'div.cartao.centro',
      icone('alert-triangle'),
      h('p', e.message),
      h(
        'div.botoes',
        h('a.acao.sec', { href: '../' }, 'Usar a versão antiga'),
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
  redesenhar(faixa, icone('wifi-off'), h('span', 'Sem internet neste aparelho.'));
  mostrar(faixa, true);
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
  if (entrada.hidden) {
    entrada.hidden = false;
    $('#email').focus();
  }
}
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
    entrada.hidden = true;
    estado.falha = null;
    dispatchEvent(new Event('online')); /* retoma na hora o que ficou esperando */
  } catch (e) {
    aviso.textContent = explicar(e);
    $('#senha').select();
  } finally {
    b.disabled = false;
  }
});
async function tentarSair() {
  const n = fotosNaFila(),
    texto = n
      ? `Ainda ${n === 1 ? 'há 1 foto' : `há ${n} fotos`} sem enviar. ${n === 1 ? 'Ela fica guardada' : 'Elas ficam guardadas'} neste aparelho e ${n === 1 ? 'sobe' : 'sobem'} quando alguém entrar de novo.`
      : 'Será preciso digitar e-mail e senha para voltar.';
  if (await perguntar('Sair deste aparelho?', texto, 'Sair')) {
    await sair();
    location.replace(location.pathname);
  }
}
$('#sair').addEventListener('click', tentarSair);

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
    import('./encomendas.js').catch(() => {});
  });
});
abrirTela();
pintarConexao();
carregar();
