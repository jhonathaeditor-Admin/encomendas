// Mede se cada índice novo se justifica: tempo das funções com todos, sem cada um e sem nenhum.
// Uso: node testes/banco/medir-indices.mjs <banco-descartável>
import { Banco } from '../servidor/pg.mjs';
import crypto from 'node:crypto';
const b = new Banco({ banco: process.argv[2], conexoes: 1 });
await b.pronto;
const sql = async (s) => (await b.sql(s)).at(-1).linhas,
  med = (v) => v.sort((a, c) => a - c)[v.length >> 1];
const [u] = await sql(`select id from auth.users where email like 'portaria%'`),
  eu = { papel: 'authenticated', claims: { sub: u.id, role: 'authenticated' } },
  morador = (await sql(`select id from moradores where ativo limit 1`))[0].id,
  cod = (await sql(`select codigo_retirada c from encomendas where status='retirada' order by recebida_em limit 1`))[0]
    .c;
const C = {
  abrir: () => `v2_abrir()`,
  'histórico (1ª página)': () => `v2_historico()`,
  'retiradas (1ª página)': () => `v2_historico('retiradas')`,
  'recebidas hoje': () => `v2_historico('recebidas_hoje')`,
  'código do cupom': () => `v2_por_codigo('${cod}')`,
  'registrar com rastreio': () =>
    `v2_registrar('${crypto.randomUUID()}','${morador}','Teste','T${crypto.randomBytes(6).toString('hex')}')`,
  'relatório 30 dias': () => `v2_relatorio(p_dias=>30)`,
  'busca no histórico': () => `v2_historico(p_busca=>'inexistente zz')`,
};
const medir = async () => {
  const r = {};
  await sql(`analyze encomendas; select 1`);
  for (const [n, f] of Object.entries(C)) {
    const v = [];
    for (let i = 0; i < 13; i++) {
      const q = `select public.${f()}`,
        t = performance.now();
      await b.comoUsuario(eu, q);
      if (i > 1) v.push(performance.now() - t);
    }
    r[n] = med(v).toFixed(1);
  }
  return r;
};
const I = await sql(
    `select indexname n, indexdef d from pg_indexes where tablename='encomendas' and indexname like 'encomendas\\_%' and indexname<>'encomendas_pkey' order by 1`,
  ),
  T = { 'com todos': await medir() };
for (const i of I) {
  await sql(`drop index ${i.n}; select 1`);
  T['sem ' + i.n] = await medir();
  await sql(`${i.d}; select 1`);
}
for (const i of I) await sql(`drop index ${i.n}; select 1`);
T['sem nenhum'] = await medir();
for (const i of I) await sql(`${i.d}; select 1`);
const ks = Object.keys(C);
console.log('| situação | ' + ks.join(' | ') + ' |\n|' + '---|'.repeat(ks.length + 1));
for (const [k, r] of Object.entries(T)) console.log(`| ${k} | ` + ks.map((x) => r[x]).join(' | ') + ' |');
console.log(
  '\nencomendas: ' +
    (await sql(`select count(*) n from encomendas`))[0].n +
    '; tamanho dos índices: ' +
    (
      await sql(
        `select string_agg(indexrelname||' '||pg_size_pretty(pg_relation_size(indexrelid)), ', ') s from pg_stat_user_indexes where relname='encomendas' and indexrelname like 'encomendas\\_%'`,
      )
    )[0].s,
);
b.fechar();
