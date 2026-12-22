-- Desfaz 20261222_central_v2.sql. A página atual não depende de nada daqui.
-- As encomendas registradas pela versão 2 continuam na tabela normal, visíveis na página atual.
-- O rastro (operacoes) e a fila (avisos_fila) são PRESERVADOS, porque são histórico; para apagar também, rode as duas linhas do final.
begin;
set local lock_timeout = '5s';
drop trigger if exists trg_encomendas_rastro on public.encomendas;
do $$ declare f text; begin for f in select oid::regprocedure::text from pg_proc where pronamespace = 'public'::regnamespace and proname like 'v2\_%' loop execute 'drop function ' || f; end loop; end $$;
drop schema if exists central cascade;
drop index if exists public.encomendas_recebida, public.encomendas_retirada, public.encomendas_rastreio_limpo;
update public.avisos_fila set situacao = 'cancelado', motivo = 'versão 2 desligada', terminado_em = now() where situacao in ('na_fila', 'enviando');
commit;
-- drop table public.operacoes;
-- drop table public.avisos_fila, public.avisos_ritmo;
