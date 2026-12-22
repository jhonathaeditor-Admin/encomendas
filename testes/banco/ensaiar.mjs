// Ensaia a migração numa cópia descartável, com dados fictícios no formato antigo:
// confere tudo antes/depois, grava "como a página atual" durante a migração, desfaz e aplica de novo.
// Uso: node testes/banco/ensaiar.mjs <banco-modelo-no-estado-atual>
import { spawnSync, spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import crypto from 'node:crypto';
import { Banco } from '../servidor/pg.mjs';
const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..'),
  modelo = process.argv[2] || 'antes',
  N = 'ensaio',
  C = path.join(RAIZ, 'supabase/migracoes/20261222_copia_de_seguranca.sql'),
  M = path.join(RAIZ, 'supabase/migracoes/20261222_central_v2.sql'),
  D = path.join(RAIZ, 'supabase/migracoes/20261222_central_v2_desfazer.sql');
const P = [
    '-h',
    '127.0.0.1',
    '-p',
    process.env.PG_PORTA || '54329',
    '-U',
    'postgres',
    '-X',
    '-q',
    '-v',
    'ON_ERROR_STOP=1',
  ],
  psql = (...a) => {
    const r = spawnSync('psql', [...P, ...a], { encoding: 'utf8' });
    if (r.status) throw new Error(r.stderr);
    return r.stdout;
  };
const arquivo = (f) =>
  new Promise((ok, erro) => {
    const t = performance.now(),
      p = spawn('psql', [...P, '-d', N, '-f', f]);
    let e = '';
    p.stderr.on('data', (d) => (e += d));
    p.on('close', (c) => (c ? erro(new Error(e)) : ok(performance.now() - t)));
  });
/** Roda o arquivo como o editor do painel: o texto inteiro numa consulta só; devolve o resultado do último comando. */
const colado = async (f) => {
  const c = new Banco({ banco: N, conexoes: 1 });
  await c.pronto;
  const t = performance.now();
  try {
    const r = await c.sql("set statement_timeout='58s';\n" + readFileSync(f, 'utf8'));
    return { ms: performance.now() - t, linhas: r.at(-1).linhas };
  } finally {
    c.fechar();
  }
};
psql(
  '-d',
  'postgres',
  '-c',
  `drop database if exists ${N} with (force)`,
  '-c',
  `create database ${N} template ${modelo}`,
);
let b = new Banco({ banco: N, conexoes: 3 });
await b.pronto;
const sql = async (s) => (await b.sql(s)).at(-1).linhas;
let ruim = 0;
const ok = (c, m) => {
  console.log((c ? 'ok   ' : 'ERRO ') + m);
  if (!c) ruim++;
};
const T = ['encomendas', 'moradores', 'historico_status', 'notificacoes', 'perfis', 'uploads_planilha'],
  foto = async (menos = "'00000000-0000-0000-0000-000000000000'") => {
    const f = {};
    for (const t of T) {
      const w =
        t === 'encomendas'
          ? `where id not in (${menos})`
          : t === 'historico_status' || t === 'notificacoes'
            ? `where encomenda_id is null or encomenda_id not in (${menos})`
            : '';
      const [x] = await sql(
        `select count(*) n, md5(coalesce(string_agg(md5(t::text), '' order by id), '')) h from public.${t} t ${w}`,
      );
      f[t] = `${x.n} linhas ${x.h.slice(0, 8)}`;
    }
    const [r] = await sql(
      `select json_build_object('situacoes', (select json_object_agg(status, n) from (select status, count(*) n from encomendas where id not in (${menos}) group by 1 order by 1) x), 'pendentes_por_bloco', (select json_object_agg(bloco, n) from (select m.bloco, count(*) n from encomendas e join moradores m on m.id=e.morador_id where e.status<>'retirada' and e.id not in (${menos}) group by 1 order by 1) x), 'sem_morador', (select count(*) from encomendas where morador_id is null), 'com_foto', (select count(*) from encomendas where foto_url is not null and id not in (${menos})), 'com_comprovante', (select count(*) from encomendas where foto_retirada_url is not null and id not in (${menos})))::text j`,
    );
    f.resumo = r.j;
    return f;
  };
const igual = (a, c) => T.every((t) => a[t] === c[t]) && a.resumo === c.resumo;

const F0 = await foto();
console.log('antes:  ', F0.resumo);
for (const t of T) console.log('        ', t.padEnd(17), F0[t]);
// cópia de segurança, antes de qualquer mudança
const copia = await colado(C);
ok(
  copia.linhas.length === 6 && copia.linhas.every((l) => l.em_uso === l.copiadas),
  `cópia de segurança em ${Math.round(copia.ms)} ms: ${copia.linhas.map((l) => `${l.tabela} ${l.copiadas}`).join(', ')}`,
);
for (const t of T) {
  const [x] = await sql(
    `select count(*) n, md5(coalesce(string_agg(md5(t::text), '' order by id), '')) h from copia_20261222.${t} t`,
  );
  if (`${x.n} linhas ${x.h.slice(0, 8)}` !== F0[t]) ok(false, `a cópia de ${t} não é igual à tabela em uso`);
}
for (const papel of ['anon', 'authenticated']) {
  const leu = await sql(`begin; set local role ${papel}; select count(*) n from copia_20261222.moradores; commit`).then(
    () => true,
    async () => (await sql('rollback; select 1'), false),
  );
  ok(!leu, `${papel} não enxerga a cópia`);
}
ok(
  await colado(C).then(
    () => false,
    (e) => /already exists/.test(e.message),
  ),
  'rodar a cópia de novo por engano não troca a que já existe',
);
// a página atual continua gravando enquanto a migração roda
const novas = [],
  esperas = [];
let erros = 0,
  vivo = true;
const mor = (await sql(`select id from moradores where ativo limit 1`))[0].id,
  vaga = (async () => {
    while (vivo) {
      const id = crypto.randomUUID(),
        t = performance.now();
      try {
        await sql(
          `insert into encomendas(id,morador_id,codigo_retirada,status) values ('${id}','${mor}','${'ENS' + novas.length}','recebida'); update encomendas set status='retirada', retirada_em=now(), retirada_por='Ensaio' where id='${id}'; select 1`,
        );
        novas.push(id);
      } catch (e) {
        erros++;
        console.log('   ', e.message);
      }
      esperas.push(performance.now() - t);
      await new Promise((r) => setTimeout(r, 5));
    }
  })();
await new Promise((r) => setTimeout(r, 300));
const { ms, linhas: fim } = await colado(M);
await new Promise((r) => setTimeout(r, 200));
vivo = false;
await vaga;
const nf = novas.map((x) => `'${x}'`).join(',');
ok(
  erros === 0,
  `migração aplicada em ${Math.round(ms)} ms com a página atual gravando ao mesmo tempo: ${novas.length} gravações, ${erros} erros, maior espera ${Math.round(Math.max(...esperas))} ms`,
);
ok(fim[0]?.resultado === 'tudo certo', `conferência no final: ${JSON.stringify(fim[0])}`);
const F1 = await foto(nf);
console.log('depois: ', F1.resumo);
ok(igual(F0, F1), 'nenhuma linha existente mudou (quantidades, situações, vínculos e conteúdo iguais)');
await arquivo(M);
ok(igual(F0, await foto(nf)), 'aplicar de novo por engano não muda nada');
// usa a versão 2 em registros antigos pendentes
const [u] = await sql(`select id from auth.users where email like 'portaria%'`),
  eu = { papel: 'authenticated', claims: { sub: u.id, role: 'authenticated' } },
  rpc = async (s) => JSON.parse((await b.comoUsuario(eu, `select to_json(public.${s})::text r`)).at(-1).linhas[0].r);
const abre = await rpc('v2_abrir()'),
  [pt] = await sql(`select count(*) n from encomendas where status<>'retirada'`);
ok(abre.pendentes.length === +pt.n, `a versão 2 enxerga as ${pt.n} pendentes antigas`);
const velha = abre.pendentes.at(-1),
  h = await rpc(`v2_rastro('${velha.id}')`);
ok(h.length > 0, 'histórico antigo continua visível na linha do tempo');
const op = crypto.randomUUID(),
  nova = crypto.randomUUID();
ok(
  (await rpc(`v2_dar_baixa('${op}','${velha.id}')`)).situacao === 'baixada',
  `baixa pela versão 2 numa encomenda antiga (chegou há ${Math.round((Date.now() - new Date(velha.recebida_em)) / 864e5)} dias)`,
);
ok((await rpc(`v2_registrar('${nova}','${mor}','Ensaio')`)).situacao === 'gravada', 'recebimento pela versão 2');
await rpc(`v2_avisar(p_encomenda_id=>'${nova}', p_fora_de_hora=>true)`);
b.fechar();
const ms2 = await arquivo(D);
b = new Banco({ banco: N, conexoes: 2 });
await b.pronto;
const [r] = await sql(
  `select (select count(*) from pg_proc where proname like 'v2\\_%') f, (select count(*) from pg_namespace where nspname='central') c, (select count(*) from pg_trigger where tgname='trg_encomendas_rastro') g, (select count(*) from pg_indexes where indexname like 'encomendas\\_%' and indexname<>'encomendas_pkey') i, (select count(*) from encomendas where id='${nova}' and status='recebida') n, (select status from encomendas where id='${velha.id}') s, (select count(*) from operacoes) o, (select count(*) from avisos_fila where situacao in ('na_fila','enviando')) q`,
);
ok(r.f + r.c + r.g + r.i === '0000', `desfeita em ${Math.round(ms2)} ms: funções, gatilho e índices novos saíram`);
ok(
  r.n === '1' && r.s === 'retirada',
  'o que foi feito pela versão 2 continua na tabela normal, visível na página atual',
);
ok(+r.o > 0 && r.q === '0', `rastro preservado (${r.o} operações) e nenhum aviso ficou na fila`);
const F2 = await foto([...novas, velha.id, nova].map((x) => `'${x}'`).join(',')),
  F0b = await (async () => {
    const c = new Banco({ banco: modelo, conexoes: 1 });
    await c.pronto;
    const g = b;
    b = c;
    const f = await foto(`'${velha.id}'`);
    b = g;
    c.fechar();
    return f;
  })();
ok(igual(F0b, F2), 'depois de desfazer, todo o resto está idêntico ao original');
await sql(
  `insert into encomendas(morador_id,codigo_retirada,status) values ('${mor}','VLTA','recebida'); update encomendas set status='retirada' where codigo_retirada='VLTA'; delete from encomendas where codigo_retirada='VLTA'; select 1`,
);
ok(true, 'a página atual grava, dá baixa e exclui normalmente depois de desfazer');
ok(
  (await sql(`select count(*) n from copia_20261222.encomendas`))[0].n === F0.encomendas.split(' ')[0],
  'a cópia de segurança continua inteira',
);
await arquivo(M);
const again = await rpc(`v2_dar_baixa('${op}','${velha.id}')`);
ok(again.situacao === 'ja_gravada', 'aplicada outra vez: a versão 2 reconhece as operações de antes');
console.log(ruim ? `\n${ruim} problema(s)` : '\nensaio completo sem problemas');
b.fechar();
process.exit(ruim ? 1 : 0);
