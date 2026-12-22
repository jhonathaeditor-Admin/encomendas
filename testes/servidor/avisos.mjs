// Testa a função enviar-avisos (o arquivo de verdade) contra o banco local e um WhatsApp de mentira.
// Uso: node --test testes/servidor/avisos.mjs   (BANCO=nome; o banco pode ser estragado)
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { iniciar } from './servidor.mjs';
const sim = await iniciar({ banco: process.env.BANCO || 'depois_teste' }),
  URLF = new URL('https://chxrxujvahnjwpzzmxdg.supabase.co/functions/v1/enviar-avisos');
sim.cfg.tempos = false;
const token = async (email) =>
  JSON.parse(
    (
      await sim.chamar(
        { method: 'POST', headers: {} },
        new URL('https://x/auth/v1/token?grant_type=password'),
        JSON.stringify({ email, password: 'teste123' }),
      )
    ).b,
  ).access_token;
const T = await token('portaria@teste.local'),
  funcao = async (corpo, t = T) => {
    const r = await sim.chamar(
      { method: 'POST', headers: { authorization: t ? 'Bearer ' + t : '' } },
      URLF,
      JSON.stringify(corpo),
    );
    return { status: r.s, ...JSON.parse(r.b) };
  };
const rpc = async (f, a = {}) => {
  const r = await sim.chamar(
    { method: 'POST', headers: { authorization: 'Bearer ' + T } },
    new URL('https://x/rest/v1/rpc/' + f),
    JSON.stringify(a),
  );
  assert.ok(r.s < 300, f + ' ' + r.b);
  return JSON.parse(r.b);
};
const fim = async () => {
  for (let i = 0; i < sim.trabalhos?.length; i++) await sim.trabalhos[i];
};
/** Deixa a fila limpa e com n encomendas novas para avisar, sem intervalo entre mensagens. */
async function preparar(n) {
  await fim();
  await rpc('v2_parar_avisos');
  sim.mensagens.length = 0;
  sim.cfg.zap = [];
  await sim.sql(
    `update encomendas set status='notificada' where status='recebida'; update avisos_ritmo set trabalhador=null, trabalhador_ate=null; select 1`,
  );
  const M = await sim.sql(
      `select id from moradores where ativo and central.telefone_wa(telefone) is not null order by md5(id::text) limit ${n}`,
    ),
    ids = [];
  for (const m of M)
    ids.push(
      (await rpc('v2_registrar', { p_id: crypto.randomUUID(), p_morador_id: m.id, p_transportadora: 'Shopee' }))
        .encomenda.id,
    );
  await rpc('v2_avisar', { p_fora_de_hora: true });
  await sim.sql(`update avisos_ritmo set minimo=0, maximo=0, pausa=0, proximo_em=now(); select 1`);
  return ids;
}
const situacoes = async (ids) =>
  (
    await sim.sql(
      `select f.situacao, f.motivo, e.status from unnest('{${ids}}'::uuid[]) with ordinality u(id, o) join encomendas e on e.id=u.id join lateral (select * from avisos_fila where encomenda_id=e.id order by n desc limit 1) f on true order by o`,
    )
  ).map((x) => [x.situacao, x.status].join(' '));

test('envia tudo uma vez só, com os textos de sempre, e marca como avisada', async () => {
  const ids = await preparar(4);
  assert.equal((await funcao({ acao: 'continuar' })).ok, true);
  await fim();
  assert.deepEqual(await situacoes(ids), Array(4).fill('enviado notificada'));
  assert.equal(sim.mensagens.length, 4);
  assert.equal(new Set(sim.mensagens.map((m) => m.texto.match(/retirada: \*(\w{4})\*/)[1])).size, 4);
  for (const m of sim.mensagens) {
    assert.match(m.numero, /^55\d{10,11}$/);
    assert.match(
      m.texto,
      /^(Olá|Oi|Olá,) .+! (📦|🛒)\n\nChegou uma encomenda para o apartamento \*\d+ Bl \d+\* na portaria do Spazio Montero\.\n\nCódigo de retirada: \*\w{4}\*\nTransportadora: Shopee\n\nÉ só retirar na portaria apresentando o código\. .+\n— Portaria Spazio Montero$/,
    );
  }
});
test('dois aparelhos acordando a fila ao mesmo tempo: cada morador recebe uma mensagem', async () => {
  const ids = await preparar(6);
  await Promise.all([1, 2, 3, 4].map(() => funcao({ acao: 'continuar' })));
  await fim();
  assert.equal(sim.mensagens.length, 6);
  assert.equal(new Set(sim.mensagens.map((m) => m.texto)).size, 6);
  assert.deepEqual(new Set(await situacoes(ids)), new Set(['enviado notificada']));
});
test('sem resposta do WhatsApp: fica sem confirmação e não repete', async () => {
  const ids = await preparar(3);
  sim.cfg.zap = [{ modo: 'sem-resposta' }];
  await funcao({ acao: 'continuar' });
  await fim();
  assert.deepEqual(await situacoes(ids), ['incerto recebida', 'enviado notificada', 'enviado notificada']);
  await funcao({ acao: 'continuar' });
  await fim();
  assert.equal(sim.mensagens.length, 3);
  await rpc('v2_avisar', { p_fora_de_hora: true });
  await funcao({ acao: 'continuar' });
  await fim();
  assert.equal(sim.mensagens.length, 3);
});
test('número sem WhatsApp falha sozinho e o resto continua', async () => {
  const ids = await preparar(3);
  sim.cfg.zap = [{ status: 400, corpo: { response: { message: [{ exists: false, number: 'x' }] } } }];
  await funcao({ acao: 'continuar' });
  await fim();
  assert.deepEqual(await situacoes(ids), ['falhou recebida', 'enviado notificada', 'enviado notificada']);
});
test('WhatsApp desconectado: para depois de três e o resto volta para "Falta avisar"', async () => {
  const ids = await preparar(6);
  sim.cfg.zap = Array.from({ length: 9 }, () => ({
    status: 500,
    corpo: { response: { message: 'Connection Closed' } },
  }));
  await funcao({ acao: 'continuar' });
  await fim();
  assert.deepEqual(await situacoes(ids), [...Array(3).fill('falhou recebida'), ...Array(3).fill('cancelado recebida')]);
  assert.equal(sim.cfg.zap.length, 6);
  assert.equal(
    (await rpc('v2_avisos')).com_problema.filter((x) => ids.includes(x.encomenda_id))[0].motivo,
    'o WhatsApp do condomínio está desconectado',
  );
});
test('desconectado também quando o WhatsApp responde 400: para do mesmo jeito e diz o motivo certo', async () => {
  const ids = await preparar(6);
  sim.cfg.zap = Array.from({ length: 9 }, () => ({
    status: 400,
    corpo: { response: { message: ['Error: Connection Closed'] } },
  }));
  await funcao({ acao: 'continuar' });
  await fim();
  assert.deepEqual(await situacoes(ids), [...Array(3).fill('falhou recebida'), ...Array(3).fill('cancelado recebida')]);
  assert.equal(
    (await rpc('v2_avisos')).com_problema.find((x) => ids.includes(x.encomenda_id)).motivo,
    'o WhatsApp do condomínio está desconectado',
  );
});
test('resposta boa que não é do WhatsApp (página de erro): fica sem confirmação, não como enviada', async () => {
  const ids = await preparar(1);
  sim.cfg.zap = [{ status: 200, texto: '<html>manutenção</html>' }];
  await funcao({ acao: 'continuar' });
  await fim();
  assert.deepEqual(await situacoes(ids), ['incerto recebida']);
});
test('servidor no formato antigo: descobre e lembra', async () => {
  await preparar(3);
  sim.cfg.religar = true;
  sim.cfg.zap = [{ status: 400, corpo: { message: ['instance requires property "textMessage"'] } }];
  await funcao({ acao: 'continuar' });
  await fim();
  assert.equal(sim.mensagens.length, 3);
  sim.cfg.religar = true;
});
/** O limite de tempo da função chega depois de cada mensagem: ela precisa passar a fila adiante para si mesma. */
async function semTempo(ids) {
  sim.cfg.folego = -1e9;
  sim.cfg.religar = true;
  const agora = Date.now;
  let t = 0;
  Date.now = () => agora() + t;
  const espiao = setInterval(() => {
    t += 6000;
  }, 20);
  try {
    await funcao({ acao: 'continuar' });
    await fim();
  } finally {
    clearInterval(espiao);
    Date.now = agora;
  }
  sim.cfg.folego = undefined;
  sim.cfg.religar = true;
  assert.ok(sim.trabalhos.length > 1);
  assert.deepEqual(new Set(await situacoes(ids)), new Set(['enviado notificada']));
  assert.equal(sim.mensagens.length, ids.length);
}
test('tempo do servidor acabando: passa a fila adiante sozinho até o fim', async () => semTempo(await preparar(5)));
test('passa adiante também quando a entrada da função só aceita a chave da pessoa', async () => {
  sim.cfg.portao = (chave) => chave !== sim.chaveServico; // chave de serviço que não é um token de sessão
  try {
    await semTempo(await preparar(5));
  } finally {
    sim.cfg.portao = null;
  }
});
test('três falhas seguidas param a fila mesmo quando ela é passada adiante no meio', async () => {
  const ids = await preparar(6);
  sim.cfg.zap = Array.from({ length: 9 }, () => ({
    status: 500,
    corpo: { response: { message: 'Connection Closed' } },
  }));
  sim.cfg.folego = -1e9;
  sim.cfg.religar = true;
  const agora = Date.now;
  let t = 0;
  Date.now = () => agora() + t;
  const espiao = setInterval(() => {
    t += 20_000; // o tempo acaba depois de cada mensagem
  }, 5);
  try {
    await funcao({ acao: 'continuar' });
    await fim();
  } finally {
    clearInterval(espiao);
    Date.now = agora;
    sim.cfg.folego = undefined;
    sim.cfg.religar = true;
  }
  assert.deepEqual(await situacoes(ids), [...Array(3).fill('falhou recebida'), ...Array(3).fill('cancelado recebida')]);
});
test('quem não tem conta na Central não envia nada', async () => {
  await preparar(2);
  assert.equal((await funcao({ acao: 'continuar' }, '')).status, 401);
  assert.equal((await funcao({ acao: 'teste', numero: '5511988887777' }, 'invalido')).status, 401);
  await fim();
  assert.equal(sim.mensagens.length, 0);
});
test('mensagem de teste: só para número válido', async () => {
  await preparar(1);
  assert.deepEqual(await funcao({ acao: 'teste', numero: '123' }), {
    status: 200,
    ok: false,
    erro: 'Número inválido.',
  });
  assert.equal((await funcao({ acao: 'teste', numero: '55 11 98888-7777' })).ok, true);
  assert.match(sim.mensagens[0].texto, /^Teste da Central/);
});
test('projeto só com as chaves novas do Supabase: envia tudo, inclusive passando a fila adiante', async () => {
  sim.cfg.envs = {
    SUPABASE_ANON_KEY: '',
    SUPABASE_SERVICE_ROLE_KEY: '',
    SUPABASE_PUBLISHABLE_KEYS: JSON.stringify({ default: 'sb_publishable_teste' }),
    SUPABASE_SECRET_KEYS: JSON.stringify({ default: sim.chaveNova }),
  };
  sim.cfg.portao = (chave) => !/^sb_/.test(chave); // a entrada da função só aceita token
  try {
    await semTempo(await preparar(4));
  } finally {
    sim.cfg.envs = {};
    sim.cfg.portao = null;
    sim.cfg.religar = true;
  }
});
test('uma das duas chaves deixou de valer: usa a outra', async () => {
  sim.cfg.envs = { SUPABASE_SECRET_KEYS: JSON.stringify({ default: 'sb_secret_desativada' }) };
  sim.cfg.religar = true;
  const ids = await preparar(3);
  await funcao({ acao: 'continuar' });
  await fim();
  assert.deepEqual(await situacoes(ids), Array(3).fill('enviado notificada'));
  sim.cfg.envs = {};
  sim.cfg.religar = true;
});
test('sem conseguir ler a fila: diz que não deu em vez de fingir que está enviando', async () => {
  await preparar(1);
  sim.cfg.envs = { SUPABASE_SERVICE_ROLE_KEY: 'recusada' };
  sim.cfg.religar = true;
  assert.deepEqual(await funcao({ acao: 'continuar' }), {
    status: 200,
    ok: false,
    erro: 'O servidor não conseguiu ler a fila de avisos.',
  });
  sim.cfg.envs = {};
  sim.cfg.religar = true;
});
test('sem os segredos do WhatsApp: avisa em vez de fingir', async () => {
  await preparar(1);
  sim.cfg.envs = { EVOLUTION_KEY: '' };
  sim.cfg.religar = true;
  assert.deepEqual(await funcao({ acao: 'continuar' }), {
    status: 200,
    ok: false,
    erro: 'Faltam os dados do WhatsApp no servidor.',
  });
  sim.cfg.envs = {};
  sim.cfg.religar = true;
});
test.after(() => {
  sim.fechar();
  setTimeout(() => process.exit(), 200);
});
