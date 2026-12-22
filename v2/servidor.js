// Conversa com o Supabase: sessão, funções do banco, fotos e funções de servidor.
// Toda chamada tem prazo; toda gravação leva o número da operação, então repetir nunca grava duas vezes.
import { PROJETO, CHAVE } from './config.js';

const GUARDA = `sb-${new URL(PROJETO).hostname.split('.')[0]}-auth-token`; // a mesma gaveta da página atual: quem já entrou continua dentro
const dormir = (ms) => new Promise((r) => setTimeout(r, ms));
const SEM_RESPOSTA = 'O servidor não respondeu. Verifique a internet.';

/** tipo: rede (sem resposta: a gravação pode ou não ter acontecido), servidor (ocupado), sessao, acesso, versao, recusado */
export class Falha extends Error {
  constructor(tipo, texto) {
    super(texto);
    this.tipo = tipo;
  }
}
export const semResposta = (e) => e?.tipo === 'rede' || e?.tipo === 'servidor';
/** Mensagem para o porteiro, sem termos técnicos. */
export const explicar = (e) => (e instanceof Falha ? e.message : 'Algo não saiu como esperado. Tente de novo.');

async function pedir(url, opcoes, prazo) {
  const c = new AbortController(),
    t = setTimeout(() => c.abort(), prazo);
  try {
    const r = await fetch(url, { cache: 'no-store', ...opcoes, signal: c.signal });
    return { status: r.status, corpo: opcoes.binario && r.ok ? await r.blob() : await r.text() };
  } catch {
    throw new Falha('rede', navigator.onLine === false ? 'Sem internet.' : SEM_RESPOSTA);
  } finally {
    clearTimeout(t);
  }
}

// ---------- sessão ----------
// A biblioteca do Supabase só é baixada quando faz falta (entrar, renovar, sair); ela continua sendo a única a gravar a sessão.
let cliente;
/** Rede da biblioteca de login com prazo: sem isto, um pedido de renovação sem resposta seguraria todas as gravações. */
const comPrazo = (u, o) => {
  const c = new AbortController(),
    t = setTimeout(() => c.abort(), 10_000);
  return fetch(u, { ...o, signal: c.signal }).finally(() => clearTimeout(t));
};
const auth = async () =>
  (cliente ??= import('./libs/supabase.js')
    .then(({ createClient }) =>
      createClient(PROJETO, CHAVE, {
        auth: { autoRefreshToken: false, detectSessionInUrl: false },
        global: { fetch: comPrazo },
      }),
    )
    .catch(() => {
      cliente = null;
      throw new Falha('rede', 'Sem internet.');
    })).then((c) => c.auth);
function guardada() {
  try {
    return JSON.parse(localStorage.getItem(GUARDA));
  } catch {
    return null;
  }
}
export const temSessao = () => !!guardada()?.refresh_token;
export const usuario = () => guardada()?.user?.id || null;

let renovando = null;
function renovar() {
  return (renovando ??= (async () => {
    const { data, error } = await (await auth()).refreshSession();
    if (data?.session) return data.session.access_token;
    if (error && (error.name === 'AuthRetryableFetchError' || !error.status || error.status >= 500))
      throw new Falha('rede', SEM_RESPOSTA);
    throw new Falha('sessao', 'Sua sessão terminou. Entre de novo para continuar.');
  })().finally(() => {
    renovando = null;
  }));
}
async function chave() {
  const s = guardada();
  if (!s?.refresh_token) throw new Falha('sessao', 'Entre para continuar.');
  if (s.expires_at * 1000 - Date.now() > 60_000) return s.access_token;
  return Promise.race([
    renovar(),
    dormir(8000).then(() => {
      throw new Falha('rede', SEM_RESPOSTA);
    }),
  ]);
}
/** Renova com folga, em segundo plano, para nenhuma gravação ter que esperar por isso. */
export function manterSessao() {
  const s = guardada();
  if (s?.refresh_token && s.expires_at * 1000 - Date.now() < 600_000) renovar().catch(() => {});
}

export async function entrar(email, senha) {
  const { error } = await (await auth()).signInWithPassword({ email, password: senha });
  if (!error) return;
  if (error.name === 'AuthRetryableFetchError' || !error.status || error.status >= 500)
    throw new Falha('rede', 'Sem conexão com o servidor. Tente de novo.');
  if (error.status === 429)
    throw new Falha('recusado', 'Muitas tentativas seguidas. Espere um minuto e tente de novo.');
  throw new Falha('acesso', 'E-mail ou senha inválidos.');
}
/** Sai só deste aparelho; funciona sem internet. */
export async function sair() {
  try {
    await Promise.race([auth().then((a) => a.signOut({ scope: 'local' })), dormir(3000)]);
  } catch {
    /* sem rede: a sessão sai do aparelho do mesmo jeito */
  }
  localStorage.removeItem(GUARDA);
}

let aoPerderSessao = () => {};
export const quandoPerderSessao = (fn) => {
  aoPerderSessao = fn;
};
async function comSessao(url, opcoes, prazo, ehFuncao = false) {
  const vai = async (t) =>
    pedir(url, { ...opcoes, headers: { apikey: CHAVE, authorization: `Bearer ${t}`, ...opcoes.headers } }, prazo);
  try {
    let r = await vai(await chave());
    if (r.status === 401) r = await vai(await renovar());
    if (r.status === 401 && ehFuncao) throw new Falha('versao', 'O servidor não aceitou o pedido.'); // a sessão acabou de ser renovada: quem recusa é a função
    if (r.status === 401) throw new Falha('sessao', 'Sua sessão terminou. Entre de novo para continuar.');
    return r;
  } catch (e) {
    if (e.tipo === 'sessao') aoPerderSessao();
    throw e;
  }
}
const lerJson = (t) => {
  try {
    return JSON.parse(t);
  } catch {
    return null;
  }
};

// ---------- funções do banco ----------
async function umaVez(nome, args, prazo) {
  const r = await comSessao(
      `${PROJETO}/rest/v1/rpc/${nome}`,
      { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(args) },
      prazo,
    ),
    d = r.corpo ? lerJson(r.corpo) : null;
  if (r.status < 300) return d;
  if (r.status === 404 && d?.code === 'PGRST202')
    throw new Falha('versao', 'A versão nova ainda não foi ligada no banco.');
  if (d?.code === '42501' || r.status === 403)
    throw new Falha(
      'acesso',
      /^[A-ZÀ-Ú]/.test(d?.message || '') && !/permission denied/i.test(d.message)
        ? d.message
        : 'Esta conta não pode fazer isso.',
    );
  if (r.status >= 500 || r.status === 408 || r.status === 429 || ['57014', '55P03', '40001', '40P01'].includes(d?.code))
    throw new Falha('servidor', 'O servidor está ocupado. Tente de novo.');
  throw new Falha('recusado', ['P0001', '22023'].includes(d?.code) ? d.message : 'O servidor recusou o pedido.');
}
/** Leitura: 2 tentativas. Gravação (sempre com número de operação): 3 tentativas de 8 s, avisando a cada repetição. */
export async function rpc(nome, args = {}, { prazo = 10_000, tentativas = 2, aoRepetir } = {}) {
  for (let n = 1; ; n++)
    try {
      return await umaVez(nome, args, prazo);
    } catch (e) {
      if (!semResposta(e) || n >= tentativas || navigator.onLine === false) throw e;
      aoRepetir?.(n);
      await dormir(n * 600);
    }
}
export const gravar = (nome, args, aoRepetir) => rpc(nome, args, { prazo: 8000, tentativas: 3, aoRepetir });

// ---------- fotos (balde privado "comprovantes") ----------
export async function enviarFoto(caminho, blob) {
  const r = await comSessao(
      `${PROJETO}/storage/v1/object/comprovantes/${caminho}`,
      {
        method: 'POST',
        headers: { 'content-type': 'image/jpeg', 'x-upsert': 'false', 'cache-control': 'max-age=3600' },
        body: blob,
      },
      45_000,
    ),
    d = lerJson(r.corpo);
  if (r.status < 300 || r.status === 409 || d?.statusCode === '409' || d?.error === 'Duplicate') return; // já estava lá: uma tentativa anterior chegou
  throw new Falha(r.status >= 500 || r.status === 429 ? 'servidor' : 'recusado', 'O servidor não aceitou a foto.');
}
/** Baixa a foto com a sessão da pessoa, sem criar link que possa ser repassado. Aceita os endereços completos dos registros antigos. */
export async function baixarFoto(guardado) {
  const caminho = /^https?:/.test(guardado)
    ? decodeURIComponent(guardado.split('/comprovantes/')[1]?.split('?')[0] || '')
    : guardado;
  if (!caminho) throw new Falha('recusado', 'Não encontrei esta foto.');
  const r = await comSessao(
    `${PROJETO}/storage/v1/object/authenticated/comprovantes/${caminho.split('/').map(encodeURIComponent).join('/')}`,
    { method: 'GET', binario: true }, // sem cache: a foto não fica no disco de um aparelho compartilhado
    30_000,
  );
  if (r.status >= 300) throw new Falha('recusado', 'Não encontrei esta foto.');
  return r.corpo;
}

// ---------- funções de servidor ----------
export async function funcao(nome, corpo, prazo = 15_000) {
  const r = await comSessao(
      `${PROJETO}/functions/v1/${nome}`,
      { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(corpo) },
      prazo,
      true,
    ),
    d = lerJson(r.corpo);
  if (r.status === 404) throw new Falha('versao', 'Esta função ainda não foi ligada no servidor.');
  if (r.status >= 300)
    throw new Falha(r.status >= 500 ? 'servidor' : 'recusado', d?.erro || 'O servidor não conseguiu atender.');
  return d;
}
