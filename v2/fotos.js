// Gaveta do aparelho (IndexedDB): fotos esperando envio e gravações ainda sem confirmação. Sobrevive a fechar a página.
// Só ficam aqui até o servidor confirmar; cada foto é apagada do aparelho assim que sobe.
import { rpc, enviarFoto, semResposta, temSessao } from './servidor.js';

let base;
const abrir = () =>
  (base ??= new Promise((ok, erro) => {
    const p = indexedDB.open('central-v2', 1);
    p.onupgradeneeded = () => {
      p.result.createObjectStore('fotos', { keyPath: 'chave' });
      p.result.createObjectStore('operacoes', { keyPath: 'id' });
    };
    p.onsuccess = () => ok(p.result);
    p.onerror = () => erro(p.error);
  }).catch((e) => {
    base = null;
    throw e;
  }));
async function na(loja, modo, fn) {
  const b = await abrir();
  return new Promise((ok, erro) => {
    const t = b.transaction(loja, modo),
      r = fn(t.objectStore(loja));
    t.oncomplete = () => ok(r?.result);
    t.onerror = t.onabort = () => erro(t.error);
  });
}

// ---------- gravações sem confirmação ----------
export const guardarOperacao = (o) => na('operacoes', 'readwrite', (l) => l.put(o)).catch(() => {}); // sem gaveta (aba anônima), segue só na memória
const esquecerOperacao = (id) => na('operacoes', 'readwrite', (l) => l.delete(id)).catch(() => {});
export const operacoesGuardadas = () => na('operacoes', 'readonly', (l) => l.getAll()).catch(() => []);

// ---------- fila de fotos ----------
// pronta = o servidor já confirmou a operação; antes disso a foto só espera.
const ouvintes = new Set(),
  memoria = new Map();
export const ouvirFotos = (fn) => {
  ouvintes.add(fn);
};
let faltam = 0,
  atrasadas = 0;
export const fotosNaFila = () => faltam; // atrasadas = as que não subiram logo: só essas viram aviso na tela
export const fotosAtrasadas = () => atrasadas;
async function todas() {
  const v = await na('fotos', 'readonly', (l) => l.getAll()).catch(() => []),
    k = new Set(v.map((f) => f.chave));
  return [...v, ...[...memoria.values()].filter((f) => !k.has(f.chave))].sort((a, b) => a.criada - b.criada);
}
async function contar() {
  const v = (await todas()).filter((f) => f.pronta);
  faltam = v.length;
  atrasadas = v.filter((f) => falhas || Date.now() - f.criada > 12_000).length;
  ouvintes.forEach((fn) => fn());
}
const pasta = (tipo) => (tipo === 'baixa' ? 'retirada' : 'recebimento');

/** Guarda a foto no aparelho antes de qualquer envio. */
export async function guardarFoto({ operacao, tipo, versao = 1, blob, pronta = false }) {
  const f = { chave: `${operacao}-${versao}`, operacao, tipo, versao, blob, pronta, criada: Date.now(), tentativas: 0 };
  try {
    await na('fotos', 'readwrite', (l) => l.put(f));
  } catch {
    memoria.set(f.chave, f);
  }
  if (pronta) {
    await contar();
    enviarFotos();
    setTimeout(contar, 13_000);
  }
}
/** A operação foi confirmada: a foto dela pode subir. */
async function liberarFoto(operacao) {
  for (const f of await todas())
    if (f.operacao === operacao && !f.pronta) {
      f.pronta = true;
      if (memoria.has(f.chave)) memoria.set(f.chave, f);
      else await na('fotos', 'readwrite', (l) => l.put(f)).catch(() => memoria.set(f.chave, f));
    }
  await contar();
  enviarFotos();
  setTimeout(contar, 13_000);
}
/** O que uma caixa ou baixa guarda no aparelho entra em fila (x.noAparelho): nada é apagado antes de terminar de entrar. */
export const guardarNoAparelho = (x, fn) => (x.noAparelho = Promise.resolve(x.noAparelho).then(fn));
/** Fim da operação: a foto fica e sobe (fica = true) ou tudo é jogado fora. */
export function encerrarOperacao(x, fica) {
  const { op } = x;
  return guardarNoAparelho(x, async () => {
    await (fica ? liberarFoto(op) : descartarFotos(op));
    await esquecerOperacao(op);
  });
}
async function apagar(chave) {
  memoria.delete(chave);
  await na('fotos', 'readwrite', (l) => l.delete(chave)).catch(() => {});
}
async function descartarFotos(operacao) {
  for (const f of await todas()) if (f.operacao === operacao) await apagar(f.chave);
  await contar();
}

let enviando = false,
  relogio = 0,
  falhas = 0;
/** Envia o que estiver pronto, uma por vez e em uma só aba. Falhou? Tenta de novo sozinha, espaçando as tentativas. */
export async function enviarFotos() {
  if (enviando || !temSessao()) return;
  enviando = true;
  clearTimeout(relogio);
  let falhou = false;
  const trabalho = async (trava) => {
    if (trava === null) return;
    const tentadas = new Set();
    let f;
    while (!falhou && (f = (await todas()).find((x) => x.pronta && !tentadas.has(x.chave)))) {
      tentadas.add(f.chave);
      try {
        await enviarFoto(`${pasta(f.tipo)}/${f.operacao}${f.versao > 1 ? '-' + f.versao : ''}.jpg`, f.blob);
        const r = await rpc('v2_anexar_foto', { p_operacao_id: f.operacao, p_versao: f.versao });
        if (r === 'foto_nao_chegou') throw new Error(r);
        await apagar(f.chave);
        await contar();
        subiram.forEach((fn) => fn(f));
      } catch (e) {
        falhou = e.tipo === 'sessao' || semResposta(e);
      } // sem rede, nem tenta as outras agora
    }
  };
  try {
    if (navigator.locks) await navigator.locks.request('central-v2-fotos', { ifAvailable: true }, trabalho);
    else await trabalho();
  } finally {
    enviando = false;
  }
  if (falhou || (await todas()).some((f) => f.pronta))
    relogio = setTimeout(enviarFotos, Math.min(60_000, 4000 * 2 ** Math.min(4, falhas++)));
  else falhas = 0;
  await contar();
}
const subiram = new Set();
export const quandoFotoSubir = (fn) => {
  subiram.add(fn);
};
export function ligarFila() {
  contar().then(() => faltam && enviarFotos());
  addEventListener('online', () => {
    falhas = 0;
    enviarFotos();
  });
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && faltam) enviarFotos();
  });
  navigator.storage?.persist?.().catch(() => {});
}
