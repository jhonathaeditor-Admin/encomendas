// Início: as duas tarefas do dia na frente; os números ficam menores, embaixo, e abrem a lista correspondente.
import { h, icone, redesenhar } from './tela.js';
import { estado, falta } from './estado.js';
import { ir } from './rotas.js';
import { cartaoAvisos } from './avisar.js';

const NUMEROS = [
  // [filtro em Encomendas, texto, ícone, cor (as mesmas da página atual), conta]
  ['pendentes', 'Pendentes', 'package', '', () => estado.pendentes.length],
  ['falta_avisar', 'Falta avisar', 'bell', 'vermelho', () => estado.pendentes.filter(falta.avisar).length],
  ['avisado', 'Já avisadas', 'bell-ringing', 'azul', () => estado.pendentes.filter((e) => !falta.avisar(e)).length],
  [
    'atrasadas',
    'Há mais de 7 dias',
    'clock-exclamation',
    'vermelho',
    () => estado.pendentes.filter(falta.retirarHa7).length,
  ],
  ['recebidas_hoje', 'Recebidas hoje', 'inbox', 'azul', () => estado.contagens.recebidas_hoje],
  ['retiradas_hoje', 'Retiradas hoje', 'circle-check', 'verde', () => estado.contagens.retiradas_hoje],
  ['recebidas_mes', 'Recebidas no mês', 'calendar', '', () => estado.contagens.recebidas_mes],
];
const SO_SE_HOUVER = [
  ['falta_imprimir', 'Falta imprimir', 'printer', 'vermelho', () => estado.pendentes.filter(falta.imprimir).length],
  ['sem_comprovante', 'Baixas sem foto (30 dias)', 'camera-off', 'vermelho', () => estado.contagens.sem_comprovante],
];
const avisos = cartaoAvisos(),
  numeros = h('div.numeros'),
  data = h('p.suave');
const numero = ([filtro, texto, ic, cor, conta]) => {
  const n = estado.pronto ? conta() : null,
    alerta = cor === 'vermelho'; // zero não é problema: só fica vermelho quando há o que resolver
  return h(
    'button.numero' + (cor && (n || !alerta) ? '.' + cor : ''),
    { type: 'button', dados: { filtro }, onclick: () => ir('encomendas', { filtro, limpa: true }) },
    h('b', n == null ? '…' : n.toLocaleString('pt-BR')),
    h('span', icone(ic), texto),
  );
};
function pintar() {
  data.textContent = new Date().toLocaleDateString('pt-BR', { weekday: 'long', day: '2-digit', month: 'long' });
  redesenhar(numeros, NUMEROS.map(numero), SO_SE_HOUVER.filter((x) => estado.pronto && x[4]()).map(numero));
  avisos.pintar();
}
const tela = document.querySelector('#tela-inicio'); // os dois botões já vêm prontos no index.html, para aparecerem antes de tudo
tela.append(avisos.raiz, h('div.titulo-numeros', h('h2', 'Resumo'), data), numeros);
export default { tela, titulo: 'Início', abrir: pintar, fechar() {}, dados: pintar };
