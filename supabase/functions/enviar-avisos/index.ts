// ============================================================================
// Edge Function: enviar-avisos  (Central de Encomendas, versão 2)
// Envia pelo WhatsApp os avisos que o porteiro pôs na fila, um por vez, com
// intervalos variados. Continua sozinha mesmo com a tela fechada.
//
// COMO LIGAR: Supabase > Edge Functions > Create function > nome "enviar-avisos"
//   > cole este arquivo inteiro > Deploy. Deixe "Verify JWT" LIGADO.
// SEGREDOS: usa os mesmos da função disparar-whatsapp, nada novo para cadastrar:
//   EVOLUTION_URL, EVOLUTION_KEY e EVOLUTION_INSTANCE.
//
// Quem decide o que enviar, para quem e quando é o banco (v2_proximo_aviso).
// Uma mensagem sem resposta fica como "sem confirmação" e nunca é repetida
// sozinha: assim nenhum morador recebe duas vezes por causa de uma falha.
// ============================================================================

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Max-Age': '7200',
};
const responder = (corpo, status = 200) =>
  new Response(JSON.stringify(corpo), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });
const nasceu = Date.now();

// ---------- textos (os mesmos da página atual, com pequenas variações para diminuir o risco de bloqueio) ----------
const um = (lista) => lista[Math.floor(Math.random() * lista.length)];
export function montarTexto(a) {
  const apto = (a.apartamento || '') + (a.bloco ? ' Bl ' + a.bloco : ''),
    saudacao = `${um(['Olá', 'Oi', 'Olá,'])} ${a.nome || ''}!`;
  const dados =
    `Código de retirada: *${a.codigo}*\n` + (a.transportadora ? `Transportadora: ${a.transportadora}\n` : '');
  if (a.tipo === 'reaviso')
    return `${saudacao} ${um(['📦', '⏰', '📦'])}\n\nPassando pra lembrar: a encomenda do apartamento *${apto}* continua aguardando retirada na portaria do Spazio Montero${a.dias ? ` há *${a.dias} dias*` : ''}.\n\n${dados}\nQuando puder, é só retirar apresentando o código. Obrigado!\n— Portaria Spazio Montero`;
  return `${saudacao} ${um(['📦', '📦', '🛒'])}\n\nChegou uma encomenda para o apartamento *${apto}* na portaria do Spazio Montero.\n\n${dados}\nÉ só retirar na portaria apresentando o código. ${um(['Obrigado!', 'Obrigada!', 'Att., Portaria'])}\n— Portaria Spazio Montero`;
}
const TESTE =
  'Teste da Central de Encomendas ✅\nSe você recebeu isto, o disparo está funcionando.\n— Portaria Spazio Montero';

/** Monta a função com o que ela precisa de fora; os testes trocam a rede e o relógio. */
export function criar({ env, fetch, emSegundoPlano, dormir, FOLEGO = 100_000 }) {
  // As chaves do próprio projeto já vêm no ambiente: as novas numa lista em JSON, as antigas soltas. Vale a primeira que o banco aceitar.
  const nova = (lista) => {
    try {
      const v = JSON.parse(env(lista) || '{}');
      return v.default || Object.values(v)[0];
    } catch {
      return null;
    }
  };
  const URL_BANCO = env('SUPABASE_URL'),
    PUBLICAS = [nova('SUPABASE_PUBLISHABLE_KEYS'), env('SUPABASE_ANON_KEY')].filter(Boolean),
    SERVICOS = [nova('SUPABASE_SECRET_KEYS'), env('SUPABASE_SERVICE_ROLE_KEY')].filter(Boolean),
    ehToken = (k) => !/^sb_/.test(k); // a chave nova não é um token de sessão: vai só em apikey
  const ZAP = {
    url: (env('EVOLUTION_URL') || '').replace(/\/+$/, ''),
    chave: env('EVOLUTION_KEY') || '',
    instancia: env('EVOLUTION_INSTANCE') || '',
  };

  /** Chama o banco como o servidor ou, com `pessoa`, com a sessão de quem pediu. */
  async function banco(funcao, args, pessoa = '') {
    const chaves = pessoa ? PUBLICAS : SERVICOS;
    for (let i = 0; ; i++) {
      const k = chaves[i] || '',
        quem = pessoa || (ehToken(k) ? k : '');
      const r = await fetch(`${URL_BANCO}/rest/v1/rpc/${funcao}`, {
        method: 'POST',
        headers: {
          apikey: k,
          ...(quem ? { authorization: `Bearer ${quem}` } : {}),
          'content-type': 'application/json',
        },
        body: JSON.stringify(args),
        signal: AbortSignal.timeout(10_000),
      });
      if (r.ok) {
        if (i) chaves.unshift(...chaves.splice(i, 1)); // da próxima vez, começa pela que funcionou
        return r.json();
      }
      await r.body?.cancel();
      if (r.status === 401 && chaves[i + 1]) continue;
      throw Object.assign(new Error(`banco respondeu ${r.status}`), { status: r.status });
    }
  }

  // ---------- uma mensagem ----------
  let antigo = false; // formato da Evolution v1; descoberto na primeira resposta e lembrado
  async function enviar(numero, texto, prazo = 30_000) {
    const delay = 900 + Math.floor(Math.random() * 1600),
      corpo = () =>
        antigo
          ? { number: numero, options: { delay, presence: 'composing' }, textMessage: { text: texto } }
          : { number: numero, text: texto, delay };
    for (let tentativa = 1; ; tentativa++) {
      let r, t;
      try {
        r = await fetch(`${ZAP.url}/message/sendText/${ZAP.instancia}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', apikey: ZAP.chave },
          body: JSON.stringify(corpo()),
          signal: AbortSignal.timeout(prazo),
        });
        t = await r.text();
      } catch (e) {
        return /\(Connect\)|dns error|connection refused/i.test(String(e?.message || e))
          ? { resultado: 'falhou', motivo: 'o servidor do WhatsApp está fora do ar', geral: true }
          : { resultado: 'incerto', motivo: 'o WhatsApp não confirmou o envio', geral: true };
      }
      if (r.ok) {
        try {
          return { resultado: 'enviado', id: JSON.parse(t)?.key?.id || null };
        } catch {
          return { resultado: 'incerto', motivo: 'o WhatsApp não confirmou o envio', geral: true }; // página de erro com cara de resposta boa
        }
      }
      if (/"exists"\s*:\s*false/.test(t)) return { resultado: 'falhou', motivo: 'este número não tem WhatsApp' };
      if (/connection closed|not connected|disconnected/i.test(t))
        return { resultado: 'falhou', motivo: 'o WhatsApp do condomínio está desconectado', geral: true }; // vem como 400 ou 500
      if (r.status === 400 && tentativa === 1) {
        antigo = !antigo;
        continue;
      } // 400 = nem tentou enviar: o formato é o da outra versão
      if ([401, 403, 404].includes(r.status))
        return { resultado: 'falhou', motivo: 'o servidor do WhatsApp recusou o acesso', geral: true };
      if (r.status < 500)
        return { resultado: 'falhou', motivo: `o WhatsApp recusou a mensagem (${r.status})`, geral: r.status === 429 };
      return { resultado: 'incerto', motivo: `o WhatsApp respondeu com erro (${r.status})`, geral: true }; // pode ter saído
    }
  }

  // ---------- a fila ----------
  const proximo = (trabalhador) => banco('v2_proximo_aviso', { p_trabalhador: trabalhador });
  async function trabalhar(trabalhador, reserva, primeiro, falhas = 0) {
    const fim = Math.max(Date.now() + 15_000, Math.min(Date.now() + FOLEGO, nasceu + FOLEGO + 10_000));
    let seguidas = falhas, // antes do limite de tempo da plataforma, passa o serviço adiante
      p = primeiro;
    try {
      for (; Date.now() < fim; p = null) {
        p ??= await proximo(trabalhador);
        if (p.acao === 'esperar') {
          await dormir(Math.min(p.ms, 20_000));
          continue;
        }
        if (p.acao !== 'enviar') return; // fim da fila, outro trabalhador ou fora do horário
        const r = await enviar(p.numero, montarTexto(p));
        seguidas = r.geral ? seguidas + 1 : 0;
        const conclusao = {
          p_id: p.id,
          p_resultado: r.resultado,
          p_provedor_id: r.id || null,
          p_motivo: r.motivo || null,
          p_parar: seguidas >= 3,
        };
        await banco('v2_concluir_aviso', conclusao).catch(() =>
          dormir(1500).then(() => banco('v2_concluir_aviso', conclusao)),
        );
      }
    } catch (e) {
      console.log('envio interrompido:', e.message);
      return;
    } // qualquer aparelho aberto acorda a fila de novo
    // a entrada da função ("Verify JWT") só aceita token: a chave antiga do servidor ou a sessão de quem pediu
    const passes = [...SERVICOS.filter(ehToken), reserva].filter(Boolean);
    for (const [i, chave] of [...passes, ...passes].entries()) {
      if (i >= passes.length) await dormir(2500);
      try {
        const r = await fetch(`${URL_BANCO}/functions/v1/enviar-avisos`, {
          method: 'POST',
          headers: { apikey: PUBLICAS[0] || '', authorization: `Bearer ${chave}`, 'content-type': 'application/json' },
          body: JSON.stringify({ acao: 'continuar', trabalhador, seguidas }),
          signal: AbortSignal.timeout(15_000),
        });
        await r.body?.cancel();
        if (r.ok) return;
      } catch {
        /* tenta com a outra chave */
      }
    }
    console.log('não consegui passar a fila adiante');
  }

  return async function atender(req) {
    if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
    if (req.method !== 'POST') return responder({ ok: false, erro: 'Pedido inválido.' }, 405);
    const chave = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, ''),
      servidor = SERVICOS.includes(chave);
    if (!servidor) {
      // só contas da Central: quem decide é o banco, com a chave de quem chamou
      if (!chave) return responder({ ok: false, erro: 'Entre para continuar.' }, 401);
      try {
        await banco('v2_avisos', {}, chave);
      } catch (e) {
        return e.status === 401 || e.status === 403
          ? responder({ ok: false, erro: 'Esta conta não pode enviar avisos.' }, e.status)
          : responder({ ok: false, erro: 'O banco não respondeu.' }, 503);
      }
    }
    if (!ZAP.url || !ZAP.chave || !ZAP.instancia)
      return responder({ ok: false, erro: 'Faltam os dados do WhatsApp no servidor.' });
    const pedido = (await req.json().catch(() => null)) || {};
    if (pedido.acao === 'continuar') {
      const trabalhador = pedido.trabalhador || crypto.randomUUID(); // quem passa a fila adiante manda o próprio número: o banco reconhece que é a mesma vez
      let primeiro;
      try {
        primeiro = await proximo(trabalhador);
      } catch (e) {
        console.log('não consegui ler a fila:', e.message);
        return e.status >= 400 && e.status < 500
          ? responder({ ok: false, erro: 'O servidor não conseguiu ler a fila de avisos.' })
          : responder({ ok: false, erro: 'O banco não respondeu.' }, 503);
      }
      emSegundoPlano(trabalhar(trabalhador, servidor ? null : chave, primeiro, +pedido.seguidas || 0));
      return responder({ ok: true });
    }
    if (pedido.acao === 'teste') {
      const numero = String(pedido.numero || '').replace(/\D/g, '');
      if (!/^55\d{10,11}$/.test(numero)) return responder({ ok: false, erro: 'Número inválido.' });
      const r = await enviar(numero, TESTE, 18_000);
      return responder(r.resultado === 'enviado' ? { ok: true } : { ok: false, erro: r.motivo });
    }
    return responder({ ok: false, erro: 'Pedido inválido.' }, 400);
  };
}

if (globalThis.Deno?.serve)
  Deno.serve(
    criar({
      env: (n) => Deno.env.get(n),
      fetch: (...a) => fetch(...a),
      emSegundoPlano: (p) => EdgeRuntime.waitUntil(p),
      dormir: (ms) => new Promise((r) => setTimeout(r, ms)),
    }),
  );
