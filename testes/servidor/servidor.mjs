// Simulador local do que a Central usa: site, bibliotecas, login, banco, fotos e funções.
// O banco é um Postgres de verdade (com as regras de acesso); IA e WhatsApp são simulados: nada sai daqui.
// Uso: node testes/servidor/servidor.mjs --banco antes --porta 8443
import http2 from 'node:http2';
import crypto from 'node:crypto';
import path from 'node:path';
import zlib from 'node:zlib';
import { readFileSync, existsSync, mkdirSync, statSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import os from 'node:os';
import { Banco, lit } from './pg.mjs';
import { montarSql, montarRpc, esquecerFuncoes, situacaoHttp } from './rest.mjs';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
export const SITE = 'jhonathaeditor-admin.github.io',
  CURTO = 'spaziomontero.github.io', // a pasta v2 publicada sozinha, na raiz de outro endereço
  API = 'chxrxujvahnjwpzzmxdg.supabase.co';
const SEGREDO = 'segredo-somente-do-teste-local',
  CHAVE_SERVICO = 'chave-de-servico-do-teste',
  CHAVE_NOVA = 'sb_secret_do_teste';
// Mediana e p95 (ms) vistos nos registros de produção; o simulador sorteia destes tempos, sempre na mesma sequência.
const TEMPOS = {
  token: [853, 1200],
  lista: [65, 616],
  inserir: [90, 402],
  alterar: [26, 65],
  foto: [164, 614],
  assinar: [40, 120],
  'ler-etiqueta': [2461, 3117],
  'disparar-whatsapp': [2445, 3268],
  'enviar-avisos': [60, 200],
};
const TIPOS = {
  html: 'text/html; charset=utf-8',
  js: 'text/javascript; charset=utf-8',
  mjs: 'text/javascript; charset=utf-8',
  css: 'text/css; charset=utf-8',
  json: 'application/json',
  woff2: 'font/woff2',
  svg: 'image/svg+xml',
  png: 'image/png',
  webmanifest: 'application/manifest+json',
  ico: 'image/x-icon',
};
const FOTO_EXEMPLO = Buffer.from(
  '/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAAQABABAREA/8QAFQABAQAAAAAAAAAAAAAAAAAAAAf/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/9oACAEBAAA/AJ//2Q==',
  'base64',
);
const espera = (ms) => new Promise((r) => setTimeout(r, ms));
const b64 = (o) => Buffer.from(typeof o === 'string' ? o : JSON.stringify(o)).toString('base64url');
const assinar = (c) => {
  const p = `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64(c)}`;
  return `${p}.${crypto.createHmac('sha256', SEGREDO).update(p).digest('base64url')}`;
};
const abrirJwt = (t) => {
  const p = (t || '').split('.');
  if (p.length !== 3 || crypto.createHmac('sha256', SEGREDO).update(`${p[0]}.${p[1]}`).digest('base64url') !== p[2])
    return null;
  const c = JSON.parse(Buffer.from(p[1], 'base64url'));
  return c.exp * 1000 > Date.now() ? c : null;
};

export async function iniciar({
  banco: nomeBanco = 'central',
  porta = 0,
  bibliotecas = path.join(RAIZ, 'v2/libs'),
  certificado = path.join(os.tmpdir(), 'central-teste-tls'),
} = {}) {
  if (!existsSync(path.join(certificado, 'c.pem'))) {
    mkdirSync(certificado, { recursive: true });
    execFileSync(
      'openssl',
      [
        'req',
        '-x509',
        '-newkey',
        'ec',
        '-pkeyopt',
        'ec_paramgen_curve:prime256v1',
        '-nodes',
        '-days',
        '30',
        '-subj',
        '/CN=teste-local',
        '-addext',
        `subjectAltName=DNS:${SITE},DNS:${CURTO},DNS:${API},DNS:cdn.jsdelivr.net,DNS:localhost`,
        '-keyout',
        path.join(certificado, 'k.pem'),
        '-out',
        path.join(certificado, 'c.pem'),
      ],
      { stdio: 'ignore' },
    );
  }
  const banco = new Banco({ banco: nomeBanco });
  await banco.pronto;
  // trabalhador: quantas vezes mais lento fica o processamento de imagem da versão 2 (o navegador só atrasa a página, não o trabalhador)
  const cfg = { tempos: true, falhas: [], ia: [], aceleracao: 1, semente: 7, trabalhador: 1 },
    registro = [],
    mensagens = [],
    sessoes = new Map(),
    arquivos = new Map(),
    assinados = new Map();
  let sorteios = {};
  const cacheArq = new Map();
  const tempo = (tipo) => {
    // log-normal ajustada à mediana e ao p95, com semente
    if (!cfg.tempos || !TEMPOS[tipo]) return 0;
    const n = (sorteios[tipo] = (sorteios[tipo] || 0) + 1);
    const h = crypto.createHash('md5').update(`${cfg.semente}|${tipo}|${n}`).digest(),
      u1 = (h.readUInt32BE(0) + 1) / 4294967297,
      u2 = h.readUInt32BE(4) / 4294967296;
    const z = Math.max(-2, Math.min(2.2, Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2))),
      [m, p95] = TEMPOS[tipo];
    return Math.round(m * Math.exp((z * Math.log(p95 / m)) / 1.645));
  };
  const quem = (req) => {
    const t = (req.headers.authorization || '').replace(/^Bearer /i, '');
    if (t === CHAVE_SERVICO || (!t && req.headers.apikey === CHAVE_NOVA))
      return { papel: 'service_role', claims: { role: 'service_role' } }; // a chave nova vai só em apikey, sem Authorization
    const c = abrirJwt(t);
    return c ? { papel: 'authenticated', claims: c } : { papel: 'anon', claims: { role: 'anon' } };
  };
  const usuarioJson = (u) => ({
    id: u.id,
    aud: 'authenticated',
    role: 'authenticated',
    email: u.email,
    email_confirmed_at: u.email_confirmed_at,
    app_metadata: { provider: 'email' },
    user_metadata: {},
    identities: [],
    created_at: u.created_at,
  });
  const novaSessao = (u) => {
    const sid = crypto.randomUUID(),
      exp = Math.floor(Date.now() / 1000) + 3600,
      rt = crypto.randomBytes(9).toString('base64url');
    sessoes.set(rt, { u, sid, viva: true });
    return {
      access_token: assinar({
        sub: u.id,
        email: u.email,
        role: 'authenticated',
        aud: 'authenticated',
        session_id: sid,
        exp,
        iat: exp - 3600,
      }),
      token_type: 'bearer',
      expires_in: 3600,
      expires_at: exp,
      refresh_token: rt,
      user: usuarioJson(u),
    };
  };

  const ctx = { cfg, registro, mensagens, banco, arquivos };
  async function api(req, u, corpo, r) {
    const p = u.pathname,
      m = req.method,
      eu = quem(req),
      js = (o, s = 200, h = {}) => ({
        s,
        h: { 'content-type': 'application/json; charset=utf-8', ...h },
        b: Buffer.from(o === null ? 'null' : typeof o === 'string' ? o : JSON.stringify(o)),
      });
    if (p === '/auth/v1/token') {
      r.tipo = 'token';
      const d = JSON.parse(corpo || '{}');
      if (u.searchParams.get('grant_type') === 'refresh_token') {
        const s = sessoes.get(d.refresh_token);
        return s?.viva
          ? js(novaSessao(s.u))
          : js(
              {
                code: 400,
                error_code: 'refresh_token_not_found',
                msg: 'Invalid Refresh Token: Refresh Token Not Found',
              },
              400,
            );
      }
      const [x] = await banco.sql(
        `select id,email,email_confirmed_at,created_at from auth.users where email=${lit(d.email)} and encrypted_password=extensions.crypt(${lit(d.password)},encrypted_password)`,
      );
      return x.linhas[0]
        ? js(novaSessao(x.linhas[0]))
        : js({ code: 400, error_code: 'invalid_credentials', msg: 'Invalid login credentials' }, 400);
    }
    if (p === '/auth/v1/user') {
      const s = [...sessoes.values()].find((x) => x.sid === eu.claims.session_id && x.viva);
      return s
        ? js(usuarioJson(s.u))
        : js(
            { code: 403, error_code: 'session_not_found', msg: 'Session from session_id claim in JWT does not exist' },
            403,
          );
    }
    if (p === '/auth/v1/logout') {
      const escopo = u.searchParams.get('scope') || 'global';
      for (const s of sessoes.values())
        if (s.u.id === eu.claims.sub && (escopo === 'global' || s.sid === eu.claims.session_id)) s.viva = false;
      return { s: 204, h: {}, b: null };
    }
    if (p.startsWith('/rest/v1/')) {
      const alvo = p.slice(9),
        t0 = performance.now();
      let sql;
      try {
        if (alvo.startsWith('rpc/')) {
          const f = alvo.slice(4);
          r.tipo = /registrar|baixa|desfazer|anexar|avis/.test(f) ? 'inserir' : 'lista';
          sql = await montarRpc(banco, f, corpo ? JSON.parse(corpo) : {});
        } else {
          r.tipo = { GET: 'lista', POST: 'inserir', PATCH: 'alterar', DELETE: 'alterar' }[m];
          sql = montarSql(m, alvo, u.searchParams, corpo ? JSON.parse(corpo) : null);
        }
        const res = await banco.comoUsuario(eu, sql);
        r.msBanco = performance.now() - t0;
        const l = res.at(-1).linhas[0],
          prefer = req.headers.prefer || '';
        if (alvo.startsWith('rpc/')) return l.r === null ? js(null) : js(l.r);
        if ((req.headers.accept || '').includes('vnd.pgrst.object')) {
          const a = JSON.parse(l.r);
          return a.length === 1
            ? js(a[0])
            : js(
                {
                  code: 'PGRST116',
                  details: `The result contains ${a.length} rows`,
                  hint: null,
                  message: 'Cannot coerce the result to a single JSON object',
                },
                406,
              );
        }
        if (m !== 'GET' && !prefer.includes('return=representation'))
          return { s: m === 'POST' ? 201 : 204, h: {}, b: null };
        return js(l.r, m === 'POST' ? 201 : 200, { 'content-range': l.n > 0 ? `0-${l.n - 1}/*` : '*/*' });
      } catch (e) {
        r.msBanco = performance.now() - t0;
        return js(
          { code: e.code || 'XX000', details: e.details ?? null, hint: e.hint ?? null, message: e.message },
          situacaoHttp(e, eu.papel),
        );
      }
    }
    if (p.startsWith('/storage/v1/object/')) {
      const alvo = decodeURIComponent(p.slice(19));
      let k;
      if (alvo.startsWith('sign/') && m === 'POST') {
        r.tipo = 'assinar';
        const [bucket, ...n] = alvo.slice(5).split('/');
        const res = await banco.comoUsuario(
          eu,
          `select 1 from storage.objects where bucket_id=${lit(bucket)} and name=${lit(n.join('/'))}`,
        );
        if (!res[0].linhas.length)
          return js({ statusCode: '404', error: 'not_found', message: 'Object not found' }, 400);
        const tk = crypto.randomBytes(8).toString('hex');
        assinados.set(tk, { nome: n.join('/'), ate: Date.now() + JSON.parse(corpo).expiresIn * 1000 });
        return js({ signedURL: `/object/sign/${alvo.slice(5)}?token=${tk}` });
      }
      if (alvo.startsWith('sign/') && m === 'GET') {
        k = assinados.get(u.searchParams.get('token'));
        return k && k.ate > Date.now()
          ? { s: 200, h: { 'content-type': 'image/jpeg' }, b: arquivos.get(k.nome) || FOTO_EXEMPLO }
          : js({ error: 'InvalidJWT' }, 400);
      }
      if (alvo.startsWith('authenticated/') && m === 'GET') {
        r.tipo = 'assinar';
        const [bucket, ...n] = alvo.slice(14).split('/'),
          res = await banco.comoUsuario(
            eu,
            `select 1 from storage.objects where bucket_id=${lit(bucket)} and name=${lit(n.join('/'))}`,
          );
        return res[0].linhas.length
          ? { s: 200, h: { 'content-type': 'image/jpeg' }, b: arquivos.get(n.join('/')) || FOTO_EXEMPLO }
          : js({ statusCode: '404', error: 'not_found', message: 'Object not found' }, 400);
      }
      const [bucket, ...n] = alvo.split('/'),
        nome = n.join('/');
      if (m === 'POST' || m === 'PUT') {
        r.tipo = 'foto';
        const i = corpo.indexOf(Buffer.from([0xff, 0xd8])),
          f = corpo.lastIndexOf(Buffer.from([0xff, 0xd9]));
        const bytes = i >= 0 && f > i ? corpo.subarray(i, f + 2) : corpo;
        try {
          await banco.comoUsuario(
            eu,
            `insert into storage.objects(bucket_id,name,owner,metadata) values (${lit(bucket)},${lit(nome)},auth.uid(),${lit({ size: bytes.length, mimetype: 'image/jpeg' })})${req.headers['x-upsert'] === 'true' ? ' on conflict (bucket_id,name) do update set updated_at=now()' : ''}`,
          );
        } catch (e) {
          return e.code === '23505'
            ? js({ statusCode: '409', error: 'Duplicate', message: 'The resource already exists' }, 400)
            : js({ statusCode: '403', error: 'Unauthorized', message: e.message }, 400);
        }
        arquivos.set(nome, Buffer.from(bytes));
        return js({ Key: `${bucket}/${nome}`, Id: crypto.randomUUID() });
      }
    }
    if (p.startsWith('/functions/v1/')) {
      const f = p.slice(14);
      r.tipo = f;
      const d = corpo?.length ? JSON.parse(corpo) : {};
      if (f === 'ler-etiqueta') {
        const x = cfg.ia.shift() || {
          dados: { nome: '', apartamento: '', bloco: '', transportadora: '', rastreio: '' },
        };
        if (x.ms) r.msFixo = x.ms;
        return x.erro ? js({ ok: false, erro: x.erro }) : js({ ok: true, dados: x.dados });
      }
      if (eu.papel === 'anon') return js({ code: 401, message: 'Missing authorization header' }, 401);
      if (f === 'disparar-whatsapp') {
        mensagens.push({ numero: d.numero, texto: d.texto, em: Date.now(), origem: 'pagina' });
        return js({ ok: true, versao: 'v2', id: crypto.randomUUID() });
      }
      if (ctx.funcoes?.[f] && !cfg.semFuncoes) return ctx.funcoes[f]({ eu, corpo: d, js, ctx, req });
    }
    return js({ message: 'rota não imitada: ' + m + ' ' + p }, 404);
  }

  const BIBS = {
    '/npm/@supabase/supabase-js@2': 'supabase.js',
    '/npm/xlsx@0.18.5/dist/xlsx.full.min.js': 'xlsx.full.min.js',
    '/npm/qrcode-generator@1.4.4/qrcode.js': 'qrcode.js',
    '/npm/jsqr@1.4.0/dist/jsQR.js': 'jsQR.js',
  };
  function estatico(host, p) {
    const ch = host + p + '|' + cfg.trabalhador;
    let a = null,
      tr = null;
    if (host === SITE && p.startsWith('/encomendas/')) {
      a = path.join(RAIZ, decodeURIComponent(p.slice(12)) || 'index.html');
      if (!a.startsWith(RAIZ)) return null;
      if (existsSync(a) && statSync(a).isDirectory()) a = path.join(a, 'index.html');
      if (p.endsWith('/imagens-worker.js') && cfg.trabalhador > 1)
        tr = (s) =>
          s.replace('await FAZ[faz](d, ', 'await devagar(faz, d, ') +
          `\nasync function devagar(faz, d, aoSair) { let t = performance.now(); const gastar = () => { const fim = performance.now() + (performance.now() - t) * ${cfg.trabalhador - 1}; while (performance.now() < fim); t = performance.now(); }; const r = await FAZ[faz](d, (...x) => { gastar(); aoSair(...x); }); gastar(); return r; }`;
    } else if (host === CURTO) {
      const pasta = path.join(RAIZ, 'v2/');
      a = path.join(pasta, decodeURIComponent(p.slice(1)) || 'index.html');
      if (!a.startsWith(pasta)) return null;
    } else if (BIBS[p]) {
      a = path.join(bibliotecas, BIBS[p]);
      if (p.includes('qrcode')) tr = (s) => s.replace(/export default qrcode;.*\s*$/, '');
      if (p.includes('supabase-js'))
        tr = (s) =>
          `(()=>{${s.replace(/export\s*\{\s*([\w$]+) as createClient\s*\};?\s*$/, 'globalThis.supabase={createClient:$1}')}})();`;
    }
    if (!a || !existsSync(a)) return null;
    const st = statSync(a),
      ant = cacheArq.get(ch);
    if (ant && ant.mt === st.mtimeMs) return ant;
    let b = readFileSync(a);
    if (tr) b = Buffer.from(tr(b.toString()));
    const ext = path.extname(a).slice(1),
      x = {
        mt: st.mtimeMs,
        tipo: TIPOS[ext] || 'application/octet-stream',
        b,
        gz: /woff2|png|jpg/.test(ext) ? null : zlib.gzipSync(b),
        etag: `"${crypto.createHash('md5').update(b).digest('hex').slice(0, 12)}"`,
        idade: [SITE, CURTO].includes(host) ? 600 : 604800,
      };
    cacheArq.set(ch, x);
    return x;
  }

  const tls = {
    key: readFileSync(path.join(certificado, 'k.pem')),
    cert: readFileSync(path.join(certificado, 'c.pem')),
    allowHTTP1: true,
  };
  const srv = http2.createSecureServer(tls, async (req, res) => {
    const host = (req.headers[':authority'] || req.headers.host || '').replace(/:\d+$/, ''),
      u = new URL(req.url, `https://${host}`),
      t0 = performance.now(),
      partes = [];
    const cortar = () => {
      if (res.stream) res.stream.close(http2.constants.NGHTTP2_INTERNAL_ERROR);
      else req.socket.destroy();
    };
    try {
      for await (const c of req) partes.push(c);
      const bruto = Buffer.concat(partes);
      if (u.pathname.startsWith('/teste/')) {
        const d = bruto.length ? JSON.parse(bruto) : {};
        res.setHeader('access-control-allow-origin', '*');
        return res.end(JSON.stringify((await controle(u.pathname.slice(7), d)) ?? null));
      }
      const falhaPara = (rota) => {
        const f = cfg.falhas.find((x) => x.vezes !== 0 && new RegExp(x.rota).test(rota));
        if (f?.vezes) f.vezes--;
        return f;
      };
      if (host !== API) {
        const f = falhaPara(`${req.method} ${u.pathname}`),
          a = f?.modo === 'erro' ? null : estatico(host, u.pathname),
          r = { rota: host + u.pathname, metodo: req.method, inicio: t0, tipo: 'arquivo' };
        if (f?.modo === 'nao-chega') {
          registro.push({ ...r, status: 0, fim: performance.now(), falha: f.modo });
          return cortar();
        }
        if (!a) {
          res.statusCode = 404;
          res.end();
          registro.push({ ...r, status: 404, fim: performance.now(), saida: 0 });
          return;
        }
        const gz = a.gz && /gzip/.test(req.headers['accept-encoding'] || '');
        res.setHeader('content-type', a.tipo);
        res.setHeader('etag', a.etag);
        res.setHeader('cache-control', `max-age=${a.idade}`);
        res.setHeader('access-control-allow-origin', '*');
        if (gz) res.setHeader('content-encoding', 'gzip');
        if (req.headers['if-none-match'] === a.etag) {
          res.statusCode = 304;
          res.end();
          registro.push({ ...r, status: 304, fim: performance.now(), saida: 0 });
          return;
        }
        const b = gz ? a.gz : a.b;
        res.end(b);
        registro.push({ ...r, status: 200, fim: performance.now(), saida: b.length });
        return;
      }
      res.setHeader('access-control-allow-origin', '*');
      res.setHeader('access-control-expose-headers', '*');
      if (req.method === 'OPTIONS') {
        res.setHeader('access-control-allow-headers', req.headers['access-control-request-headers'] || '*');
        res.setHeader('access-control-allow-methods', 'GET,POST,PUT,PATCH,DELETE,HEAD');
        res.setHeader('access-control-max-age', '3600');
        res.statusCode = 204;
        res.end();
        registro.push({
          rota: u.pathname,
          metodo: 'OPTIONS',
          inicio: t0,
          fim: performance.now(),
          status: 204,
          saida: 0,
          tipo: 'preflight',
        });
        return;
      }
      const r = {
        rota: u.pathname,
        busca: u.search,
        metodo: req.method,
        inicio: t0,
        recebido: performance.now(), // corpo inteiro chegou: daqui em diante é o servidor trabalhando
        entrada: bruto.length,
      };
      const falha = falhaPara(`${req.method} ${u.pathname}${u.search}`);
      if (falha?.modo === 'nao-chega') {
        if (falha.ms) await espera(falha.ms);
        registro.push({ ...r, status: 0, fim: performance.now(), falha: falha.modo });
        return cortar();
      }
      if (falha?.modo === 'erro') {
        res.statusCode = falha.status || 500;
        res.setHeader('content-type', 'application/json');
        registro.push({ ...r, status: res.statusCode, fim: performance.now(), falha: falha.modo });
        return res.end(JSON.stringify({ message: falha.mensagem || 'falha simulada', code: falha.codigo || 'XX000' }));
      }
      const ehTexto = !u.pathname.startsWith('/storage/v1/object/') || u.pathname.includes('/sign/'),
        resp = await api(req, u, ehTexto ? bruto.toString() : bruto, r);
      const alvo = r.msFixo ?? tempo(r.tipo),
        falta = alvo - (performance.now() - t0) + (falha?.modo === 'atrasar' ? falha.ms : 0);
      if (falta > 0) await espera(falta);
      if (falha?.modo === 'perder-resposta') {
        registro.push({ ...r, status: resp.s, fim: performance.now(), falha: falha.modo });
        return cortar();
      }
      let b = resp.b;
      for (const [k, v] of Object.entries(resp.h)) res.setHeader(k, v);
      if (b && b.length > 1000 && /json/.test(resp.h['content-type'])) {
        b = zlib.gzipSync(b, { level: 4 });
        res.setHeader('content-encoding', 'gzip');
      }
      res.statusCode = resp.s;
      res.end(b ?? undefined);
      registro.push({
        ...r,
        status: resp.s,
        fim: performance.now(),
        saida: b?.length || 0,
        bruto: resp.b?.length || 0,
      });
    } catch (e) {
      console.error('simulador:', req.method, req.url, e);
      try {
        res.statusCode = 500;
        res.end();
      } catch {}
    }
  });
  async function controle(acao, d) {
    if (acao === 'config') {
      Object.assign(cfg, d);
      return cfg;
    }
    if (acao === 'reiniciar') {
      sorteios = {};
      registro.length = 0;
      mensagens.length = 0;
      Object.assign(cfg, { falhas: [], ia: [] }, d);
      return true;
    }
    if (acao === 'ia') {
      cfg.ia.push(...[].concat(d));
      return cfg.ia.length;
    }
    if (acao === 'registro') return registro;
    if (acao === 'mensagens') return mensagens;
    if (acao === 'sql') {
      esquecerFuncoes();
      const r = await banco.sql(d.sql);
      return r.at(-1).linhas;
    }
    if (acao === 'encerrar-sessoes') {
      for (const s of sessoes.values()) s.viva = false;
      return true;
    }
  }
  await new Promise((r) => srv.listen(porta, '127.0.0.1', r));
  Object.assign(ctx, {
    porta: srv.address().port,
    controle,
    sql: async (s) => (await banco.sql(s)).at(-1).linhas,
    chaveServico: CHAVE_SERVICO,
    chaveNova: CHAVE_NOVA,
    espera,
    tempo,
    chamar: (req, u, corpo) => api(req, u, corpo, {}),
    fechar: () => {
      srv.close();
      banco.fechar();
    },
  });
  const fn = path.join(RAIZ, 'testes/servidor/funcoes.mjs');
  if (existsSync(fn)) ctx.funcoes = (await import(pathToFileURL(fn))).funcoes;
  return ctx;
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const arg = (n, p) => {
    const i = process.argv.indexOf('--' + n);
    return i > 0 ? process.argv[i + 1] : p;
  };
  const c = await iniciar({ banco: arg('banco', 'central'), porta: +arg('porta', 8443) });
  console.log(`simulador no ar em https://127.0.0.1:${c.porta}`);
}
