-- Central de Encomendas, versão 2 (22/12/2026)
--
-- Só ACRESCENTA: tabelas de apoio, índices, funções v2_* e um gatilho de histórico.
-- Nenhuma coluna nova em encomendas, moradores ou notificacoes: a página atual continua funcionando igual,
-- com os mesmos dados, ao mesmo tempo que a versão 2.
-- Para desfazer: 20261222_central_v2_desfazer.sql
begin;
set local lock_timeout = '5s'; -- se alguém estiver gravando, desiste em vez de travar a portaria

-- ---------------------------------------------------------------------------------------------------------
-- 1) Apoio interno. O esquema "central" não é publicado pela API.
-- ---------------------------------------------------------------------------------------------------------
create schema if not exists central;
revoke all on schema central from public;

-- Sem acento, minúsculo e sem sobras: igual ao que a página grava em moradores.nome_normalizado.
create or replace function central.limpar(t text) returns text language sql immutable set search_path = '' as
$$ select lower(btrim(regexp_replace(normalize(coalesce(t, ''), NFD), '[\u0300-\u036f]', '', 'g'))) $$;

-- Telefone no formato do WhatsApp (55 + DDD + número) ou nulo quando não dá para enviar.
-- Aceita zero na frente (011...), DDD 55 e dois números no mesmo campo (usa o primeiro que serve).
create or replace function central.telefone_wa(t text) returns text language sql immutable set search_path = '' as $$
  select case when d ~ '^\d{10,11}$' then '55' || d else d end
  from (select o, ltrim(regexp_replace(x, '\D', '', 'g'), '0') d from regexp_split_to_table(coalesce(t, ''), '[/,;|]|\s+(ou|e)\s+') with ordinality s(x, o)) y
  where d ~ '^(55)?\d{10,11}$' order by o limit 1 $$;

-- Quem está usando: exige conta com perfil; com p_gestao, exige a Gestão.
create or replace function central.exigir_acesso(p_gestao boolean default false) returns text language plpgsql stable security definer set search_path = '' as $$
declare p text;
begin
  select papel into p from public.perfis where id = auth.uid();
  if p is null then raise exception 'Esta conta não tem acesso à Central.' using errcode = '42501'; end if;
  if p_gestao and p <> 'gestao' then raise exception 'Só a Gestão pode fazer isso.' using errcode = '42501'; end if;
  return p;
end $$;

-- ---------------------------------------------------------------------------------------------------------
-- 2) Operações: uma linha por ação do porteiro. O id nasce no aparelho e é a chave contra repetição;
--    a linha também responde quem fez, quando e em qual encomenda (inclusive o que foi desfeito ou excluído).
-- ---------------------------------------------------------------------------------------------------------
create table if not exists public.operacoes (
  id           uuid primary key,
  n            bigint generated always as identity,
  tipo         text not null check (tipo in ('recebimento', 'baixa', 'baixa_desfeita', 'baixa_trocada', 'exclusao')),
  encomenda_id uuid not null, -- sem chave estrangeira: excluir uma encomenda não pode falhar nem apagar o rastro
  feita_em     timestamptz not null default now(),
  feita_por    uuid default auth.uid(),
  origem       text not null default 'v2' check (origem in ('v2', 'pagina_atual')),
  detalhe      jsonb
);
create index if not exists operacoes_encomenda on public.operacoes (encomenda_id, n desc);
create index if not exists operacoes_n on public.operacoes (n desc);
alter table public.operacoes enable row level security; -- sem regra de acesso: só as funções abaixo leem e gravam
revoke all on public.operacoes from anon, authenticated;

-- O que vier da página atual (ou de qualquer outro lugar) também deixa rastro, sem mudar o resultado da gravação.
create or replace function central.anotar_fora_da_v2() returns trigger language plpgsql security definer set search_path = '' as $$
declare t text; a jsonb;
begin
  if current_setting('central.v2', true) = '1' then return null; end if;
  if tg_op = 'INSERT' then t := 'recebimento';
  elsif tg_op = 'DELETE' then t := 'exclusao'; a := to_jsonb(old);
  elsif new.status = 'retirada' and old.status <> 'retirada' then t := 'baixa'; a := jsonb_build_object('status_anterior', old.status);
  elsif old.status = 'retirada' and (new.status <> 'retirada' or new.retirada_em is distinct from old.retirada_em) then
    t := case when new.status = 'retirada' then 'baixa_trocada' else 'baixa_desfeita' end;
    a := jsonb_build_object('retirada_em', old.retirada_em, 'retirada_por', old.retirada_por, 'comprovante', old.foto_retirada_url);
  else return null; end if;
  insert into public.operacoes (id, tipo, encomenda_id, origem, detalhe) values (gen_random_uuid(), t, case when tg_op = 'DELETE' then old.id else new.id end, 'pagina_atual', a);
  return null;
exception when others then raise warning 'rastro não gravado: %', sqlerrm; return null; -- o rastro nunca derruba o atendimento
end $$;
drop trigger if exists trg_encomendas_rastro on public.encomendas;
create trigger trg_encomendas_rastro after insert or update or delete on public.encomendas for each row execute function central.anotar_fora_da_v2();

-- ---------------------------------------------------------------------------------------------------------
-- 3) Índices: só os que a medição justificou (números em testes/banco/indices.md)
-- ---------------------------------------------------------------------------------------------------------
create index if not exists encomendas_recebida on public.encomendas (recebida_em desc, id);
create index if not exists encomendas_retirada on public.encomendas (retirada_em desc, id) where status = 'retirada';
create index if not exists encomendas_rastreio_limpo on public.encomendas (upper(regexp_replace(codigo_rastreio, '[^A-Za-z0-9]', '', 'g'))) where codigo_rastreio is not null;

-- ---------------------------------------------------------------------------------------------------------
-- 4) Fila de avisos: o servidor envia sozinho; cada aviso tem a própria situação.
-- ---------------------------------------------------------------------------------------------------------
create table if not exists public.avisos_fila (
  id             uuid primary key default gen_random_uuid(),
  n              bigint generated always as identity,
  encomenda_id   uuid not null,
  tipo           text not null check (tipo in ('chegada', 'reaviso')),
  situacao       text not null default 'na_fila' check (situacao in ('na_fila', 'enviando', 'enviado', 'falhou', 'incerto', 'cancelado')),
  tentativas     int not null default 0,
  motivo         text,
  provedor_id    text,
  pedido_por     uuid default auth.uid(),
  pedido_em      timestamptz not null default now(),
  enviando_desde timestamptz,
  terminado_em   timestamptz
);
create unique index if not exists avisos_fila_viva on public.avisos_fila (encomenda_id) where situacao in ('na_fila', 'enviando'); -- nunca dois avisos vivos da mesma caixa
create index if not exists avisos_fila_encomenda on public.avisos_fila (encomenda_id, n desc);
create table if not exists public.avisos_ritmo ( -- uma linha só: o ritmo do envio vale para todos os aparelhos
  id boolean primary key default true check (id),
  minimo int not null default 8, maximo int not null default 20, a_cada int not null default 10, pausa int not null default 90,
  fora_de_hora_ate timestamptz, proximo_em timestamptz not null default now(), seguidos int not null default 0, trabalhador uuid, trabalhador_ate timestamptz
);
insert into public.avisos_ritmo default values on conflict do nothing;
alter table public.avisos_fila enable row level security; alter table public.avisos_ritmo enable row level security;
revoke all on public.avisos_fila, public.avisos_ritmo from anon, authenticated;

-- ---------------------------------------------------------------------------------------------------------
-- 5) Leituras: só o que cada tela precisa.
-- ---------------------------------------------------------------------------------------------------------
create or replace view central.lista as
select e.id, e.codigo_retirada as codigo, e.status, e.morador_id, m.nome, m.apartamento, m.bloco, e.transportadora, e.codigo_rastreio as rastreio, e.recebida_em, e.impresso,
       e.foto_url as foto, e.observacoes as obs, e.retirada_em, e.retirada_por, e.foto_retirada_url as comprovante,
       case when central.telefone_wa(m.telefone) is null then true end as sem_fone
from public.encomendas e left join public.moradores m on m.id = e.morador_id;

create or replace function central.uma(p_id uuid) returns jsonb language sql stable set search_path = '' as
$$ select jsonb_strip_nulls(to_jsonb(l)) from central.lista l where l.id = p_id $$;

create or replace function central.dia(p_unidade text default 'day') returns timestamptz language sql stable set search_path = '' as
$$ select date_trunc(p_unidade, now() at time zone 'America/Sao_Paulo') at time zone 'America/Sao_Paulo' $$;

create or replace function central.hora() returns int language sql stable set search_path = '' as $$ select extract(hour from now() at time zone 'America/Sao_Paulo')::int $$;

-- O morador foi avisado por outro caminho (a página atual, por exemplo) depois do instante t? Vale o relógio do banco, não o do aparelho.
create or replace function central.avisado_depois(p_encomenda uuid, t timestamptz) returns boolean language sql stable set search_path = '' as
$$ select exists (select 1 from public.notificacoes n where n.encomenda_id = p_encomenda and n.status_envio <> 'falha' and n.created_at > t) $$;

create or replace function central.pendentes(p_ids uuid[] default null) returns jsonb language sql stable set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_strip_nulls(to_jsonb(l) || jsonb_build_object('aviso', a.situacao)) order by l.recebida_em desc, l.id), '[]')
  from central.lista l left join lateral (select f.situacao, f.terminado_em from public.avisos_fila f where f.encomenda_id = l.id order by f.n desc limit 1) a
    on a.situacao in ('na_fila', 'enviando') or a.situacao in ('falhou', 'incerto') and not central.avisado_depois(l.id, a.terminado_em)
  where l.status <> 'retirada' and (p_ids is null or l.id = any (p_ids)) $$;

create or replace function central.contagens() returns jsonb language sql stable set search_path = '' as $$
  select jsonb_build_object('recebidas_hoje', (select count(*) from public.encomendas where recebida_em >= central.dia()),
    'retiradas_hoje', (select count(*) from public.encomendas where status = 'retirada' and retirada_em >= central.dia()),
    'recebidas_mes', (select count(*) from public.encomendas where recebida_em >= central.dia('month')),
    'sem_comprovante', (select count(*) from public.encomendas where status = 'retirada' and retirada_em >= now() - interval '30 days' and foto_retirada_url is null)) $$;

create or replace function central.avisos_estado() returns jsonb language sql stable set search_path = '' as $$
  select jsonb_build_object(
    'na_fila', (select count(*) from public.avisos_fila where situacao = 'na_fila'), 'enviando', (select count(*) from public.avisos_fila where situacao = 'enviando'),
    'enviados_hoje', (select count(*) from public.avisos_fila where situacao = 'enviado' and terminado_em >= central.dia()),
    'trabalhando', coalesce(r.trabalhador_ate > now(), false), 'proximo_em', r.proximo_em,
    'com_problema', (select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'encomenda_id', p.encomenda_id, 'situacao', p.situacao, 'motivo', p.motivo, 'nome', p.nome, 'apartamento', p.apartamento, 'bloco', p.bloco) order by p.n desc), '[]')
       from (select f.*, l.nome, l.apartamento, l.bloco from public.avisos_fila f join central.lista l on l.id = f.encomenda_id and l.status <> 'retirada'
             where f.situacao in ('falhou', 'incerto') and not exists (select 1 from public.avisos_fila g where g.encomenda_id = f.encomenda_id and g.n > f.n) and not central.avisado_depois(f.encomenda_id, f.terminado_em) order by f.n desc limit 50) p))
  from public.avisos_ritmo r where r.id $$;

-- Muda quando algo que interessa às telas muda (inclusive a virada do dia, por causa das contagens); evita baixar a lista de novo à toa.
create or replace function central.marca() returns text language sql stable set search_path = '' as $$
  select md5(concat_ws('|', central.dia(), (select max(n) from public.operacoes), (select max(terminado_em) from public.avisos_fila), (select max(updated_at) from public.encomendas), (select count(*) from public.encomendas where status <> 'retirada'),
    (select max(updated_at) from public.moradores), (select count(*) from public.moradores), (select max(n) from public.avisos_fila), (select count(*) from public.avisos_fila where situacao in ('na_fila', 'enviando')))) $$;

create or replace function central.moradores() returns jsonb language sql stable set search_path = '' as
$$ select coalesce(jsonb_agg(jsonb_build_array(m.id, m.nome, m.apartamento, m.bloco, central.telefone_wa(m.telefone) is not null) order by m.apartamento, m.bloco, m.nome), '[]') from public.moradores m where m.ativo $$;

-- Telefones só quando a aba Moradores é aberta (os dois perfis veem, como hoje).
create or replace function public.v2_telefones() returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform central.exigir_acesso();
  return (select coalesce(jsonb_object_agg(id, telefone), '{}') from public.moradores where ativo and telefone is not null);
end $$;

create or replace function public.v2_abrir() returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare p text := central.exigir_acesso();
begin
  return jsonb_build_object('agora', now(), 'papel', p, 'marca', central.marca(), 'moradores', central.moradores(), 'pendentes', central.pendentes(), 'contagens', central.contagens(), 'avisos', central.avisos_estado());
end $$;

-- p_desde = o "agora" da resposta anterior. Mudou pouco? Vão só as encomendas mexidas (com 1 minuto de sobreposição) e os totais;
-- se os totais não baterem com o que a tela tem, ela pede tudo de novo com v2_abrir.
create or replace function public.v2_atualizar(p_marca text default null, p_desde timestamptz default null) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare p text := central.exigir_acesso(); m text := central.marca(); d timestamptz := p_desde - interval '1 minute'; mexidas uuid[];
begin
  if m = p_marca then return jsonb_build_object('igual', true, 'agora', now(), 'papel', p, 'avisos', central.avisos_estado()); end if;
  if p_desde > now() - interval '30 minutes' and not exists (select 1 from public.moradores where updated_at >= d) then
    mexidas := array(select e.id from public.encomendas e where e.updated_at >= d union select o.encomenda_id from public.operacoes o where o.tipo = 'exclusao' and o.feita_em >= d
      union select f.encomenda_id from public.avisos_fila f where greatest(f.pedido_em, f.enviando_desde, f.terminado_em) >= d);
    if cardinality(mexidas) <= 200 then
      return jsonb_build_object('agora', now(), 'papel', p, 'marca', m, 'mexidas', to_jsonb(mexidas), 'pendentes', central.pendentes(mexidas), 'contagens', central.contagens(), 'avisos', central.avisos_estado(),
        'totais', jsonb_build_object('pendentes', (select count(*) from public.encomendas where status <> 'retirada'), 'moradores', (select count(*) from public.moradores where ativo)));
    end if;
  end if;
  return jsonb_build_object('agora', now(), 'papel', p, 'marca', m, 'moradores', central.moradores(), 'pendentes', central.pendentes(), 'contagens', central.contagens(), 'avisos', central.avisos_estado());
end $$;

-- Busca no banco inteiro (histórico sob demanda). Cada palavra precisa bater em nome, apartamento, bloco, código ou rastreio.
-- Primeiro resolve os moradores (centenas de linhas); nas encomendas (milhares) só confere as palavras que sobraram.
create or replace function central.palavras(p text) returns text[] language sql immutable set search_path = '' as $$
  with w as (select x.t, x.o, x.t in ('de', 'da', 'do', 'das', 'dos', 'e') fraca from regexp_split_to_table(regexp_replace(central.limpar(p), '''', '', 'g'), '[^a-z0-9]+') with ordinality x(t, o) where x.t <> '' and x.t not in ('apto', 'ap', 'apt', 'apartamento', 'bl', 'bloco'))
  select coalesce(array_agg(y.t order by y.o), '{}') from (select w.t, w.o from w where not w.fraca or not exists (select 1 from w v where not v.fraca) order by w.o limit 8) y $$; -- "maria de souza" acha "Maria Souza"
create or replace function central.casar(p text[]) returns table (id uuid, faltam text[], possivel boolean) language sql stable set search_path = '' as $$
  select x.id, x.f, not exists (select 1 from unnest(x.f) t where not (length(t) = 4 or length(t) > 4 and t ~ '[0-9]')) from (
    select m.id, array(select t from unnest(p) t where not (n.nome like '%' || t || '%' or lower(m.apartamento) = t or t ~ '^[0-9]{2,3}$' and m.apartamento like t || '%' or m.bloco is not null and ltrim(lower(m.bloco), '0') = ltrim(t, '0'))) f -- "20" já traz 201, 202…
    from (select id, nome, nome_normalizado, apartamento, bloco from public.moradores union all select '00000000-0000-0000-0000-000000000000', '', '', '', null) m -- a linha zerada vale para encomenda sem morador
    cross join lateral (select regexp_replace(coalesce(m.nome_normalizado, central.limpar(m.nome)), '[^a-z0-9 ]', '', 'g') nome) n) x $$;

create or replace function central.achar(p text[], por_retirada boolean, desde timestamptz, antes timestamptz, antes_id uuid, lim int) returns uuid[] language sql stable set search_path = '' as $$
  with alvo as materialized (select * from central.casar(p) where faltam = '{}' or possivel)
  select coalesce(array_agg(y.id), '{}') from (select e.id from public.encomendas e join alvo a on a.id = coalesce(e.morador_id, '00000000-0000-0000-0000-000000000000')
    where (not por_retirada or e.status = 'retirada') and (case when por_retirada then e.retirada_em else e.recebida_em end) >= desde
      and (antes is null or ((case when por_retirada then e.retirada_em else e.recebida_em end), e.id) < (antes, antes_id))
      and (a.faltam = '{}' or not exists (select 1 from unnest(a.faltam) t where not (lower(e.codigo_retirada) = t or t ~ '[0-9]' and lower(translate(coalesce(e.codigo_rastreio, ''), ' -./', '')) like '%' || t || '%')))
    order by (case when por_retirada then e.retirada_em else e.recebida_em end) desc, e.id desc limit lim) y $$;

create or replace function public.v2_historico(p_filtro text default 'todas', p_busca text default null, p_antes timestamptz default null, p_antes_id uuid default null, p_limite int default 50) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare pal text[] := central.palavras(p_busca); lim int := least(greatest(coalesce(p_limite, 50), 1), 200); por_retirada boolean := p_filtro in ('retiradas', 'retiradas_hoje', 'sem_comprovante'); ids uuid[]; r jsonb;
  desde timestamptz := case p_filtro when 'recebidas_hoje' then central.dia() when 'retiradas_hoje' then central.dia() when 'recebidas_mes' then central.dia('month') when 'sem_comprovante' then now() - interval '30 days' else '-infinity' end;
begin
  perform central.exigir_acesso();
  if p_filtro not in ('todas', 'retiradas', 'retiradas_hoje', 'recebidas_hoje', 'recebidas_mes', 'sem_comprovante') then raise exception 'filtro desconhecido' using errcode = '22023'; end if;
  if pal <> '{}' then ids := central.achar(pal, por_retirada, desde, p_antes, p_antes_id, lim); end if;
  if por_retirada then
    select coalesce(jsonb_agg(jsonb_strip_nulls(to_jsonb(x)) order by x.retirada_em desc, x.id desc), '[]') into r from (select l.* from central.lista l
      where l.status = 'retirada' and l.retirada_em >= desde and (p_antes is null or (l.retirada_em, l.id) < (p_antes, p_antes_id)) and (p_filtro <> 'sem_comprovante' or l.comprovante is null) and (ids is null or l.id = any (ids)) order by l.retirada_em desc, l.id desc limit lim) x;
  else
    select coalesce(jsonb_agg(jsonb_strip_nulls(to_jsonb(x)) order by x.recebida_em desc, x.id desc), '[]') into r from (select l.* from central.lista l
      where l.recebida_em >= desde and (p_antes is null or (l.recebida_em, l.id) < (p_antes, p_antes_id)) and (ids is null or l.id = any (ids)) order by l.recebida_em desc, l.id desc limit lim) x;
  end if;
  return jsonb_build_object('linhas', r, 'mais', jsonb_array_length(r) = lim);
end $$;

-- Código do cupom: a pendente tem prioridade; sem pendente, a última retirada (para dizer quem levou e quando).
create or replace function public.v2_por_codigo(p_codigo text) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare c text := upper(regexp_replace(coalesce(p_codigo, ''), '[^A-Za-z0-9]', '', 'g')); v uuid;
begin
  perform central.exigir_acesso();
  select id into v from public.encomendas where codigo_retirada = c order by (status <> 'retirada') desc, recebida_em desc limit 1;
  return central.uma(v);
end $$;

-- Linha do tempo de uma encomenda: quem fez o quê e quando.
create or replace function public.v2_rastro(p_encomenda_id uuid) returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform central.exigir_acesso();
  return (select coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object('em', x.em, 'tipo', x.tipo, 'quem', case p.papel when 'gestao' then 'Gestão' when 'portaria' then 'Portaria' end, 'detalhe', x.detalhe)) order by x.em, x.o), '[]') from (
    select feita_em em, tipo, feita_por por, detalhe - 'id' - 'morador_id' detalhe, 1 o from public.operacoes where encomenda_id = p_encomenda_id
    union all select h.alterado_em, case h.status_novo when 'recebida' then 'recebimento' when 'retirada' then 'baixa' end, null, null, 0 from public.historico_status h
      where h.encomenda_id = p_encomenda_id and h.status_novo <> 'notificada' and h.alterado_em < coalesce((select min(o.feita_em) from public.operacoes o where o.encomenda_id = p_encomenda_id), 'infinity') -- o que aconteceu antes da versão 2
    union all select coalesce(terminado_em, pedido_em), 'aviso_' || situacao, pedido_por, case when motivo is null then null else jsonb_build_object('motivo', motivo) end, 2 from public.avisos_fila where encomenda_id = p_encomenda_id
    union all select n.created_at, 'aviso_enviado', null, null, 2 from public.notificacoes n where n.encomenda_id = p_encomenda_id and n.status_envio <> 'falha'
      and not exists (select 1 from public.avisos_fila f where f.encomenda_id = p_encomenda_id and f.situacao = 'enviado' and abs(extract(epoch from f.terminado_em - n.created_at)) < 5)
  ) x left join public.perfis p on p.id = x.por);
end $$;

create or replace function public.v2_relatorio(p_situacao text default 'todas', p_bloco text default null, p_morador text default null, p_dias int default 0, p_limite int default 200) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare pal text[] := central.palavras(p_morador);
begin
  perform central.exigir_acesso();
  return (with alvo as materialized (select * from central.casar(pal)), f as (select l.* from central.lista l where (p_situacao = 'todas' or (p_situacao = 'pendentes') = (l.status <> 'retirada')) and (coalesce(p_dias, 0) <= 0 or l.recebida_em >= now() - make_interval(days => p_dias))
      and (coalesce(p_bloco, '') = '' or central.limpar(l.bloco) = central.limpar(p_bloco)) and (pal = '{}' or l.morador_id in (select a.id from alvo a where a.faltam = '{}'))),
    x as (select f.id, f.codigo, f.status, f.nome, f.apartamento, f.bloco, f.transportadora, f.rastreio, f.recebida_em, f.retirada_em, f.retirada_por from f order by f.recebida_em desc, f.id limit p_limite)
    select jsonb_build_object('total', (select count(*) from f), 'retiradas', (select count(*) from f where status = 'retirada'), 'linhas', (select coalesce(jsonb_agg(jsonb_strip_nulls(to_jsonb(x)) order by x.recebida_em desc, x.id), '[]') from x)));
end $$;

-- ---------------------------------------------------------------------------------------------------------
-- 6) Gravações do porteiro: cada ação é UMA chamada, tudo ou nada, e pode ser repetida sem efeito duplo.
-- ---------------------------------------------------------------------------------------------------------
-- p_ha = há quantos segundos o porteiro confirmou: sem internet, o pedido chega depois, mas vale a hora em que aconteceu (até um dia).
create or replace function central.quando(p_ha numeric) returns timestamptz language sql stable set search_path = '' as $$ select now() - make_interval(secs => least(greatest(coalesce(p_ha, 0), 0), 86400)::float8) $$;

create or replace function public.v2_registrar(p_id uuid, p_morador_id uuid, p_transportadora text default null, p_rastreio text default null, p_peso numeric default null, p_obs text default null, p_outra_caixa boolean default false, p_ha numeric default 0)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare a uuid; at boolean; cod text; i int := 0; ras text := upper(regexp_replace(coalesce(p_rastreio, ''), '[^A-Za-z0-9]', '', 'g')); abc constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
begin
  perform central.exigir_acesso();
  if p_id is null or p_morador_id is null then raise exception 'Escolha o morador.' using errcode = '22023'; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_id::text, 0)); -- o mesmo pedido em paralelo espera a sua vez
  if exists (select 1 from public.operacoes where id = p_id) then -- repetição técnica: devolve o que já foi gravado
    return jsonb_build_object('situacao', case when exists (select 1 from public.encomendas where id = p_id) then 'ja_gravada' else 'excluida' end, 'encomenda', central.uma(p_id));
  end if;
  select ativo into at from public.moradores where id = p_morador_id;
  if at is not true then return jsonb_build_object('situacao', 'morador_indisponivel'); end if;
  if length(ras) >= 8 then -- mesmo rastreio: pode ser a mesma caixa lida de novo ou outro volume; quem decide é o porteiro
    perform pg_advisory_xact_lock(hashtextextended(ras, 1));
    if not coalesce(p_outra_caixa, false) then
      select e.id into a from public.encomendas e where upper(regexp_replace(e.codigo_rastreio, '[^A-Za-z0-9]', '', 'g')) = ras and (e.status <> 'retirada' or e.recebida_em > now() - interval '30 days') order by e.recebida_em desc limit 1;
      if a is not null then return jsonb_build_object('situacao', 'rastreio_repetido', 'encomenda', central.uma(a)); end if;
    end if;
  end if;
  perform set_config('central.v2', '1', true);
  loop
    i := i + 1; if i > 60 then raise exception 'Não consegui gerar um código livre. Tente de novo.'; end if;
    select string_agg(substr(abc, 1 + (get_byte(b, k) & 31), 1), '') into cod from (select extensions.gen_random_bytes(4) b) x, generate_series(0, 3) k;
    continue when exists (select 1 from public.encomendas where codigo_retirada = cod and (status <> 'retirada' or recebida_em > now() - interval '90 days'));
    begin
      insert into public.encomendas (id, morador_id, transportadora, codigo_rastreio, codigo_retirada, peso, observacoes, status, recebida_em)
      values (p_id, p_morador_id, nullif(left(btrim(p_transportadora), 80), ''), nullif(left(btrim(p_rastreio), 80), ''), cod, p_peso, nullif(left(btrim(p_obs), 300), ''), 'recebida', central.quando(p_ha));
      exit;
    exception when unique_violation then -- outro aparelho pegou o mesmo código agora: sorteia outro
      if exists (select 1 from public.encomendas where id = p_id) then raise; end if;
    end;
  end loop;
  insert into public.operacoes (id, tipo, encomenda_id) values (p_id, 'recebimento', p_id);
  perform set_config('central.v2', '', true);
  return jsonb_build_object('situacao', 'gravada', 'encomenda', central.uma(p_id));
end $$;

create or replace function public.v2_dar_baixa(p_id uuid, p_encomenda_id uuid, p_retirada_por text default null, p_ha numeric default 0) returns jsonb language plpgsql security definer set search_path = '' as $$
declare st text; quem text := left(btrim(p_retirada_por), 120); -- nulo = o próprio morador; texto = nome de outra pessoa
begin
  perform central.exigir_acesso();
  if p_id is null or p_encomenda_id is null then raise exception 'Escolha a encomenda.' using errcode = '22023'; end if;
  if quem = '' then return jsonb_build_object('situacao', 'falta_nome'); end if;
  select status into st from public.encomendas where id = p_encomenda_id for update; -- duas pessoas ao mesmo tempo: a segunda espera e vê o resultado da primeira
  if st is null then return jsonb_build_object('situacao', 'nao_encontrada'); end if;
  if exists (select 1 from public.operacoes where id = p_id) then
    return jsonb_build_object('situacao', case when st = 'retirada' then 'ja_gravada' else 'desfeita_depois' end, 'encomenda', central.uma(p_encomenda_id));
  end if;
  if st = 'retirada' then return jsonb_build_object('situacao', 'ja_retirada', 'encomenda', central.uma(p_encomenda_id)); end if;
  perform set_config('central.v2', '1', true);
  update public.encomendas set status = 'retirada', retirada_em = greatest(central.quando(p_ha), recebida_em), retirada_por = coalesce(quem, 'O próprio morador'), foto_retirada_url = null, assinatura_url = null where id = p_encomenda_id;
  insert into public.operacoes (id, tipo, encomenda_id, detalhe) values (p_id, 'baixa', p_encomenda_id, jsonb_build_object('status_anterior', st));
  update public.avisos_fila set situacao = 'cancelado', motivo = 'retirada antes do envio', terminado_em = now() where encomenda_id = p_encomenda_id and situacao = 'na_fila';
  perform set_config('central.v2', '', true);
  return jsonb_build_object('situacao', 'baixada', 'encomenda', central.uma(p_encomenda_id));
end $$;

-- Volta para o estado em que estava antes da baixa (quem já foi avisado não é avisado de novo). Quem, quando e a foto ficam no rastro.
create or replace function public.v2_desfazer_baixa(p_id uuid, p_encomenda_id uuid, p_retirada_em timestamptz) returns jsonb language plpgsql security definer set search_path = '' as $$
declare e public.encomendas; volta text;
begin
  perform central.exigir_acesso();
  if p_id is null then raise exception 'Pedido sem identificação.' using errcode = '22023'; end if;
  select * into e from public.encomendas where id = p_encomenda_id for update;
  if e.id is null then return jsonb_build_object('situacao', 'nao_encontrada'); end if;
  if e.status <> 'retirada' then return jsonb_build_object('situacao', case when exists (select 1 from public.operacoes where id = p_id) then 'desfeita' else 'ja_pendente' end, 'encomenda', central.uma(e.id)); end if;
  if e.retirada_em is distinct from p_retirada_em then return jsonb_build_object('situacao', 'baixa_mudou', 'encomenda', central.uma(e.id)); end if;
  select detalhe ->> 'status_anterior' into volta from public.operacoes where encomenda_id = e.id and tipo = 'baixa' order by n desc limit 1;
  if volta is null or volta not in ('recebida', 'notificada') then volta := case when exists (select 1 from public.notificacoes where encomenda_id = e.id and status_envio <> 'falha') then 'notificada' else 'recebida' end; end if;
  if exists (select 1 from public.encomendas where codigo_retirada = e.codigo_retirada and status <> 'retirada') then return jsonb_build_object('situacao', 'codigo_em_uso', 'encomenda', central.uma(e.id)); end if;
  perform set_config('central.v2', '1', true);
  update public.encomendas set status = volta, retirada_em = null, retirada_por = null, foto_retirada_url = null, assinatura_url = null where id = e.id;
  insert into public.operacoes (id, tipo, encomenda_id, detalhe) values (p_id, 'baixa_desfeita', e.id, jsonb_build_object('retirada_em', e.retirada_em, 'retirada_por', e.retirada_por, 'comprovante', e.foto_retirada_url));
  perform set_config('central.v2', '', true);
  return jsonb_build_object('situacao', 'desfeita', 'encomenda', central.uma(e.id));
end $$;

-- Liga a foto já enviada à operação dela. O caminho sai do número da operação, então repetir não cria outro vínculo,
-- e a foto de uma baixa desfeita nunca cai na baixa seguinte.
create or replace function public.v2_anexar_foto(p_operacao_id uuid, p_versao int default 1) returns text language plpgsql security definer set search_path = '' as $$
declare o public.operacoes; caminho text; base text;
begin
  perform central.exigir_acesso();
  select * into o from public.operacoes where id = p_operacao_id and tipo in ('recebimento', 'baixa');
  if o.id is null then return 'operacao_desconhecida'; end if;
  base := case o.tipo when 'baixa' then 'retirada/' else 'recebimento/' end || o.id; caminho := base || case when coalesce(p_versao, 1) > 1 then '-' || p_versao else '' end || '.jpg';
  if not exists (select 1 from storage.objects where bucket_id = 'comprovantes' and name = caminho) then return 'foto_nao_chegou'; end if;
  perform set_config('central.v2', '1', true);
  if o.tipo = 'recebimento' then
    update public.encomendas set foto_url = caminho where id = o.encomenda_id and (foto_url is null or foto_url like base || '%') and foto_url is distinct from caminho;
  elsif exists (select 1 from public.operacoes d where d.encomenda_id = o.encomenda_id and d.n > o.n and d.tipo in ('baixa', 'baixa_desfeita', 'baixa_trocada')) then
    perform set_config('central.v2', '', true); return 'baixa_mudou';
  else
    update public.encomendas set foto_retirada_url = caminho, assinatura_url = caminho where id = o.encomenda_id and status = 'retirada' and (foto_retirada_url is null or foto_retirada_url like base || '%') and foto_retirada_url is distinct from caminho;
  end if;
  perform set_config('central.v2', '', true);
  return 'anexada';
end $$;

-- Conexão caiu na hora de confirmar? O aparelho pergunta aqui se aquele pedido chegou a ser gravado.
create or replace function public.v2_consultar_operacao(p_id uuid) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare o public.operacoes;
begin
  perform central.exigir_acesso();
  select * into o from public.operacoes where id = p_id;
  if o.id is null then return jsonb_build_object('situacao', 'nao_gravada'); end if;
  return jsonb_build_object('situacao', 'gravada', 'tipo', o.tipo, 'feita_em', o.feita_em, 'encomenda', central.uma(o.encomenda_id));
end $$;

create or replace function public.v2_marcar_impresso(p_encomenda_id uuid) returns void language plpgsql security definer set search_path = '' as $$
begin perform central.exigir_acesso(); update public.encomendas set impresso = true, impresso_em = now() where id = p_encomenda_id; end $$;

-- Excluir continua só da Gestão. O registro sai da tabela, mas o que ele dizia fica no rastro.
create or replace function public.v2_excluir(p_id uuid, p_encomenda_id uuid) returns jsonb language plpgsql security definer set search_path = '' as $$
declare e public.encomendas;
begin
  perform central.exigir_acesso(true);
  select * into e from public.encomendas where id = p_encomenda_id for update;
  if e.id is null then return jsonb_build_object('situacao', case when exists (select 1 from public.operacoes where encomenda_id = p_encomenda_id and tipo = 'exclusao') then 'excluida' else 'nao_encontrada' end); end if;
  perform set_config('central.v2', '1', true);
  delete from public.encomendas where id = e.id;
  insert into public.operacoes (id, tipo, encomenda_id, detalhe) values (p_id, 'exclusao', e.id, to_jsonb(e));
  update public.avisos_fila set situacao = 'cancelado', motivo = 'encomenda excluída', terminado_em = now() where encomenda_id = e.id and situacao = 'na_fila';
  perform set_config('central.v2', '', true);
  return jsonb_build_object('situacao', 'excluida');
end $$;

-- ---------------------------------------------------------------------------------------------------------
-- 7) Moradores (só Gestão)
-- ---------------------------------------------------------------------------------------------------------
create or replace function public.v2_salvar_morador(p_id uuid, p_nome text, p_apartamento text, p_bloco text default null, p_telefone text default null) returns jsonb language plpgsql security definer set search_path = '' as $$
declare v public.moradores; nn text := btrim(p_nome); ap text := btrim(p_apartamento); bl text := nullif(btrim(coalesce(p_bloco, '')), ''); tel text := nullif(btrim(coalesce(p_telefone, '')), ''); s text := 'salvo';
begin
  perform central.exigir_acesso(true);
  if coalesce(nn, '') = '' or coalesce(ap, '') = '' then raise exception 'Preencha apartamento e nome.' using errcode = '22023'; end if;
  select * into v from public.moradores where nome_normalizado = central.limpar(nn) and apartamento = ap and coalesce(bloco, '') = coalesce(bl, '') and id is distinct from p_id;
  if v.id is not null and p_id is null and v.ativo and v.created_at > now() - interval '2 minutes' and v.telefone is not distinct from tel then null; -- repetição de um cadastro cuja resposta se perdeu
  elsif v.id is not null and (v.ativo or p_id is not null) then return jsonb_build_object('situacao', 'ja_existe', 'ativo', v.ativo);
  elsif p_id is not null then
    update public.moradores set nome = nn, apartamento = ap, bloco = bl, telefone = case when p_telefone is null then telefone else tel end, nome_normalizado = central.limpar(nn) where id = p_id returning * into v; -- nulo = não mexer; vazio = apagar
    if v.id is null then return jsonb_build_object('situacao', 'nao_encontrado'); end if;
  elsif v.id is not null then -- estava arquivado: volta, em vez de criar outro
    update public.moradores set nome = nn, telefone = coalesce(tel, telefone), ativo = true, arquivado_em = null where id = v.id returning * into v; s := 'reativado';
  else insert into public.moradores (nome, apartamento, bloco, telefone, nome_normalizado) values (nn, ap, bl, tel, central.limpar(nn)) returning * into v; end if;
  return jsonb_build_object('situacao', s, 'morador', jsonb_build_object('id', v.id, 'nome', v.nome, 'apartamento', v.apartamento, 'bloco', v.bloco, 'telefone', v.telefone));
end $$;

-- Planilha: confere (p_aplicar = false) e grava (true) com a MESMA regra, tudo ou nada.
-- Célula de telefone vazia nunca apaga o telefone cadastrado; linha repetida entra uma vez; bloco "1" e "01" são o mesmo.
create or replace function public.v2_importar_moradores(p_linhas jsonb, p_arquivar boolean default false, p_aplicar boolean default false, p_arquivo text default null) returns jsonb language plpgsql security definer set search_path = '' as $$
declare r jsonb; u public.uploads_planilha;
begin
  perform central.exigir_acesso(true);
  if p_aplicar then perform pg_advisory_xact_lock(hashtextextended('central.importar', 0)); end if; -- uma importação por vez
  if jsonb_typeof(p_linhas) <> 'array' or jsonb_array_length(p_linhas) > 20000 then raise exception 'Planilha inválida ou grande demais.' using errcode = '22023'; end if;
  create temp table if not exists _imp (nn text, nome text, ap text, bl text, tel text, id uuid, ativo boolean, tel_atual text) on commit drop; delete from _imp where true;
  insert into _imp select distinct on (central.limpar(x.nome), ltrim(central.limpar(x.apartamento), '0'), ltrim(central.limpar(x.bloco), '0')) central.limpar(x.nome), btrim(x.nome), btrim(x.apartamento),
      coalesce(g.bloco, nullif(btrim(x.bloco), '')), nullif(btrim(x.telefone), '')
    from jsonb_to_recordset(p_linhas) as x(nome text, apartamento text, bloco text, telefone text)
    left join (select distinct on (k) k, bloco from (select ltrim(central.limpar(bloco), '0') k, bloco, bool_or(ativo) em_uso from public.moradores where btrim(bloco) <> '' group by bloco) y order by k, em_uso desc) g on g.k = ltrim(central.limpar(x.bloco), '0') and btrim(coalesce(x.bloco, '')) <> '' -- o bloco fica escrito como já está no cadastro
    where btrim(coalesce(x.nome, '')) <> '' and btrim(coalesce(x.apartamento, '')) <> ''
    order by central.limpar(x.nome), ltrim(central.limpar(x.apartamento), '0'), ltrim(central.limpar(x.bloco), '0'), (nullif(btrim(x.telefone), '') is null);
  update _imp i set id = m.id, ativo = m.ativo, tel_atual = m.telefone -- o mesmo morador pode ter um cadastro arquivado com o bloco escrito de outro jeito: vale o que está em uso
    from (select distinct on (nn, ap, bl) * from (select id, ativo, telefone, updated_at, central.limpar(nome) nn, ltrim(central.limpar(apartamento), '0') ap, ltrim(central.limpar(bloco), '0') bl from public.moradores) c order by nn, ap, bl, ativo desc, updated_at desc) m
    where m.nn = i.nn and m.ap = ltrim(central.limpar(i.ap), '0') and m.bl = ltrim(central.limpar(i.bl), '0');
  update _imp set tel = null where central.telefone_wa(tel) is null and central.telefone_wa(tel_atual) is not null; -- número incompleto nunca entra no lugar de um que funciona
  select jsonb_build_object('linhas', count(*), 'novos', count(*) filter (where id is null), 'atualizados', count(*) filter (where id is not null and (not ativo or tel is not null and tel is distinct from tel_atual)),
      'telefones_mantidos', count(*) filter (where id is not null and tel is null and tel_atual is not null),
      'arquivar', (select count(*) from public.moradores m where m.ativo and not exists (select 1 from _imp i where i.id = m.id)),
      'exemplos_novos', (select coalesce(jsonb_agg(e.t), '[]') from (select nome || ' (' || ap || coalesce(' Bl ' || bl, '') || ')' t from _imp where id is null order by ap, nome limit 5) e),
      'exemplos_arquivar', (select coalesce(jsonb_agg(e.t), '[]') from (select m.nome || ' (' || m.apartamento || coalesce(' Bl ' || m.bloco, '') || ')' t from public.moradores m where m.ativo and not exists (select 1 from _imp i where i.id = m.id) order by m.apartamento, m.nome limit 5) e))
    into r from _imp;
  if not p_aplicar then return r; end if;
  if (r ->> 'novos')::int + (r ->> 'atualizados')::int = 0 and not (p_arquivar and (r ->> 'arquivar')::int > 0) then -- nada a fazer: pode ser a repetição de uma gravação cuja resposta se perdeu
    select * into u from public.uploads_planilha where arquivo_nome = left(coalesce(p_arquivo, ''), 200) and enviado_por = auth.uid()::text and aplicado_em > now() - interval '3 minutes' order by aplicado_em desc limit 1;
    if u.id is not null then return r || jsonb_build_object('aplicado', true, 'novos', u.total_novos, 'atualizados', u.total_atualizados, 'arquivados', u.total_arquivados); end if;
  end if;
  if p_arquivar then update public.moradores m set ativo = false, arquivado_em = now() where m.ativo and not exists (select 1 from _imp i where i.id = m.id); end if;
  update public.moradores m set telefone = coalesce(i.tel, m.telefone), ativo = true, arquivado_em = null from _imp i where i.id = m.id and (not m.ativo or i.tel is not null and i.tel is distinct from m.telefone);
  insert into public.moradores (nome, apartamento, bloco, telefone, nome_normalizado) select nome, ap, bl, tel, nn from _imp where id is null;
  insert into public.uploads_planilha (arquivo_nome, enviado_por, total_novos, total_atualizados, total_arquivados, aplicado, aplicado_em)
    values (left(coalesce(p_arquivo, ''), 200), auth.uid(), (r ->> 'novos')::int, (r ->> 'atualizados')::int, case when p_arquivar then (r ->> 'arquivar')::int else 0 end, true, now());
  return r || jsonb_build_object('aplicado', true, 'arquivados', case when p_arquivar then (r ->> 'arquivar')::int else 0 end);
end $$;

-- ---------------------------------------------------------------------------------------------------------
-- 8) Avisos: pedir, parar, reenviar (porteiro) e trabalhar a fila (só o servidor)
-- ---------------------------------------------------------------------------------------------------------
create or replace function public.v2_avisar(p_tipo text default 'chegada', p_encomenda_id uuid default null, p_fora_de_hora boolean default false, p_minimo int default 8, p_maximo int default 20, p_a_cada int default 10, p_pausa int default 90) returns jsonb language plpgsql security definer set search_path = '' as $$
declare h int := central.hora(); q int; sem int;
begin
  perform central.exigir_acesso();
  if p_tipo not in ('chegada', 'reaviso') then raise exception 'tipo desconhecido' using errcode = '22023'; end if;
  if not coalesce(p_fora_de_hora, false) and (h < 8 or h >= 20) then return jsonb_build_object('situacao', 'fora_do_horario', 'avisos', central.avisos_estado()); end if;
  perform 1 from public.avisos_ritmo where id for update;
  with alvo as (select e.id, central.telefone_wa(m.telefone) fone, e.recebida_em from public.encomendas e left join public.moradores m on m.id = e.morador_id where e.status <> 'retirada' and case
      when p_encomenda_id is not null then e.id = p_encomenda_id
      when exists (select 1 from public.avisos_fila f where f.encomenda_id = e.id and f.situacao = 'incerto' and not exists (select 1 from public.avisos_fila g where g.encomenda_id = e.id and g.n > f.n)) then false -- pode ter chegado: só reenvia se o porteiro mandar, uma por uma
      when p_tipo = 'chegada' then e.status = 'recebida' else e.recebida_em <= now() - interval '7 days' and not exists (select 1 from public.notificacoes n where n.encomenda_id = e.id and n.status_envio <> 'falha' and n.enviada_em > now() - interval '20 hours') end),
    posto as (insert into public.avisos_fila (encomenda_id, tipo) select id, case when p_encomenda_id is null then p_tipo when recebida_em <= now() - interval '7 days' then 'reaviso' else 'chegada' end from alvo where fone is not null order by recebida_em, id on conflict do nothing returning 1)
  select (select count(*) from posto), (select count(*) from alvo where fone is null) into q, sem;
  update public.avisos_ritmo set minimo = least(greatest(coalesce(p_minimo, 8), 2), 600), maximo = least(greatest(coalesce(p_maximo, 20), coalesce(p_minimo, 8) + 1, 3), 900), a_cada = greatest(coalesce(p_a_cada, 10), 1), pausa = least(greatest(coalesce(p_pausa, 90), 5), 3600),
    fora_de_hora_ate = case when p_fora_de_hora then now() + interval '3 hours' else fora_de_hora_ate end, proximo_em = greatest(proximo_em, now() + interval '4 seconds'), seguidos = case when exists (select 1 from public.avisos_fila where situacao = 'enviando') then seguidos else 0 end where id;
  return jsonb_build_object('situacao', 'ok', 'postos', q, 'sem_telefone', sem, 'avisos', central.avisos_estado());
end $$;

-- Aviso pelo WhatsApp do próprio aparelho (reserva do envio automático): devolve o telefone só daquele morador.
create or replace function public.v2_contato(p_encomenda_id uuid) returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform central.exigir_acesso();
  return (select jsonb_build_object('numero', central.telefone_wa(m.telefone)) from public.encomendas e join public.moradores m on m.id = e.morador_id where e.id = p_encomenda_id);
end $$;

create or replace function public.v2_marcar_avisada(p_encomenda_id uuid) returns jsonb language plpgsql security definer set search_path = '' as $$
declare e public.encomendas;
begin
  perform central.exigir_acesso();
  select * into e from public.encomendas where id = p_encomenda_id for update;
  if e.id is null then return jsonb_build_object('situacao', 'nao_encontrada'); end if;
  if e.status = 'retirada' then return jsonb_build_object('situacao', 'ja_retirada', 'encomenda', central.uma(e.id)); end if;
  update public.encomendas set status = 'notificada' where id = e.id and status = 'recebida';
  update public.avisos_fila set situacao = 'cancelado', motivo = 'o porteiro informou que o morador já foi avisado', terminado_em = now() where encomenda_id = e.id and situacao in ('na_fila', 'falhou', 'incerto');
  insert into public.notificacoes (encomenda_id, morador_id, canal, telefone_destino, status_envio, enviada_em) select e.id, e.morador_id, 'whatsapp', (select telefone from public.moradores where id = e.morador_id), 'enviada', now()
    where not central.avisado_depois(e.id, now() - interval '1 minute'); -- o pedido pode ser uma repetição
  return jsonb_build_object('situacao', 'avisada', 'encomenda', central.uma(e.id));
end $$;

create or replace function public.v2_avisos() returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin perform central.exigir_acesso(); return central.avisos_estado(); end $$;

create or replace function public.v2_parar_avisos() returns jsonb language plpgsql security definer set search_path = '' as $$
declare q int;
begin
  perform central.exigir_acesso();
  update public.avisos_fila set situacao = 'cancelado', motivo = 'parado pela portaria', terminado_em = now() where situacao = 'na_fila'; get diagnostics q = row_count;
  return jsonb_build_object('situacao', 'ok', 'parados', q, 'avisos', central.avisos_estado());
end $$;

-- Quem envia pega um aviso por vez. Só um trabalhador por vez, e o intervalo entre mensagens fica guardado aqui.
create or replace function public.v2_proximo_aviso(p_trabalhador uuid) returns jsonb language plpgsql security definer set search_path = '' as $$
declare r public.avisos_ritmo; f public.avisos_fila; l central.lista; fone text; porque text; h int := central.hora();
begin
  select * into r from public.avisos_ritmo where id for update;
  if r.trabalhador is distinct from p_trabalhador and r.trabalhador_ate > now() then return jsonb_build_object('acao', 'ocupado'); end if;
  update public.avisos_fila set situacao = 'incerto', motivo = 'o envio foi interrompido; confira no WhatsApp antes de reenviar', terminado_em = now() where situacao = 'enviando' and enviando_desde < now() - interval '2 minutes';
  if not coalesce(r.fora_de_hora_ate > now(), false) then update public.avisos_fila set situacao = 'cancelado', motivo = 'o pedido era de outro dia', terminado_em = now() where situacao = 'na_fila' and pedido_em < central.dia(); end if;
  loop
    select * into f from public.avisos_fila where situacao = 'na_fila' order by n limit 1 for update;
    if f.id is null then update public.avisos_ritmo set trabalhador = null, trabalhador_ate = null where id; return jsonb_build_object('acao', 'fim'); end if;
    if (h < 8 or h >= 21) and not coalesce(r.fora_de_hora_ate > now(), false) then -- nada sai de surpresa no dia seguinte: o que faltou volta para "Falta avisar"
      update public.avisos_fila set situacao = 'cancelado', motivo = 'passou do horário de envio', terminado_em = now() where situacao = 'na_fila';
      update public.avisos_ritmo set trabalhador = null, trabalhador_ate = null where id; return jsonb_build_object('acao', 'fora_do_horario');
    end if;
    update public.avisos_ritmo set trabalhador = p_trabalhador, trabalhador_ate = now() + interval '45 seconds' where id;
    if r.proximo_em > now() then return jsonb_build_object('acao', 'esperar', 'ms', ceil(extract(epoch from r.proximo_em - now()) * 1000)); end if;
    select * into l from central.lista where id = f.encomenda_id; -- confere de novo, no último instante, se ainda faz sentido avisar
    select central.telefone_wa(telefone) into fone from public.moradores where id = l.morador_id;
    porque := case when l.id is null then 'encomenda excluída' when l.status = 'retirada' then 'retirada antes do envio' when fone is null then 'morador sem telefone'
      when central.avisado_depois(l.id, f.pedido_em) then 'já avisado por outro aparelho' end; -- a página atual pode avisar no meio do caminho
    if porque is not null then update public.avisos_fila set situacao = 'cancelado', motivo = porque, terminado_em = now() where id = f.id; continue; end if;
    update public.avisos_fila set situacao = 'enviando', enviando_desde = now(), tentativas = tentativas + 1 where id = f.id;
    return jsonb_build_object('acao', 'enviar', 'id', f.id, 'tipo', f.tipo, 'numero', fone, 'nome', l.nome, 'apartamento', l.apartamento, 'bloco', l.bloco, 'codigo', l.codigo, 'transportadora', l.transportadora, 'dias', floor(extract(epoch from now() - l.recebida_em) / 86400));
  end loop;
end $$;

-- p_parar: o WhatsApp do condomínio está fora do ar; em vez de falhar um por um, o resto volta para "Falta avisar".
create or replace function public.v2_concluir_aviso(p_id uuid, p_resultado text, p_provedor_id text default null, p_motivo text default null, p_parar boolean default false) returns text language plpgsql security definer set search_path = '' as $$
declare f public.avisos_fila; r public.avisos_ritmo; m record;
begin
  if p_resultado not in ('enviado', 'falhou', 'incerto') then raise exception 'resultado desconhecido' using errcode = '22023'; end if;
  perform 1 from public.avisos_ritmo where id for update; -- mesma ordem de travas de v2_avisar
  if p_parar then update public.avisos_fila set situacao = 'cancelado', motivo = left(coalesce(p_motivo, 'envio interrompido'), 300), terminado_em = now() where situacao = 'na_fila'; end if;
  update public.avisos_fila set situacao = p_resultado, provedor_id = p_provedor_id, motivo = left(p_motivo, 300), terminado_em = now() where id = p_id and situacao in ('enviando', 'incerto') returning * into f;
  if f.id is null then return 'ja_concluido'; end if;
  select e.morador_id, x.telefone into m from public.encomendas e left join public.moradores x on x.id = e.morador_id where e.id = f.encomenda_id;
  if found and p_resultado <> 'incerto' then
    if p_resultado = 'enviado' then update public.encomendas set status = 'notificada' where id = f.encomenda_id and status = 'recebida'; end if;
    insert into public.notificacoes (encomenda_id, morador_id, canal, telefone_destino, status_envio, provider_sid, erro, enviada_em)
      values (f.encomenda_id, m.morador_id, 'whatsapp', m.telefone, case p_resultado when 'enviado' then 'enviada' else 'falha' end, p_provedor_id, left(p_motivo, 300), case when p_resultado = 'enviado' then now() end);
  end if;
  select * into r from public.avisos_ritmo where id for update;
  update public.avisos_ritmo set seguidos = r.seguidos + 1, proximo_em = now() + make_interval(secs => r.minimo + random() * (r.maximo - r.minimo) + case when (r.seguidos + 1) % r.a_cada = 0 then r.pausa else 0 end) where id;
  return p_resultado;
end $$;

-- ---------------------------------------------------------------------------------------------------------
-- 9) Quem pode chamar o quê: contas da Central chamam as funções das telas; só o servidor trabalha a fila.
-- ---------------------------------------------------------------------------------------------------------
do $$ declare f record; begin
  for f in select p.oid::regprocedure::text a, p.proname n from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname like 'v2\_%' loop
    execute format('revoke all on function %s from public, anon, authenticated', f.a);
    execute format('grant execute on function %s to %s', f.a, case when f.n in ('v2_proximo_aviso', 'v2_concluir_aviso') then 'service_role' else 'authenticated' end);
  end loop;
end $$;
notify pgrst, 'reload schema'; -- a API passa a enxergar as funções novas na hora
commit;

-- Conferência que aparece no final: "tudo certo" quer dizer que a versão 2 já enxerga as encomendas.
select case when f.n <> 23 or p.vistas <> p.existem then 'confira: algo não ficou como esperado' when c.n > 0 then 'tudo certo no banco, mas há conta sem perfil: ela não entra na versão 2' else 'tudo certo' end as resultado,
  f.n as funcoes_da_versao_2, p.existem as pendentes_no_banco, p.vistas as pendentes_que_a_versao_2_enxerga, c.n as contas_sem_perfil
from (select count(*) n from auth.users u where not exists (select 1 from public.perfis x where x.id = u.id)) c, (select count(*) n from pg_proc where pronamespace = 'public'::regnamespace and proname like 'v2\_%') f,
  (select (select count(*) from public.encomendas where status <> 'retirada') existem, (select count(*) from central.lista where status <> 'retirada') vistas) p;
