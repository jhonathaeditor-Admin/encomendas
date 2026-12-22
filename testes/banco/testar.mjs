// Testa as funções da versão 2 direto no Postgres local, com o papel e as permissões de cada usuário.
// Uso: node testes/banco/testar.mjs [banco]   (o banco precisa ter a migração; os dados são fictícios e podem ser estragados)
import crypto from 'node:crypto';
import { readFileSync } from 'node:fs';
import { Banco, lit } from '../servidor/pg.mjs';
const nome = process.argv[2] || 'depois_teste',
  b = new Banco({ banco: nome, conexoes: 12 });
await b.pronto;
const sql = async (s) => (await b.sql(s)).at(-1).linhas,
  um = async (s) => Object.values((await sql(s))[0] ?? {})[0] ?? null,
  novo = () => crypto.randomUUID();
const U = Object.fromEntries(
  (await sql(`select u.email, u.id from auth.users u`)).map((x) => [x.email.split('@')[0], x.id]),
);
const estranho = novo();
await sql(
  `insert into auth.users(id,email) values ('${estranho}','semperfil@teste.local'); delete from perfis where id='${estranho}'; select 1`,
);
const quem = {
  portaria: { papel: 'authenticated', claims: { sub: U.portaria, role: 'authenticated' } },
  gestao: { papel: 'authenticated', claims: { sub: U.gestao, role: 'authenticated' } },
  semperfil: { papel: 'authenticated', claims: { sub: estranho, role: 'authenticated' } },
  anon: { papel: 'anon', claims: { role: 'anon' } },
  servidor: { papel: 'service_role', claims: { role: 'service_role' } },
};
const rpc = async (p, f, a = {}) => {
  const args = Object.entries(a)
      .map(([k, v]) => `${k} => ${lit(v)}`)
      .join(', '),
    r = await b.comoUsuario(quem[p], `select to_json(public.${f}(${args}))::text r`);
  const t = r.at(-1).linhas[0].r;
  return t === null ? null : JSON.parse(t);
};
const como = async (p, s) => (await b.comoUsuario(quem[p], s)).at(-1);
const nega = async (fn, cod = '42501') => {
  try {
    await fn();
    return 'passou sem ser barrado';
  } catch (e) {
    return e.code === cod || `código ${e.code}: ${e.message}`;
  }
};
let ok = 0,
  ruim = 0;
const T = [];
const t = (n, f) => T.push([n, f]);
const igual = (a, c, m = '') => {
  const x = JSON.stringify(a),
    y = JSON.stringify(c);
  if (x !== y) throw new Error(`${m} esperado ${y}, veio ${x}`);
};
const vale = (c, m) => {
  if (!c) throw new Error(m);
};
const M = await sql(`select id,nome,apartamento,bloco from moradores where ativo order by md5(id::text) limit 80`);
let im = 0;
const mor = () => M[im++ % M.length];
const registrar = (a = {}, p = 'portaria') => {
  const id = a.p_id || novo();
  return rpc(p, 'v2_registrar', { p_id: id, p_morador_id: mor().id, p_transportadora: 'Shopee', ...a }).then((r) => ({
    ...r,
    id,
  }));
};
const foto = (n) =>
  sql(`insert into storage.objects(bucket_id,name) values ('comprovantes',${lit(n)}) on conflict do nothing; select 1`);

// ---------- recebimento ----------
t('registrar grava, devolve o código e o morador, e deixa rastro com quem fez', async () => {
  const m = mor(),
    r = await registrar({ p_morador_id: m.id, p_rastreio: ' BR123 456-789XY ', p_obs: '  ', p_peso: 1.25 });
  igual(r.situacao, 'gravada');
  vale(/^[A-HJ-NP-Z2-9]{4}$/.test(r.encomenda.codigo), 'código fora do padrão: ' + r.encomenda.codigo);
  igual(
    [r.encomenda.nome, r.encomenda.apartamento, r.encomenda.bloco, r.encomenda.status, r.encomenda.rastreio],
    [m.nome, m.apartamento, m.bloco, 'recebida', 'BR123 456-789XY'],
  );
  const [l] = await sql(
    `select o.tipo, o.origem, o.feita_por, e.peso, e.observacoes, e.porteiro_recebeu, (select count(*) from historico_status h where h.encomenda_id=e.id) h from operacoes o join encomendas e on e.id=o.encomenda_id where e.id='${r.id}'`,
  );
  igual(l, {
    tipo: 'recebimento',
    origem: 'v2',
    feita_por: U.portaria,
    peso: '1.25',
    observacoes: null,
    porteiro_recebeu: null,
    h: '1',
  });
});
t('repetir o mesmo pedido devolve a mesma encomenda, sem criar outra', async () => {
  const id = novo(),
    a = await registrar({ p_id: id, p_rastreio: 'AA999888777BR' }),
    c = await registrar({ p_id: id, p_rastreio: 'AA999888777BR' });
  igual([a.situacao, c.situacao, a.encomenda.codigo === c.encomenda.codigo], ['gravada', 'ja_gravada', true]);
  igual(await um(`select count(*) from operacoes where id='${id}'`), '1');
});
t('10 pedidos iguais ao mesmo tempo criam uma encomenda só', async () => {
  const id = novo(),
    m = mor().id,
    r = await Promise.all(Array.from({ length: 10 }, () => registrar({ p_id: id, p_morador_id: m })));
  igual(r.map((x) => x.situacao).sort(), ['gravada', ...Array(9).fill('ja_gravada')]);
  igual(new Set(r.map((x) => x.encomenda.codigo)).size, 1);
});
t('mesmo rastreio pergunta; "é outra caixa" grava as duas', async () => {
  const ras = 'QQ112233445BR',
    a = await registrar({ p_rastreio: ras }),
    c = await registrar({ p_rastreio: 'qq 112233445 br' });
  igual([c.situacao, c.encomenda.id], ['rastreio_repetido', a.id]);
  const d = await registrar({ p_rastreio: ras, p_outra_caixa: true });
  igual(d.situacao, 'gravada');
  vale(d.encomenda.codigo !== a.encomenda.codigo, 'código repetido');
});
t('mesmo rastreio em dois aparelhos ao mesmo tempo: só um grava sem perguntar', async () => {
  const r = await Promise.all([1, 2, 3, 4].map(() => registrar({ p_rastreio: 'ZZ555444333BR' })));
  igual(r.map((x) => x.situacao).sort(), ['gravada', 'rastreio_repetido', 'rastreio_repetido', 'rastreio_repetido']);
});
t('rastreio retirado há mais de 30 dias não incomoda; retirado há pouco pergunta', async () => {
  const a = await registrar({ p_rastreio: 'VELHO123456' });
  await rpc('portaria', 'v2_dar_baixa', { p_id: novo(), p_encomenda_id: a.id });
  igual((await registrar({ p_rastreio: 'VELHO123456' })).situacao, 'rastreio_repetido');
  await sql(`update encomendas set recebida_em=now()-interval '40 days' where id='${a.id}'; select 1`);
  igual((await registrar({ p_rastreio: 'VELHO123456' })).situacao, 'gravada');
});
t('rastreio curto ou vazio não é comparado', async () => {
  igual(
    [
      (await registrar({ p_rastreio: '1234' })).situacao,
      (await registrar({ p_rastreio: '1234' })).situacao,
      (await registrar({})).situacao,
    ],
    ['gravada', 'gravada', 'gravada'],
  );
});
t('morador arquivado ou inexistente não recebe', async () => {
  const a = await um(`select id from moradores where not ativo limit 1`);
  igual(
    [(await registrar({ p_morador_id: a })).situacao, (await registrar({ p_morador_id: novo() })).situacao],
    ['morador_indisponivel', 'morador_indisponivel'],
  );
  igual(await nega(() => rpc('portaria', 'v2_registrar', { p_id: novo(), p_morador_id: null }), '22023'), true);
});
t('400 registros em paralelo: nenhum código repetido entre pendentes nem dos últimos 90 dias', async () => {
  const recentes = new Set(
      (
        await sql(
          `select codigo_retirada c from encomendas where status<>'retirada' or recebida_em>now()-interval '90 days'`,
        )
      ).map((x) => x.c),
    ),
    r = [];
  for (let i = 0; i < 40; i++) r.push(...(await Promise.all(Array.from({ length: 10 }, () => registrar()))));
  const cs = r.map((x) => x.encomenda.codigo);
  igual(
    [r.every((x) => x.situacao === 'gravada'), new Set(cs).size, cs.filter((c) => recentes.has(c)).length],
    [true, 400, 0],
  );
});

// ---------- baixa ----------
const pend = async () => (await registrar()).id;
t('baixa do próprio morador e de outra pessoa', async () => {
  const a = await pend(),
    r = await rpc('portaria', 'v2_dar_baixa', { p_id: novo(), p_encomenda_id: a });
  igual([r.situacao, r.encomenda.retirada_por, r.encomenda.status], ['baixada', 'O próprio morador', 'retirada']);
  const c = await rpc('portaria', 'v2_dar_baixa', {
    p_id: novo(),
    p_encomenda_id: await pend(),
    p_retirada_por: '  Pessoa Fictícia ',
  });
  igual(c.encomenda.retirada_por, 'Pessoa Fictícia');
});
t('outra pessoa sem nome é recusada e nada muda', async () => {
  const a = await pend();
  igual(
    (await rpc('portaria', 'v2_dar_baixa', { p_id: novo(), p_encomenda_id: a, p_retirada_por: '   ' })).situacao,
    'falta_nome',
  );
  igual(await um(`select status from encomendas where id='${a}'`), 'recebida');
});
t('sem internet na hora: vale quando o porteiro confirmou, com limite de um dia e nunca antes da chegada', async () => {
  const [m] = await sql(`select id from moradores where ativo limit 1`),
    ha = (c, id) => um(`select round(extract(epoch from now() - ${c}))::int from encomendas where id='${id}'`),
    a = novo(),
    b = novo();
  await rpc('portaria', 'v2_registrar', { p_id: a, p_morador_id: m.id, p_ha: 7200 });
  igual(Math.abs(+(await ha('recebida_em', a)) - 7200) < 5, true);
  await rpc('portaria', 'v2_dar_baixa', { p_id: novo(), p_encomenda_id: a, p_ha: 3600 });
  igual(Math.abs(+(await ha('retirada_em', a)) - 3600) < 5, true);
  await rpc('portaria', 'v2_registrar', { p_id: b, p_morador_id: m.id, p_ha: 999999 });
  igual(Math.abs(+(await ha('recebida_em', b)) - 86400) < 5, true);
  await rpc('portaria', 'v2_registrar', { p_id: b, p_morador_id: m.id });
  const c = novo();
  await rpc('portaria', 'v2_registrar', { p_id: c, p_morador_id: m.id });
  await rpc('portaria', 'v2_dar_baixa', { p_id: novo(), p_encomenda_id: c, p_ha: 3600 });
  igual(await um(`select retirada_em >= recebida_em from encomendas where id='${c}'`), 't');
});
t('duas sessões dando baixa juntas: uma grava, a outra fica sabendo quem levou', async () => {
  for (let i = 0; i < 15; i++) {
    const a = await pend(),
      r = await Promise.all(
        ['Ana', 'Beto', 'Caio'].map((n, k) =>
          rpc(k ? 'portaria' : 'gestao', 'v2_dar_baixa', { p_id: novo(), p_encomenda_id: a, p_retirada_por: n }),
        ),
      );
    igual(r.map((x) => x.situacao).sort(), ['baixada', 'ja_retirada', 'ja_retirada']);
    const v = r.find((x) => x.situacao === 'baixada').encomenda.retirada_por;
    igual([...new Set(r.map((x) => x.encomenda.retirada_por))], [v]);
    igual(await um(`select count(*) from operacoes where encomenda_id='${a}' and tipo='baixa'`), '1');
  }
});
t('repetir a mesma baixa devolve o resultado anterior', async () => {
  const a = await pend(),
    op = novo(),
    r = await rpc('portaria', 'v2_dar_baixa', { p_id: op, p_encomenda_id: a }),
    c = await rpc('portaria', 'v2_dar_baixa', { p_id: op, p_encomenda_id: a });
  igual([r.situacao, c.situacao, r.encomenda.retirada_em === c.encomenda.retirada_em], ['baixada', 'ja_gravada', true]);
});
t('repetir uma baixa que já foi desfeita não dá baixa de novo', async () => {
  const a = await pend(),
    op = novo(),
    r = await rpc('portaria', 'v2_dar_baixa', { p_id: op, p_encomenda_id: a });
  await rpc('portaria', 'v2_desfazer_baixa', {
    p_id: novo(),
    p_encomenda_id: a,
    p_retirada_em: r.encomenda.retirada_em,
  });
  igual((await rpc('portaria', 'v2_dar_baixa', { p_id: op, p_encomenda_id: a })).situacao, 'desfeita_depois');
  igual(await um(`select status from encomendas where id='${a}'`), 'recebida');
});
t('desfazer volta para a situação anterior e guarda quem, quando e a foto', async () => {
  const a = await pend();
  await sql(`update encomendas set status='notificada' where id='${a}'; select 1`);
  const op = novo(),
    r = await rpc('portaria', 'v2_dar_baixa', { p_id: op, p_encomenda_id: a, p_retirada_por: 'Fulano' });
  await foto(`retirada/${op}.jpg`);
  igual(await rpc('portaria', 'v2_anexar_foto', { p_operacao_id: op }), 'anexada');
  igual(
    (
      await rpc('portaria', 'v2_desfazer_baixa', {
        p_id: novo(),
        p_encomenda_id: a,
        p_retirada_em: '2020-01-01T00:00:00Z',
      })
    ).situacao,
    'baixa_mudou',
  );
  const d = novo(),
    f = await rpc('portaria', 'v2_desfazer_baixa', {
      p_id: d,
      p_encomenda_id: a,
      p_retirada_em: r.encomenda.retirada_em,
    });
  igual([f.situacao, f.encomenda.status, f.encomenda.comprovante ?? null], ['desfeita', 'notificada', null]);
  igual(
    (await rpc('portaria', 'v2_desfazer_baixa', { p_id: d, p_encomenda_id: a, p_retirada_em: r.encomenda.retirada_em }))
      .situacao,
    'desfeita',
  );
  igual(
    (
      await rpc('portaria', 'v2_desfazer_baixa', {
        p_id: novo(),
        p_encomenda_id: a,
        p_retirada_em: r.encomenda.retirada_em,
      })
    ).situacao,
    'ja_pendente',
  );
  const h = await rpc('portaria', 'v2_rastro', { p_encomenda_id: a });
  igual(
    h.map((x) => x.tipo),
    ['recebimento', 'baixa', 'baixa_desfeita'],
  );
  igual([h[2].detalhe.retirada_por, h[2].detalhe.comprovante, h[2].quem], ['Fulano', `retirada/${op}.jpg`, 'Portaria']);
});
t('desfazer é barrado quando o código já está com outra caixa pendente', async () => {
  const a = await pend(),
    r = await rpc('portaria', 'v2_dar_baixa', { p_id: novo(), p_encomenda_id: a }),
    c = await pend();
  await sql(`update encomendas set codigo_retirada='${r.encomenda.codigo}' where id='${c}'; select 1`);
  igual(
    (
      await rpc('portaria', 'v2_desfazer_baixa', {
        p_id: novo(),
        p_encomenda_id: a,
        p_retirada_em: r.encomenda.retirada_em,
      })
    ).situacao,
    'codigo_em_uso',
  );
});
t('código do cupom: pendente primeiro; se só houver retirada, diz quem levou; aceita ENC: e minúsculas', async () => {
  const a = await registrar();
  igual((await rpc('portaria', 'v2_por_codigo', { p_codigo: a.encomenda.codigo.toLowerCase() })).id, a.id);
  await rpc('portaria', 'v2_dar_baixa', { p_id: novo(), p_encomenda_id: a.id, p_retirada_por: 'Zé' });
  const r = await rpc('portaria', 'v2_por_codigo', { p_codigo: a.encomenda.codigo });
  igual([r.status, r.retirada_por], ['retirada', 'Zé']);
  igual(await rpc('portaria', 'v2_por_codigo', { p_codigo: '0000' }), null);
});

t('consultar uma operação diz se ela foi gravada', async () => {
  const r = await registrar(),
    q = (id) => rpc('portaria', 'v2_consultar_operacao', { p_id: id }),
    a = await q(r.id);
  igual([a.situacao, a.tipo, a.encomenda.codigo], ['gravada', 'recebimento', r.encomenda.codigo]);
  igual((await q(novo())).situacao, 'nao_gravada');
});

// ---------- fotos ----------
t('foto só é ligada depois de chegar; repetir não muda nada; nova versão substitui', async () => {
  const a = await pend(),
    op = novo();
  await rpc('portaria', 'v2_dar_baixa', { p_id: op, p_encomenda_id: a });
  igual(await rpc('portaria', 'v2_anexar_foto', { p_operacao_id: op }), 'foto_nao_chegou');
  await foto(`retirada/${op}.jpg`);
  igual(
    [
      await rpc('portaria', 'v2_anexar_foto', { p_operacao_id: op }),
      await rpc('portaria', 'v2_anexar_foto', { p_operacao_id: op }),
    ],
    ['anexada', 'anexada'],
  );
  await foto(`retirada/${op}-2.jpg`);
  await rpc('portaria', 'v2_anexar_foto', { p_operacao_id: op, p_versao: 2 });
  igual((await sql(`select foto_retirada_url a, assinatura_url b from encomendas where id='${a}'`))[0], {
    a: `retirada/${op}-2.jpg`,
    b: `retirada/${op}-2.jpg`,
  });
});
t('foto atrasada de uma baixa desfeita não cai na baixa seguinte', async () => {
  const a = await pend(),
    op1 = novo(),
    r = await rpc('portaria', 'v2_dar_baixa', { p_id: op1, p_encomenda_id: a });
  await rpc('portaria', 'v2_desfazer_baixa', {
    p_id: novo(),
    p_encomenda_id: a,
    p_retirada_em: r.encomenda.retirada_em,
  });
  await rpc('portaria', 'v2_dar_baixa', { p_id: novo(), p_encomenda_id: a });
  await foto(`retirada/${op1}.jpg`);
  igual(await rpc('portaria', 'v2_anexar_foto', { p_operacao_id: op1 }), 'baixa_mudou');
  igual(await um(`select foto_retirada_url from encomendas where id='${a}'`), null);
});
t('foto da etiqueta vai para o recebimento certo', async () => {
  const a = await pend();
  await foto(`recebimento/${a}.jpg`);
  igual(await rpc('portaria', 'v2_anexar_foto', { p_operacao_id: a }), 'anexada');
  igual(await um(`select foto_url from encomendas where id='${a}'`), `recebimento/${a}.jpg`);
  igual(await rpc('portaria', 'v2_anexar_foto', { p_operacao_id: novo() }), 'operacao_desconhecida');
});

// ---------- permissões ----------
const FS = {
  v2_abrir: {},
  v2_atualizar: {},
  v2_telefones: {},
  v2_historico: {},
  v2_por_codigo: { p_codigo: 'AAAA' },
  v2_rastro: { p_encomenda_id: novo() },
  v2_relatorio: {},
  v2_registrar: { p_id: novo(), p_morador_id: M[0].id },
  v2_dar_baixa: { p_id: novo(), p_encomenda_id: novo() },
  v2_desfazer_baixa: { p_id: novo(), p_encomenda_id: novo(), p_retirada_em: '2026-01-01' },
  v2_anexar_foto: { p_operacao_id: novo() },
  v2_marcar_impresso: { p_encomenda_id: novo() },
  v2_consultar_operacao: { p_id: novo() },
  v2_avisos: {},
  v2_excluir: { p_id: novo(), p_encomenda_id: novo() },
  v2_salvar_morador: { p_id: null, p_nome: 'X', p_apartamento: '1' },
  v2_importar_moradores: { p_linhas: [] },
  v2_avisar: {},
  v2_contato: { p_encomenda_id: novo() },
  v2_marcar_avisada: { p_encomenda_id: novo() },
  v2_parar_avisos: {},
  v2_proximo_aviso: { p_trabalhador: novo() },
  v2_concluir_aviso: { p_id: novo(), p_resultado: 'enviado' },
};
t('toda função v2_ existente está nesta lista de permissões', async () =>
  igual(
    (
      await sql(
        `select proname n from pg_proc where pronamespace='public'::regnamespace and proname like 'v2\\_%' order by 1`,
      )
    ).map((x) => x.n),
    Object.keys(FS).sort(),
  ),
);
t('sem login, nenhuma função responde', async () => {
  for (const [f, a] of Object.entries(FS)) igual(await nega(() => rpc('anon', f, a)), true, f);
});
t('conta sem perfil não consulta nem grava nada', async () => {
  for (const [f, a] of Object.entries(FS)) igual(await nega(() => rpc('semperfil', f, a)), true, f);
});
t(
  'Portaria não exclui, não cadastra, não importa e não mexe na fila do servidor; a Gestão também não mexe na fila',
  async () => {
    for (const f of [
      'v2_excluir',
      'v2_salvar_morador',
      'v2_importar_moradores',
      'v2_proximo_aviso',
      'v2_concluir_aviso',
    ])
      igual(await nega(() => rpc('portaria', f, FS[f])), true, f);
    for (const f of ['v2_proximo_aviso', 'v2_concluir_aviso'])
      igual(await nega(() => rpc('gestao', f, FS[f])), true, f);
  },
);
t('rastro e fila não são lidos nem alterados direto pela API', async () => {
  for (const tb of ['operacoes', 'avisos_fila', 'avisos_ritmo'])
    for (const p of ['anon', 'portaria', 'gestao'])
      for (const s of [`select * from public.${tb}`, `delete from public.${tb} where true`])
        igual(await nega(() => como(p, s)), true, p + ' ' + s);
  igual(await nega(() => como('gestao', `select central.pendentes()`)), true, 'esquema central');
});
t('Gestão exclui, com rastro do que existia; repetir não dá erro', async () => {
  const r = await registrar({ p_transportadora: 'Loggi' }),
    x = await rpc('gestao', 'v2_excluir', { p_id: novo(), p_encomenda_id: r.id }),
    y = await rpc('gestao', 'v2_excluir', { p_id: novo(), p_encomenda_id: r.id });
  igual([x.situacao, y.situacao], ['excluida', 'excluida']);
  const [o] = await sql(
    `select detalhe->>'codigo_retirada' c, detalhe->>'transportadora' t, feita_por from operacoes where encomenda_id='${r.id}' and tipo='exclusao'`,
  );
  igual(o, { c: r.encomenda.codigo, t: 'Loggi', feita_por: U.gestao });
  igual((await registrar({ p_id: r.id })).situacao, 'excluida');
});

// ---------- moradores e planilha ----------
t('cadastro avisa repetido, reativa arquivado e edita', async () => {
  const c = (a) => rpc('gestao', 'v2_salvar_morador', { p_id: null, p_bloco: '01', p_apartamento: '909', ...a }),
    a = await c({ p_nome: 'Ítalo Teste' });
  igual(a.situacao, 'salvo');
  igual((await c({ p_nome: ' italo teste ', p_telefone: '11 98888-0000' })).situacao, 'ja_existe');
  await sql(`update moradores set ativo=false where id='${a.morador.id}'; select 1`);
  igual((await c({ p_nome: 'ITALO TESTE', p_telefone: '11 90000-0001' })).situacao, 'reativado');
  igual(
    (await c({ p_id: a.morador.id, p_nome: 'Ítalo Teste Filho', p_apartamento: '910' })).morador.apartamento,
    '910',
  );
  igual(await nega(() => c({ p_nome: ' ' }), '22023'), true);
});
t(
  'planilha: telefone vazio não apaga, linha repetida entra uma vez, bloco 1 = 01, conferência = gravação',
  async () => {
    const A = await sql(
        `select * from moradores where ativo and telefone is not null and bloco='01' order by id limit 3`,
      ),
      L = [
        { nome: A[0].nome.toUpperCase(), apartamento: A[0].apartamento, bloco: '1', telefone: '' },
        { nome: A[1].nome, apartamento: A[1].apartamento, bloco: '01', telefone: '11 98888-7777' },
        { nome: 'Novo Da Planilha', apartamento: '777', bloco: '1', telefone: '' },
        { nome: 'novo da planilha', apartamento: '777', bloco: '01', telefone: '11 91111-2222' },
        { nome: '', apartamento: '1' },
      ];
    const c = await rpc('gestao', 'v2_importar_moradores', { p_linhas: L });
    igual([c.linhas, c.novos, c.atualizados, c.telefones_mantidos], [3, 1, 1, 1]);
    const antes = await um(`select count(*) from moradores`),
      g = await rpc('gestao', 'v2_importar_moradores', { p_linhas: L, p_aplicar: true, p_arquivo: 'teste.xlsx' });
    igual([g.novos, g.atualizados, g.arquivados], [1, 1, 0]);
    igual(await um(`select telefone from moradores where id='${A[0].id}'`), A[0].telefone, 'telefone vazio apagou:');
    igual(await um(`select telefone from moradores where id='${A[1].id}'`), '11 98888-7777');
    const n = await sql(`select bloco, telefone from moradores where nome_normalizado='novo da planilha'`);
    igual(n, [{ bloco: '01', telefone: '11 91111-2222' }]);
    igual(+(await um(`select count(*) from moradores`)) - +antes, 1);
    const d = await rpc('gestao', 'v2_importar_moradores', { p_linhas: L, p_aplicar: true });
    igual([d.novos, d.atualizados], [0, 0], 'segunda vez:');
    igual(
      await um(`select total_novos||'/'||total_atualizados from uploads_planilha where arquivo_nome='teste.xlsx'`),
      '1/1',
    );
  },
);
t('planilha: com um cadastro em uso e outro arquivado da mesma pessoa, vale o que está em uso', async () => {
  const [m] = await sql(
    `select * from moradores where ativo and bloco='01' and id in (select morador_id from encomendas where status<>'retirada') order by id limit 1`,
  );
  await sql(
    `insert into moradores(nome, apartamento, bloco, nome_normalizado, ativo, telefone) values (${lit(m.nome)}, ${lit(m.apartamento)}, '1', ${lit(m.nome_normalizado)}, false, '11 90000-0000'); select 1`,
  );
  const todos = await sql(`select nome, apartamento, bloco, telefone from moradores where ativo order by id`),
    c = await rpc('gestao', 'v2_importar_moradores', { p_linhas: todos, p_arquivar: true });
  igual([c.novos, c.arquivar, c.atualizados], [0, 0, 0]);
  await rpc('gestao', 'v2_importar_moradores', { p_linhas: todos, p_arquivar: true, p_aplicar: true });
  igual(await um(`select ativo from moradores where id='${m.id}'`), 't');
  igual(
    await um(
      `select count(*) from moradores where ativo and nome_normalizado=${lit(m.nome_normalizado)} and apartamento=${lit(m.apartamento)}`,
    ),
    '1',
  );
});
t('telefone: sem o campo não mexe, vazio apaga; planilha não troca um que serve por um que não serve', async () => {
  const [m] = await sql(
      `select * from moradores where ativo and central.telefone_wa(telefone) is not null order by id desc limit 1`,
    ),
    salvar = (a) =>
      rpc('gestao', 'v2_salvar_morador', {
        p_id: m.id,
        p_nome: m.nome,
        p_apartamento: m.apartamento,
        p_bloco: m.bloco,
        ...a,
      }),
    fone = () => um(`select telefone from moradores where id='${m.id}'`),
    linha = [{ nome: m.nome, apartamento: m.apartamento, bloco: m.bloco, telefone: '5.51191E+12' }];
  await salvar({});
  igual(await fone(), m.telefone, 'sem o campo:');
  const c = await rpc('gestao', 'v2_importar_moradores', { p_linhas: linha, p_aplicar: true });
  igual([c.atualizados, c.telefones_mantidos], [0, 1]);
  igual(await fone(), m.telefone, 'planilha com número estragado:');
  await salvar({ p_telefone: '' });
  igual(await fone(), null, 'campo vazio:');
});
t('histórico de encomenda antiga continua mostrando quando ela chegou, depois da baixa pela versão 2', async () => {
  const [e] = await sql(
    `select e.id from encomendas e where status='notificada' and not exists (select 1 from operacoes o where o.encomenda_id=e.id) and exists (select 1 from historico_status h where h.encomenda_id=e.id) order by recebida_em limit 1`,
  );
  await rpc('portaria', 'v2_dar_baixa', { p_id: novo(), p_encomenda_id: e.id });
  const v = (await rpc('portaria', 'v2_rastro', { p_encomenda_id: e.id }))
    .map((x) => x.tipo)
    .filter((x) => !/^aviso/.test(x));
  igual(v, ['recebimento', 'baixa']);
});
t(
  'resposta perdida: repetir o cadastro, a planilha ou o "já foi avisado" devolve o resultado da primeira vez',
  async () => {
    const c = {
        p_id: null,
        p_nome: 'Repetida Teste',
        p_apartamento: '911',
        p_bloco: '02',
        p_telefone: '11 97777-0000',
      },
      a = await rpc('gestao', 'v2_salvar_morador', c),
      b = await rpc('gestao', 'v2_salvar_morador', c);
    igual([b.situacao, b.morador.id], ['salvo', a.morador.id]);
    const p = {
        p_linhas: [{ nome: 'Da Planilha Repetida', apartamento: '912', bloco: '02', telefone: '' }],
        p_aplicar: true,
        p_arquivo: 'repetida.xlsx',
      },
      x = await rpc('gestao', 'v2_importar_moradores', p),
      y = await rpc('gestao', 'v2_importar_moradores', p);
    igual([x.novos, y.novos, y.aplicado], [1, 1, true]);
    igual(await um(`select count(*) from uploads_planilha where arquivo_nome='repetida.xlsx'`), '1');
    const [e] = await sql(`select id from encomendas where status='notificada' order by random() limit 1`),
      n = () => um(`select count(*) from notificacoes where encomenda_id='${e.id}'`),
      antes = +(await n());
    for (let i = 0; i < 2; i++) await rpc('portaria', 'v2_marcar_avisada', { p_encomenda_id: e.id });
    igual(+(await n()) - antes, 1);
  },
);
t('a tela dos outros aparelhos percebe: retirada excluída, "já foi avisado" e virada do dia', async () => {
  const marca = async () => (await rpc('portaria', 'v2_abrir')).marca,
    [saiu] = await sql(`select id from encomendas where status='retirada' order by random() limit 1`),
    [avisada] = await sql(
      `select e.id from encomendas e join moradores m on m.id=e.morador_id where status='notificada' and central.telefone_wa(m.telefone) is not null order by random() limit 1`,
    );
  let a = await marca();
  await rpc('gestao', 'v2_excluir', { p_id: novo(), p_encomenda_id: saiu.id });
  igual((await marca()) === a, false, 'excluir retirada:');
  await sql(
    `insert into avisos_fila(encomenda_id, tipo, situacao, terminado_em) values ('${avisada.id}', 'reaviso', 'falhou', now() - interval '1 hour'); select 1`,
  );
  a = await marca();
  await rpc('portaria', 'v2_marcar_avisada', { p_encomenda_id: avisada.id });
  igual((await marca()) === a, false, 'já foi avisado:');
  igual(
    (await rpc('gestao', 'v2_atualizar', { p_marca: await marca() })).papel,
    'gestao',
    'resposta "igual" diz o papel:',
  );
});
t('planilha completa: arquiva quem não veio e traz de volta quem voltou', async () => {
  const todos = await sql(`select nome, apartamento, bloco, telefone from moradores where ativo order by id`),
    fora = todos.pop(),
    volta = (
      await sql(
        `select nome, apartamento, bloco, telefone, id from moradores where not ativo and bloco is not null limit 1`,
      )
    )[0];
  if (volta) todos.push(volta);
  const c = await rpc('gestao', 'v2_importar_moradores', { p_linhas: todos, p_arquivar: true });
  igual([c.novos, c.arquivar, c.atualizados], [0, 1, volta ? 1 : 0]);
  await rpc('gestao', 'v2_importar_moradores', { p_linhas: todos, p_arquivar: true, p_aplicar: true });
  igual(
    await um(
      `select ativo from moradores where nome=${lit(fora.nome)} and apartamento=${lit(fora.apartamento)} and bloco=${lit(fora.bloco)}`,
    ),
    'f',
  );
  if (volta) igual(await um(`select ativo from moradores where id='${volta.id}'`), 't');
  const v = await rpc('gestao', 'v2_importar_moradores', { p_linhas: [...todos, fora], p_aplicar: true });
  igual(v.atualizados, 1);
});
t('normalização do nome é idêntica à da página atual', async () => {
  const js = (s) =>
      (s || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .trim(),
    nomes = ["  João D'Ávila  ", 'ÇÃO Ñandú', 'Müller-Größe', 'Lúcia  Dupla', 'ÉÈÊË ÍÌ', 'º ª Teste', 'Αθήνα'];
  for (const n of nomes) igual(await um(`select central.limpar(${lit(n)})`), js(n));
});

// ---------- leituras ----------
t('abrir traz moradores ativos, todas as pendentes e as contagens; atualizar sem mudança é leve', async () => {
  const a = await rpc('portaria', 'v2_abrir');
  igual(
    [a.papel, a.moradores.length, a.pendentes.length],
    [
      'portaria',
      +(await um(`select count(*) from moradores where ativo`)),
      +(await um(`select count(*) from encomendas where status<>'retirada'`)),
    ],
  );
  vale(!JSON.stringify(a).includes('telefone'), 'telefone não deveria vir na abertura');
  const c = await rpc('portaria', 'v2_atualizar', { p_marca: a.marca });
  igual([c.igual, 'pendentes' in c], [true, false]);
  await registrar();
  const d = await rpc('portaria', 'v2_atualizar', { p_marca: a.marca });
  igual([d.igual ?? null, d.pendentes.length], [null, a.pendentes.length + 1]);
});
t(
  'atualizar traz só o que mudou: nova, alterada, retirada, excluída e com aviso; morador alterado traz tudo',
  async () => {
    for (const [tb, g] of [
      ['moradores', 'trg_moradores_updated'],
      ['encomendas', 'trg_encomendas_updated'],
    ])
      await sql(
        `alter table ${tb} disable trigger ${g}; update ${tb} set updated_at=now()-interval '1 hour' where updated_at>now()-interval '5 minutes'; alter table ${tb} enable trigger ${g}`,
      ); // como se os outros testes tivessem sido há uma hora
    const a = await rpc('portaria', 'v2_abrir'),
      tela = new Map(a.pendentes.map((x) => [x.id, x]));
    const aplicar = (r) => {
      for (const id of r.mexidas) tela.delete(id);
      for (const x of r.pendentes) tela.set(x.id, x);
    };
    const [nova, sai, some, avisa] = [await registrar(), await registrar(), await registrar(), await registrar()].map(
        (x) => x.encomenda,
      ),
      alvo = a.pendentes.at(-1).id;
    let r = await rpc('portaria', 'v2_atualizar', { p_marca: a.marca, p_desde: a.agora });
    aplicar(r);
    vale(r.mexidas.length <= 80 && !('moradores' in r), `veio demais: ${r.mexidas.length}`);
    vale(tela.has(nova.id) && tela.has(some.id), 'nova não veio');
    await rpc('portaria', 'v2_dar_baixa', { p_id: novo(), p_encomenda_id: sai.id });
    await rpc('gestao', 'v2_excluir', { p_id: novo(), p_encomenda_id: some.id });
    await rpc('portaria', 'v2_marcar_impresso', { p_encomenda_id: alvo });
    await sql(
      `insert into avisos_fila(encomenda_id, tipo, situacao, motivo, terminado_em) values ('${avisa.id}', 'chegada', 'falhou', 'teste', now())`,
    );
    r = await rpc('portaria', 'v2_atualizar', { p_marca: r.marca, p_desde: r.agora });
    aplicar(r);
    igual(
      [tela.has(sai.id), tela.has(some.id), tela.get(alvo).impresso, tela.get(avisa.id).aviso],
      [false, false, true, 'falhou'],
    );
    igual([r.totais.pendentes, r.totais.moradores], [tela.size, a.moradores.length]);
    const cheia = (await rpc('portaria', 'v2_abrir')).pendentes,
      chave = (v) => v.map((x) => JSON.stringify(x)).sort();
    igual(chave([...tela.values()]), chave(cheia), 'o que a tela tem difere do banco:');
    await sql(`update moradores set nome=nome where id='${M[0].id}'`);
    r = await rpc('portaria', 'v2_atualizar', { p_marca: r.marca, p_desde: r.agora });
    vale(Array.isArray(r.moradores) && !r.mexidas, 'mudança em morador deveria trazer tudo');
    const v = await rpc('portaria', 'v2_atualizar', {
      p_marca: 'antiga',
      p_desde: new Date(Date.now() - 36e5).toISOString(),
    });
    vale(Array.isArray(v.moradores), 'parada há 1 hora deveria trazer tudo');
  },
);
t('contagens iguais às da página atual (fuso de São Paulo)', async () => {
  const c = (await rpc('portaria', 'v2_abrir')).contagens,
    sp = `at time zone 'America/Sao_Paulo'`;
  igual([c.recebidas_hoje, c.retiradas_hoje, c.recebidas_mes].map(String), [
    await um(`select count(*) from encomendas where (recebida_em ${sp})::date=(now() ${sp})::date`),
    await um(
      `select count(*) from encomendas where status='retirada' and (retirada_em ${sp})::date=(now() ${sp})::date`,
    ),
    await um(`select count(*) from encomendas where to_char(recebida_em ${sp},'YYYYMM')=to_char(now() ${sp},'YYYYMM')`),
  ]);
});
t('histórico pagina sem pular nem repetir e acha por nome, apto+bloco, código e rastreio', async () => {
  const ids = [];
  let r,
    a = null,
    i = null;
  do {
    r = await rpc('portaria', 'v2_historico', { p_filtro: 'retiradas_hoje', p_limite: 7, p_antes: a, p_antes_id: i });
    ids.push(...r.linhas.map((x) => x.id));
    a = r.linhas.at(-1)?.retirada_em;
    i = r.linhas.at(-1)?.id;
  } while (r.mais);
  igual(
    [ids.length, new Set(ids).size],
    [+(await um(`select count(*) from encomendas where status='retirada' and retirada_em>=central.dia()`)), ids.length],
  );
  const [e] = await sql(
      `select e.id, e.codigo_retirada c, e.codigo_rastreio r, m.nome, m.apartamento a, m.bloco b from encomendas e join moradores m on m.id=e.morador_id where e.status='retirada' and e.codigo_rastreio is not null and m.nome like '%ã%' order by e.recebida_em limit 1`,
    ),
    acha = async (q) =>
      (await rpc('portaria', 'v2_historico', { p_busca: q, p_limite: 200 })).linhas.some((x) => x.id === e.id);
  for (const q of [e.c, e.r.slice(-8), `${e.a} ${+e.b}`, `apto ${e.a} bloco ${e.b}`])
    vale(await acha(q), 'não achou por ' + q);
  for (const q of [e.c, e.r.slice(-8)]) {
    const L = (await rpc('portaria', 'v2_historico', { p_busca: q, p_limite: 200 })).linhas;
    vale(L.length < 5, `${q} trouxe ${L.length} encomendas`);
  }
  vale(
    (await rpc('portaria', 'v2_historico', { p_busca: `${e.nome.split(' ')[0]} ${e.r.slice(-6)}` })).linhas.some(
      (x) => x.id === e.id,
    ),
    'nome + final do rastreio',
  );
  const todas = await rpc('portaria', 'v2_historico', { p_busca: e.nome.toUpperCase(), p_limite: 200 });
  vale(
    todas.linhas.length && todas.linhas.every((x) => x.nome?.includes(e.nome)),
    'busca por nome trouxe quem não devia',
  );
  igual((await sql(`select central.palavras('Maria de Souza, apto 101') a, central.palavras('dos') b`))[0], {
    a: '{maria,souza,101}',
    b: '{dos}',
  });
  const sem = await um(`select id from encomendas where morador_id is null and status='retirada' limit 1`);
  if (sem)
    vale(
      !(await rpc('portaria', 'v2_historico', { p_busca: 'zzz inexistente', p_limite: 200 })).linhas.length,
      'busca sem resultado trouxe encomenda de morador removido',
    );
});
t('relatório confere com a contagem direta e traz tudo quando pedido', async () => {
  const r = await rpc('portaria', 'v2_relatorio', {
      p_situacao: 'retiradas',
      p_dias: 30,
      p_bloco: '02',
      p_limite: 100000,
    }),
    q = +(await um(
      `select count(*) from encomendas e join moradores m on m.id=e.morador_id where e.status='retirada' and m.bloco='02' and e.recebida_em>=now()-interval '30 days'`,
    ));
  igual([r.total, r.retiradas, r.linhas.length], [q, q, q]);
  const c = await rpc('portaria', 'v2_relatorio', { p_limite: 200 });
  igual([c.linhas.length, c.total], [200, +(await um(`select count(*) from encomendas`))]);
});

// ---------- avisos ----------
const servidor = (t) => rpc('servidor', 'v2_proximo_aviso', { p_trabalhador: t }),
  semEspera = () => sql(`update avisos_ritmo set proximo_em=now(); select 1`);
t('avisar todos põe na fila quem falta, uma vez só, e pula sem telefone', async () => {
  await sql(`update avisos_fila set situacao='cancelado' where situacao in ('na_fila','enviando'); select 1`);
  const [c] = await sql(
      `select count(*) filter (where central.telefone_wa(m.telefone) is not null) com, count(*) filter (where central.telefone_wa(m.telefone) is null) sem from encomendas e join moradores m on m.id=e.morador_id where e.status='recebida'`,
    ),
    [x, y] = await Promise.all([1, 2].map(() => rpc('portaria', 'v2_avisar', { p_fora_de_hora: true })));
  igual([x.postos + y.postos, x.sem_telefone], [+c.com, +c.sem]);
  vale(+c.com > 5, 'poucos para testar');
});
t('um trabalhador por vez; quem retirou não recebe; enviado vira avisada com registro', async () => {
  const w1 = novo(),
    w2 = novo();
  igual((await servidor(w1)).acao, 'esperar');
  igual((await servidor(w2)).acao, 'ocupado');
  await semEspera();
  const prox = await sql(
    `select f.encomenda_id e, f.id from avisos_fila f where situacao='na_fila' order by n limit 2`,
  );
  await rpc('portaria', 'v2_dar_baixa', { p_id: novo(), p_encomenda_id: prox[0].e });
  igual(
    await um(`select situacao||':'||motivo from avisos_fila where id='${prox[0].id}'`),
    'cancelado:retirada antes do envio',
  );
  const a = await servidor(w1);
  igual([a.acao, a.id], ['enviar', prox[1].id]);
  vale(/^55\d{10,11}$/.test(a.numero), 'número ' + a.numero);
  igual(
    await rpc('servidor', 'v2_concluir_aviso', { p_id: a.id, p_resultado: 'enviado', p_provedor_id: 'ABC' }),
    'enviado',
  );
  igual(await rpc('servidor', 'v2_concluir_aviso', { p_id: a.id, p_resultado: 'enviado' }), 'ja_concluido');
  igual(
    (
      await sql(
        `select e.status, (select count(*) from notificacoes n where n.encomenda_id=e.id and status_envio='enviada' and provider_sid='ABC') n from encomendas e where id='${prox[1].e}'`,
      )
    )[0],
    { status: 'notificada', n: '1' },
  );
  const p = await servidor(w1);
  igual(p.acao, 'esperar');
  vale(p.ms > 6000 && p.ms <= 20000, 'intervalo ' + p.ms);
});
t('baixa durante o envio: o aviso termina sem desfazer a baixa', async () => {
  const w = await um(`select trabalhador from avisos_ritmo`);
  await semEspera();
  const a = await servidor(w),
    e = await um(`select encomenda_id from avisos_fila where id='${a.id}'`);
  await rpc('portaria', 'v2_dar_baixa', { p_id: novo(), p_encomenda_id: e });
  await rpc('servidor', 'v2_concluir_aviso', { p_id: a.id, p_resultado: 'enviado' });
  igual(await um(`select status from encomendas where id='${e}'`), 'retirada');
});
t('falha fica registrada com o motivo, aparece na tela e pode ser reenviada', async () => {
  const w = await um(`select trabalhador from avisos_ritmo`);
  await semEspera();
  const a = await servidor(w);
  await rpc('servidor', 'v2_concluir_aviso', { p_id: a.id, p_resultado: 'falhou', p_motivo: 'número não existe' });
  const e = await um(`select encomenda_id from avisos_fila where id='${a.id}'`),
    v = (await rpc('portaria', 'v2_abrir')).avisos.com_problema.find((x) => x.encomenda_id === e);
  igual([v.situacao, v.motivo], ['falhou', 'número não existe']);
  igual(await um(`select status from encomendas where id='${e}'`), 'recebida');
  igual((await rpc('portaria', 'v2_avisar', { p_encomenda_id: e, p_fora_de_hora: true })).postos, 1);
  vale(
    !(await rpc('portaria', 'v2_abrir')).avisos.com_problema.some((x) => x.encomenda_id === e),
    'continuou como problema',
  );
});
t('envio interrompido vira "incerto" e nunca é reenviado sozinho', async () => {
  const w = await um(`select trabalhador from avisos_ritmo`);
  await semEspera();
  const a = await servidor(w);
  await sql(
    `update avisos_fila set enviando_desde=now()-interval '5 minutes' where id='${a.id}'; update avisos_ritmo set trabalhador_ate=now()-interval '1 minute'; select 1`,
  );
  const w2 = novo();
  await servidor(w2);
  igual(await um(`select situacao from avisos_fila where id='${a.id}'`), 'incerto');
  igual(
    await um(
      `select count(*) from avisos_fila where encomenda_id=(select encomenda_id from avisos_fila where id='${a.id}') and situacao='na_fila'`,
    ),
    '0',
  );
});
t('parar cancela o que falta; pausa longa a cada N mensagens', async () => {
  const w = await um(`select trabalhador from avisos_ritmo`);
  await sql(`update avisos_ritmo set seguidos=9; select 1`);
  await semEspera();
  const a = await servidor(w);
  await rpc('servidor', 'v2_concluir_aviso', { p_id: a.id, p_resultado: 'enviado' });
  const p = await servidor(w);
  vale(p.ms > 97000 && p.ms <= 110500, 'pausa ' + p.ms);
  const n = +(await um(`select count(*) from avisos_fila where situacao='na_fila'`)),
    r = await rpc('portaria', 'v2_parar_avisos');
  igual([r.parados, r.avisos.na_fila], [n, 0]);
  igual((await servidor(w)).acao, 'fim');
});
t('reaviso: só 7 dias ou mais e nunca duas vezes no mesmo dia, mesmo que a página atual tenha avisado', async () => {
  const paradas = `encomendas e join moradores m on m.id=e.morador_id where e.status<>'retirada' and e.recebida_em<=now()-interval '7 days'`,
    comFone = `${paradas} and central.telefone_wa(m.telefone) is not null`,
    recente = `exists (select 1 from notificacoes n where n.encomenda_id=e.id and n.status_envio<>'falha' and n.enviada_em>now()-interval '20 hours')`;
  // duas avisadas há uma hora: uma de quem tem telefone e outra de quem não tem
  for (const quais of [comFone, `${paradas} and central.telefone_wa(m.telefone) is null`])
    await sql(
      `insert into notificacoes(encomenda_id,status_envio,enviada_em) select e.id,'enviada',now()-interval '1 hour' from ${quais} limit 1 returning 1`,
    );
  const faltam = +(await um(`select count(*) from ${comFone} and not ${recente}`)),
    r = await rpc('portaria', 'v2_avisar', { p_tipo: 'reaviso', p_fora_de_hora: true });
  vale(
    faltam > 0 && faltam < +(await um(`select count(*) from ${comFone}`)),
    'faltou uma avisada há pouco para este teste',
  );
  igual(r.postos, faltam);
  igual(
    await um(
      `select count(*) from ${paradas} and ${recente} and exists (select 1 from avisos_fila f where f.encomenda_id=e.id and f.situacao='na_fila')`,
    ),
    '0',
    'avisada há pouco e posta de novo na fila',
  );
  await rpc('portaria', 'v2_parar_avisos');
});
t('"avisar todos" não repete um aviso incerto; só reenvia se o porteiro mandar', async () => {
  const a = (
    await sql(
      `select f.id, f.encomenda_id from avisos_fila f join encomendas e on e.id=f.encomenda_id and e.status='recebida' where f.situacao='incerto' and not exists (select 1 from avisos_fila g where g.encomenda_id=f.encomenda_id and g.n>f.n) limit 1`,
    )
  )[0];
  vale(a, 'faltou um aviso incerto para este teste');
  const vivos = () =>
    um(`select count(*) from avisos_fila where encomenda_id='${a.encomenda_id}' and situacao='na_fila'`);
  await rpc('portaria', 'v2_avisar', { p_tipo: 'chegada', p_fora_de_hora: true });
  igual(await vivos(), '0', 'todos');
  await rpc('portaria', 'v2_avisar', { p_tipo: 'chegada', p_encomenda_id: a.encomenda_id, p_fora_de_hora: true });
  igual(await vivos(), '1', 'um só');
});
t(
  'avisada pela página atual, com o relógio do aparelho errado: não sai mensagem em dobro nem fica como problema',
  async () => {
    await rpc('portaria', 'v2_parar_avisos');
    await sql(
      `update encomendas set status='notificada' where status='recebida'; update avisos_ritmo set proximo_em=now(), trabalhador=null, trabalhador_ate=null; select 1`,
    );
    const [m] = await sql(`select id from moradores where ativo and central.telefone_wa(telefone) is not null limit 1`),
      nova = async () => (await rpc('portaria', 'v2_registrar', { p_id: novo(), p_morador_id: m.id })).encomenda.id,
      pelaAtual = (id) =>
        sql(
          `insert into notificacoes(encomenda_id, morador_id, status_envio, enviada_em) values ('${id}', '${m.id}', 'enviada', now() - interval '3 minutes'); select 1`,
        ),
      a = await nova();
    await rpc('portaria', 'v2_avisar', { p_encomenda_id: a, p_fora_de_hora: true });
    await pelaAtual(a);
    await sql(`update avisos_ritmo set proximo_em=now(); select 1`);
    igual((await rpc('servidor', 'v2_proximo_aviso', { p_trabalhador: novo() })).acao, 'fim');
    const b = await nova(),
      aviso = async () => (await rpc('portaria', 'v2_abrir')).pendentes.find((x) => x.id === b).aviso;
    await sql(
      `insert into avisos_fila(encomenda_id, tipo, situacao, terminado_em) values ('${b}', 'chegada', 'falhou', now() - interval '1 minute'); select 1`,
    );
    igual(await aviso(), 'falhou');
    await pelaAtual(b);
    igual(await aviso(), undefined);
    igual(
      (await rpc('portaria', 'v2_avisos')).com_problema.some((x) => x.encomenda_id === b),
      false,
    );
  },
);
t('aviso já dado pela página atual depois do pedido é cancelado, não repetido', async () => {
  await rpc('portaria', 'v2_parar_avisos');
  const m = (await sql(`select id from moradores where ativo and telefone='11 98888-7777'`))[0],
    a = await registrar({ p_morador_id: m.id });
  await rpc('portaria', 'v2_avisar', { p_encomenda_id: a.id, p_fora_de_hora: true });
  await sql(
    `insert into notificacoes(encomenda_id,morador_id,canal,telefone_destino,status_envio,enviada_em) values ('${a.id}','${m.id}','whatsapp','x','enviada',now()+interval '1 second'); update avisos_ritmo set trabalhador_ate=null, trabalhador=null; select 1`,
  );
  await semEspera();
  await servidor(novo());
  igual((await sql(`select situacao, motivo from avisos_fila where encomenda_id='${a.id}'`))[0], {
    situacao: 'cancelado',
    motivo: 'já avisado por outro aparelho',
  });
});
t('WhatsApp fora do ar: para a fila e devolve o resto para "Falta avisar"', async () => {
  await rpc('portaria', 'v2_parar_avisos');
  const m = (await sql(`select id from moradores where ativo and telefone='11 98888-7777'`))[0];
  for (let i = 0; i < 3; i++) await registrar({ p_morador_id: m.id });
  await rpc('portaria', 'v2_avisar', { p_fora_de_hora: true });
  await sql(`update avisos_ritmo set trabalhador_ate=null, trabalhador=null; select 1`);
  await semEspera();
  const a = await servidor(novo());
  igual(a.acao, 'enviar');
  igual(
    await rpc('servidor', 'v2_concluir_aviso', {
      p_id: a.id,
      p_resultado: 'falhou',
      p_motivo: 'desconectado',
      p_parar: true,
    }),
    'falhou',
  );
  const v = await rpc('portaria', 'v2_avisos');
  igual([v.na_fila, v.com_problema.some((x) => x.id === a.id)], [0, true]);
  vale(
    +(await um(`select count(*) from avisos_fila where situacao='cancelado' and motivo='desconectado'`)) >= 2,
    'o resto não foi cancelado',
  );
  igual(
    await um(`select status from encomendas where id=(select encomenda_id from avisos_fila where id='${a.id}')`),
    'recebida',
  );
});
t('passou das 21h: o que falta não sai no dia seguinte de surpresa', async () => {
  await rpc('portaria', 'v2_avisar', { p_fora_de_hora: true });
  const antes = await um(`select pg_get_functiondef('central.hora()'::regprocedure)`);
  await sql(
    `create or replace function central.hora() returns int language sql stable as $$ select 21 $$; update avisos_ritmo set fora_de_hora_ate=null, trabalhador=null, trabalhador_ate=null; select 1`,
  );
  try {
    igual((await rpc('portaria', 'v2_avisar', {})).situacao, 'fora_do_horario');
    await semEspera();
    igual((await servidor(novo())).acao, 'fora_do_horario');
    igual((await rpc('portaria', 'v2_avisos')).na_fila, 0);
  } finally {
    await sql(antes + '; select 1');
  }
});
t('"já avisei" tira o aviso com problema da lista', async () => {
  const a = await registrar();
  await sql(`insert into avisos_fila(encomenda_id,tipo,situacao) values ('${a.id}','chegada','incerto'); select 1`);
  const tem = async () => (await rpc('portaria', 'v2_avisos')).com_problema.some((x) => x.encomenda_id === a.id);
  igual(await tem(), true);
  await rpc('portaria', 'v2_marcar_avisada', { p_encomenda_id: a.id });
  igual(await tem(), false);
});
t('aviso manual pelo aparelho: devolve só o telefone daquele morador e marca como avisada', async () => {
  const m = (await sql(`select id, telefone from moradores where ativo and telefone='11 98888-7777'`))[0],
    a = await registrar({ p_morador_id: m.id });
  igual(await rpc('portaria', 'v2_contato', { p_encomenda_id: a.id }), { numero: '5511988887777' });
  const r = await rpc('portaria', 'v2_marcar_avisada', { p_encomenda_id: a.id });
  igual([r.situacao, r.encomenda.status], ['avisada', 'notificada']);
});
t('telefones: regras de formato', async () => {
  const c = {
    '11 91234-5678': '5511912345678',
    '+55 (11) 91234-5678': '5511912345678',
    1234: null,
    '': null,
    '55 91234-5678': '5555912345678',
    '011 91234-5678': '5511912345678',
    '11 91234-5678 / 11 95555-4444': '5511912345678',
    '3333-4444 ou 11 95555-4444': '5511955554444',
    '(11) 3333-4444': '551133334444',
    '55 3333-4444': '555533334444',
    5511912345678: '5511912345678',
  };
  for (const [k, v] of Object.entries(c)) igual(await um(`select central.telefone_wa(${lit(k)})`), v, k);
});

// ---------- página atual sobre o banco migrado ----------
t('comandos exatos da página atual continuam valendo e deixam rastro', async () => {
  const temRegra = +(await um(`select count(*) from pg_policies where tablename='encomendas'`));
  const p = temRegra ? (s) => como('gestao', s).then((r) => r.linhas) : sql,
    m = mor().id;
  const [e] = await p(
    `insert into encomendas(morador_id,transportadora,codigo_rastreio,codigo_retirada,peso,observacoes,foto_url,porteiro_recebeu,status) values ('${m}','Correios',null,'0TST',null,null,null,null,'recebida') returning *`,
  );
  vale(e.id && !('n' in e), 'colunas');
  await p(`update encomendas set foto_url='recebimento/x.jpg' where id='${e.id}'`);
  await p(`update encomendas set impresso=true, impresso_em=now() where id='${e.id}'`);
  await p(`update encomendas set status='notificada' where id='${e.id}' and status='recebida'`);
  await p(
    `insert into notificacoes(encomenda_id,morador_id,canal,telefone_destino,status_envio,enviada_em) values ('${e.id}','${m}','whatsapp','11900000000','enviada',now())`,
  );
  await p(
    `update encomendas set status='retirada',retirada_por='João',retirada_em='2026-12-22T10:00:00Z',foto_retirada_url='retirada/p1.jpg',assinatura_url='retirada/p1.jpg' where id='${e.id}'`,
  );
  await p(
    `update encomendas set status='retirada',retirada_por='Maria',retirada_em='2026-12-22T11:00:00Z',foto_retirada_url='retirada/p2.jpg',assinatura_url='retirada/p2.jpg' where id='${e.id}'`,
  );
  igual(
    (await sql(`select retirada_por from encomendas where id='${e.id}'`))[0].retirada_por,
    'Maria',
    'comportamento atual preservado:',
  );
  await p(
    `update encomendas set status='recebida',retirada_por=null,retirada_em=null,foto_retirada_url=null,assinatura_url=null where id='${e.id}'`,
  );
  await p(`delete from encomendas where id='${e.id}'`);
  igual(await um(`select count(*) from encomendas where id='${e.id}'`), '0');
  igual(
    (
      await sql(
        `select tipo, origem, detalhe->>'retirada_por' q, detalhe->>'comprovante' c from operacoes where encomenda_id='${e.id}' order by n`,
      )
    ).map((x) => [x.tipo, x.origem, x.q, x.c]),
    [
      ['recebimento', 'pagina_atual', null, null],
      ['baixa', 'pagina_atual', null, null],
      ['baixa_trocada', 'pagina_atual', 'João', 'retirada/p1.jpg'],
      ['baixa_desfeita', 'pagina_atual', 'Maria', 'retirada/p2.jpg'],
      ['exclusao', 'pagina_atual', null, null],
    ],
  );
});
t('se o rastro falhar, a gravação da página atual não falha', async () => {
  await sql(`alter table operacoes rename to operacoes_x; select 1`);
  try {
    const m = mor().id,
      [e] = await sql(`insert into encomendas(morador_id,codigo_retirada) values ('${m}','0TS2') returning id`);
    await sql(`delete from encomendas where id='${e.id}'; select 1`);
  } finally {
    await sql(`alter table operacoes_x rename to operacoes; select 1`);
  }
});
t('estrutura das tabelas da página atual não mudou', async () => {
  const base = readFileSync(new URL('../../supabase/base/estrutura.sql', import.meta.url), 'utf8');
  for (const tb of ['encomendas', 'moradores', 'historico_status', 'notificacoes', 'perfis', 'uploads_planilha']) {
    const def = base
      .match(new RegExp(`create table public.${tb} \\(([\\s\\S]*?)\\n\\);`))[1]
      .trim()
      .split('\n')
      .map((l) => l.trim().split(/\s+/)[0]);
    igual(
      (
        await sql(
          `select column_name c from information_schema.columns where table_schema='public' and table_name='${tb}' order by ordinal_position`,
        )
      ).map((x) => x.c),
      def,
      tb,
    );
  }
});

const so = process.argv[3];
for (const [n, f] of T) {
  if (so && !n.includes(so)) continue;
  try {
    await f();
    ok++;
    console.log('ok   ' + n);
  } catch (e) {
    ruim++;
    console.log('ERRO ' + n + '\n       ' + (e.message || e).slice(0, 600));
  }
}
console.log(`\n${ok} ok, ${ruim} com erro`);
b.fechar();
process.exit(ruim ? 1 : 0);
