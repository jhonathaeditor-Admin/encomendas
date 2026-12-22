// O que as telas mostram: moradores ativos, encomendas pendentes, contagens e avisos. Fica só na memória do aparelho.
import { rpc, manterSessao } from './servidor.js';
import { preparar, rastreioLimpo } from './achar.js';
import { acertarRelogio, dias, agora } from './tela.js';

export const estado = {
  pronto: false,
  papel: 'portaria',
  moradores: [],
  pendentes: [],
  contagens: {},
  avisos: {},
  falha: null,
};
let avisosEm = 0,
  chegouEm = -1e9,
  marca = null,
  desde = null,
  moradorPorId = new Map(),
  emAndamento = null;
const mudancas = [],
  ouvintes = new Set();
export const ouvir = (fn) => {
  ouvintes.add(fn);
};
const contar = () => ouvintes.forEach((fn) => fn());
export const gestao = () => estado.papel === 'gestao';
export const moradorDe = (id) => moradorPorId.get(id);

const comUnidade = (e) => preparar(e); // a encomenda já vem do banco com nome, apartamento e bloco, mesmo de morador arquivado
function encaixar(lista, e) {
  const i = lista.findIndex((x) => x.id === e.id);
  if (e.excluida || e.status === 'retirada') {
    if (i >= 0) lista.splice(i, 1);
  } else if (i >= 0) lista[i] = comUnidade({ aviso: lista[i].aviso, ...e });
  else lista.unshift(comUnidade(e));
}
const maisNova = (x, y) => (x.recebida_em < y.recebida_em ? 1 : x.recebida_em > y.recebida_em ? -1 : 0);

function receberCarga(r, inicio) {
  chegouEm = performance.now();
  acertarRelogio(r.agora);
  desde = r.agora;
  estado.falha = null;
  if (r.avisos && inicio >= avisosEm) estado.avisos = r.avisos; // um pedido que saiu antes do "Parar" não traz o envio de volta
  estado.papel = r.papel || estado.papel; // pode ter entrado outra conta neste aparelho
  if (r.igual) return true;
  marca = r.marca;
  estado.contagens = r.contagens;
  if (r.mexidas) {
    const saem = new Set(r.mexidas);
    estado.pendentes = [...estado.pendentes.filter((e) => !saem.has(e.id)), ...r.pendentes.map(comUnidade)].sort(
      maisNova,
    );
  } // veio só o que mudou
  else {
    estado.moradores = r.moradores.map(([id, nome, apartamento, bloco, temFone]) =>
      preparar({ id, nome, apartamento, bloco, temFone }),
    );
    moradorPorId = new Map(estado.moradores.map((m) => [m.id, m]));
    estado.pendentes = r.pendentes.map(comUnidade);
  }
  const confere =
    !r.mexidas || (estado.pendentes.length === r.totais.pendentes && estado.moradores.length === r.totais.moradores);
  for (const m of mudancas) if (m.em > inicio) encaixar(estado.pendentes, m.e); // o pedido saiu antes desta gravação terminar: a gravação vale mais
  while (mudancas.length && mudancas[0].em < inicio - 60_000) mudancas.shift();
  estado.pronto = true;
  return confere;
}

/** Há quantos milissegundos o servidor respondeu pela última vez. */
export const idade = () => performance.now() - chegouEm;
/** Busca o que mudou. Chamadas ao mesmo tempo viram uma só; com `tudo`, nunca vale um pedido que saiu antes da gravação que acabou de acontecer. */
export function atualizar({ tudo = false } = {}) {
  if (tudo && emAndamento) return emAndamento.catch(() => {}).then(() => atualizar({ tudo }));
  return (emAndamento ??= (async () => {
    const inicio = performance.now();
    try {
      if (
        !receberCarga(
          await (tudo || !estado.pronto ? rpc('v2_abrir') : rpc('v2_atualizar', { p_marca: marca, p_desde: desde })),
          inicio,
        )
      ) {
        const outro = performance.now();
        receberCarga(await rpc('v2_abrir'), outro);
      } // os totais não bateram: busca tudo
      manterSessao();
    } catch (e) {
      estado.falha = e;
      if (!estado.pronto) throw e;
    } finally {
      emAndamento = null;
      contar();
    }
  })());
}
/** A busca não achou nada: pode ter sido cadastrado ou registrado agora em outro aparelho. Pergunta ao servidor uma vez por texto e devolve a mesma lista. */
let aProcurar,
  procurado = '';
export function ouProcurar(lista, texto) {
  clearTimeout(aProcurar);
  if (!lista.length && estado.pronto && texto !== procurado)
    aProcurar = setTimeout(
      () => {
        procurado = texto;
        atualizar().catch(() => {});
      },
      Math.max(0, 4000 - idade()),
    );
  return lista;
}
/** Aplica na hora o resultado de uma gravação já confirmada pelo servidor; as contagens vêm logo depois. */
let depois;
export function mudou(e) {
  if (e?.id) {
    mudancas.push({ em: performance.now(), e });
    encaixar(estado.pendentes, e);
    contar();
  }
  clearTimeout(depois);
  depois = setTimeout(() => atualizar().catch(() => {}), 2500);
}
export function avisosMudaram(a) {
  if (a) {
    estado.avisos = a;
    avisosEm = performance.now();
    contar();
  }
}

// ---------- perguntas frequentes das telas ----------
export const pendentesDa = (x, menos) =>
  estado.pendentes.filter((e) => e.id !== menos && x && e.a === x.a && e.b === x.b);
export const comRastreio = (t) => {
  const r = rastreioLimpo(t);
  return r.length >= 8 ? estado.pendentes.find((e) => rastreioLimpo(e.rastreio) === r) : null;
};
export const falta = {
  avisar: (e) => e.status === 'recebida',
  imprimir: (e) => !e.impresso,
  retirarHa7: (e) => dias(e.recebida_em) >= 7,
};
export const temFone = (e) => !e.sem_fone;
export const recemRecebida = (e) => agora() - Date.parse(e.recebida_em) < 6e5;
