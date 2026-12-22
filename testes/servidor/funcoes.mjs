// Liga a função enviar-avisos (o arquivo de verdade) ao simulador. O WhatsApp é de mentira: as mensagens só vão para uma lista.
// cfg.zap = respostas especiais, na ordem: { status, corpo } | { modo: 'sem-resposta', ms } | { modo: 'fora-do-ar' }; vazio = envia normalmente.
import { criar } from '../../supabase/functions/enviar-avisos/index.ts';
const URL_BANCO = 'https://chxrxujvahnjwpzzmxdg.supabase.co',
  ZAP = 'https://whatsapp.teste.local';
let atender = null;
function ligar(ctx) {
  const envs = {
    SUPABASE_URL: URL_BANCO,
    SUPABASE_ANON_KEY: 'publica',
    SUPABASE_SERVICE_ROLE_KEY: ctx.chaveServico,
    EVOLUTION_URL: ZAP + '/',
    EVOLUTION_KEY: 'chave-de-teste',
    EVOLUTION_INSTANCE: 'portaria',
  };
  async function rede(url, { method = 'GET', headers = {}, body, signal } = {}) {
    const u = new URL(url),
      h = Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]));
    if (u.origin === ZAP) {
      const x = ctx.cfg.zap?.shift() || {},
        d = JSON.parse(body),
        numero = d.number,
        texto = d.text ?? d.textMessage?.text;
      if (x.modo === 'fora-do-ar')
        throw new TypeError('error sending request: client error (Connect): tcp connect error');
      if (x.modo === 'sem-resposta') {
        ctx.mensagens.push({ numero, texto, em: Date.now(), origem: 'servidor', semResposta: true });
        await ctx.espera(x.ms ?? 50);
        throw new DOMException('timeout', 'TimeoutError');
      }
      await ctx.espera(x.ms ?? ctx.tempo('disparar-whatsapp'));
      if (x.status >= 300) return new Response(JSON.stringify(x.corpo || {}), { status: x.status });
      if (x.texto) return new Response(x.texto, { status: 200 });
      ctx.mensagens.push({ numero, texto, em: Date.now(), origem: 'servidor' });
      return new Response(JSON.stringify({ key: { id: 'TESTE' + ctx.mensagens.length }, status: 'PENDING' }), {
        status: 201,
      });
    }
    const r = await ctx.chamar({ method, headers: h }, u, body);
    signal?.throwIfAborted();
    return new Response(r.b, { status: r.s, headers: r.h });
  }
  return criar({
    env: (n) => (n in (ctx.cfg.envs || {}) ? ctx.cfg.envs[n] : envs[n]),
    fetch: rede,
    emSegundoPlano: (p) => {
      ctx.trabalhos.push(p);
    },
    dormir: ctx.espera,
    FOLEGO: ctx.cfg.folego,
  });
}
export const funcoes = {
  async 'enviar-avisos'({ corpo, req, ctx }) {
    ctx.trabalhos ??= [];
    // cfg.portao = o "Verify JWT" do painel: recusa a chamada antes de ela chegar à função
    if (ctx.cfg.portao && !ctx.cfg.portao((req.headers.authorization || '').replace(/^Bearer /, '')))
      return { s: 401, h: { 'content-type': 'application/json' }, b: Buffer.from('{"message":"Invalid JWT"}') };
    if (!atender || ctx.cfg.religar) {
      atender = ligar(ctx);
      ctx.cfg.religar = false;
    }
    const r = await atender(
      new Request(`${URL_BANCO}/functions/v1/enviar-avisos`, {
        method: 'POST',
        headers: { authorization: req.headers.authorization || '' },
        body: JSON.stringify(corpo),
      }),
    );
    return { s: r.status, h: { 'content-type': 'application/json' }, b: Buffer.from(await r.arrayBuffer()) };
  },
};
