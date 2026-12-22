// Gaveta do aparelho (IndexedDB): fotos esperando envio e gravações ainda sem confirmação. Sobrevive a fechar a página.
// Só ficam aqui até o servidor confirmar; cada foto é apagada do aparelho assim que sobe.
import { rpc, enviarFoto, temSessao, usuario } from './servidor.js';
import { mensagem } from './tela.js';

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
export const guardarOperacao = (o) =>
  na('operacoes', 'readwrite', (l) => l.put({ ...o, conta: usuario() })).catch(() => {}); // sem gaveta (aba anônima), segue só na memória
const esquecerOperacao = (id) => na('operacoes', 'readwrite', (l) => l.delete(id)).catch(() => {});
/** As que esta conta deixou: quem termina uma gravação é sempre quem começou. */
export const operacoesGuardadas = async () =>
  (await na('operacoes', 'readonly', (l) => l.getAll()).catch(() => [])).filter(
    (o) => !o.conta || o.conta === usuario(),
  );

// ---------- fila de fotos ----------
// pronta = o servidor já confirmou a operação; antes disso a foto só espera.
const ouvintes = new Set(),
  memoria = new Map();
export const ouvirFotos = (fn) => {
  ouvintes.add(fn);
};
let faltam = 0,
  atrasadas = 0,
  avisado = false;
export const fotosNaFila = () => faltam; // atrasadas = as que não subiram logo: só essas viram aviso na tela
export const fotosAtrasadas = () => atrasadas;
export const fotosSoNaMemoria = () => memoria.size;
async function todas() {
  const v = await na('fotos', 'readonly', (l) => l.getAll()).catch(() => []); // o que está na memória é mais novo que o da gaveta
  return [...v.filter((f) => !memoria.has(f.chave)), ...memoria.values()].sort((a, b) => a.criada - b.criada);
}
async function contar() {
  const v = (await todas()).filter((f) => f.pronta);
  const tarde = v.filter((f) => falhas || Date.now() - f.criada > 12_000);
  faltam = v.length;
  atrasadas = tarde.length;
  const risco = tarde.some((f) => memoria.has(f.chave));
  if (risco && !avisado)
    mensagem('Este aparelho não conseguiu guardar as fotos. Não feche esta página até elas subirem.', 'aviso', {
      chave: 'espaco',
    });
  avisado = risco;
  ouvintes.forEach((fn) => fn());
}
const pasta = (tipo) => (tipo === 'baixa' ? 'retirada' : 'recebimento');

/** Guarda a foto no aparelho antes de qualquer envio. */
export async function guardarFoto({ operacao, tipo, versao = 1, blob, pronta = false }) {
  const f = { chave: `${operacao}-${versao}`, operacao, tipo, versao, blob, pronta, criada: Date.now(), tentativas: 0 };
  try {
    await na('fotos', 'readwrite', (l) => l.put(f));
  } catch {
    memoria.set(f.chave, f); // aparelho sem espaço ou aba anônima
  }
  if (pronta) {
    await contar();
    enviarFotos();
    setTimeout(contar, 13_000);
  }
}
/** A foto que ficou no aparelho para uma operação ainda sem confirmação. */
export const fotoGuardada = async (operacao) => (await todas()).find((f) => f.operacao === operacao)?.blob || null;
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
    const proxima = async () =>
      (await todas()).filter((x) => x.pronta && !tentadas.has(x.chave)).sort((a, b) => a.tentativas - b.tentativas)[0]; // a que falha sempre não segura as outras
    while (!falhou && (f = await proxima())) {
      tentadas.add(f.chave);
      try {
        await enviarFoto(`${pasta(f.tipo)}/${f.operacao}${f.versao > 1 ? '-' + f.versao : ''}.jpg`, f.blob);
        const r = await rpc('v2_anexar_foto', { p_operacao_id: f.operacao, p_versao: f.versao });
        if (r === 'foto_nao_chegou') throw new Error(r);
        await apagar(f.chave);
        await contar();
        subiram.forEach((fn) => fn(f));
      } catch (e) {
        falhou = e.tipo === 'sessao' || e.tipo === 'rede'; // sem rede, nem tenta as outras agora
        f.tentativas++;
        if (memoria.has(f.chave)) memoria.set(f.chave, f);
        else await na('fotos', 'readwrite', (l) => l.put(f)).catch(() => {});
      }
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
