-- Estrutura do banco da Central de Encomendas como ela é antes da versão 2.
-- Serve só para montar um banco de teste (local ou um projeto Supabase de teste).
-- Não contém dados e não deve ser executada na base em uso.

create table public.perfis (
  id                 uuid not null,
  papel              text not null default 'portaria'::text,
  nome               text,
  criado_em          timestamp with time zone not null default now()
);

create table public.moradores (
  id                 uuid not null default gen_random_uuid(),
  nome               text not null,
  apartamento        text not null,
  bloco              text,
  telefone           text,
  nome_normalizado   text,
  ativo              boolean not null default true,
  arquivado_em       timestamp with time zone,
  created_at         timestamp with time zone not null default now(),
  updated_at         timestamp with time zone not null default now()
);

create table public.encomendas (
  id                 uuid not null default gen_random_uuid(),
  morador_id         uuid,
  transportadora     text,
  codigo_rastreio    text,
  codigo_retirada    text not null,
  peso               numeric,
  foto_url           text,
  porteiro_recebeu   text,
  observacoes        text,
  status             text not null default 'recebida'::text,
  retirada_em        timestamp with time zone,
  retirada_por       text,
  assinatura_url     text,
  foto_retirada_url  text,
  recebida_em        timestamp with time zone not null default now(),
  created_at         timestamp with time zone not null default now(),
  updated_at         timestamp with time zone not null default now(),
  impresso           boolean not null default false,
  impresso_em        timestamp with time zone
);

create table public.historico_status (
  id                 uuid not null default gen_random_uuid(),
  encomenda_id       uuid not null,
  status_anterior    text,
  status_novo        text not null,
  alterado_por       text,
  alterado_em        timestamp with time zone not null default now()
);

create table public.notificacoes (
  id                 uuid not null default gen_random_uuid(),
  encomenda_id       uuid,
  morador_id         uuid,
  canal              text not null default 'whatsapp'::text,
  telefone_destino   text,
  status_envio       text not null default 'pendente'::text,
  provider_sid       text,
  erro               text,
  enviada_em         timestamp with time zone,
  created_at         timestamp with time zone not null default now()
);

create table public.uploads_planilha (
  id                 uuid not null default gen_random_uuid(),
  arquivo_nome       text,
  enviado_por        text,
  total_novos        integer not null default 0,
  total_atualizados  integer not null default 0,
  total_arquivados   integer not null default 0,
  aplicado           boolean not null default false,
  aplicado_em        timestamp with time zone,
  created_at         timestamp with time zone not null default now()
);

alter table public.perfis add constraint perfis_pkey PRIMARY KEY (id);
alter table public.moradores add constraint moradores_pkey PRIMARY KEY (id);
alter table public.encomendas add constraint encomendas_pkey PRIMARY KEY (id);
alter table public.historico_status add constraint historico_status_pkey PRIMARY KEY (id);
alter table public.notificacoes add constraint notificacoes_pkey PRIMARY KEY (id);
alter table public.uploads_planilha add constraint uploads_planilha_pkey PRIMARY KEY (id);
alter table public.perfis add constraint perfis_papel_check CHECK ((papel = ANY (ARRAY['portaria'::text, 'gestao'::text])));
alter table public.encomendas add constraint encomendas_status_check CHECK ((status = ANY (ARRAY['recebida'::text, 'notificada'::text, 'retirada'::text])));
alter table public.notificacoes add constraint notificacoes_status_envio_check CHECK ((status_envio = ANY (ARRAY['pendente'::text, 'enviada'::text, 'entregue'::text, 'lida'::text, 'falha'::text])));
alter table public.perfis add constraint perfis_id_fkey FOREIGN KEY (id) REFERENCES auth.users(id) ON DELETE CASCADE;
alter table public.encomendas add constraint encomendas_morador_id_fkey FOREIGN KEY (morador_id) REFERENCES moradores(id) ON DELETE SET NULL;
alter table public.historico_status add constraint historico_status_encomenda_id_fkey FOREIGN KEY (encomenda_id) REFERENCES encomendas(id) ON DELETE CASCADE;
alter table public.notificacoes add constraint notificacoes_encomenda_id_fkey FOREIGN KEY (encomenda_id) REFERENCES encomendas(id) ON DELETE CASCADE;
alter table public.notificacoes add constraint notificacoes_morador_id_fkey FOREIGN KEY (morador_id) REFERENCES moradores(id) ON DELETE SET NULL;

CREATE INDEX idx_encomendas_morador ON public.encomendas USING btree (morador_id);
CREATE INDEX idx_encomendas_rastreio ON public.encomendas USING btree (codigo_rastreio);
CREATE INDEX idx_encomendas_status ON public.encomendas USING btree (status);
CREATE UNIQUE INDEX uq_encomendas_codigo_ativo ON public.encomendas USING btree (codigo_retirada) WHERE (status <> 'retirada'::text);
CREATE INDEX idx_historico_encomenda ON public.historico_status USING btree (encomenda_id);
CREATE INDEX idx_moradores_apto ON public.moradores USING btree (apartamento, bloco);
CREATE INDEX idx_moradores_ativo ON public.moradores USING btree (ativo);
CREATE UNIQUE INDEX uq_moradores_ident ON public.moradores USING btree (nome_normalizado, apartamento, COALESCE(bloco, ''::text));
CREATE INDEX idx_notif_encomenda ON public.notificacoes USING btree (encomenda_id);
CREATE INDEX idx_notif_status ON public.notificacoes USING btree (status_envio);

CREATE OR REPLACE FUNCTION public.log_status_encomenda()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
begin
  if (tg_op = 'INSERT') then
    insert into public.historico_status (encomenda_id, status_anterior, status_novo)
    values (new.id, null, new.status);
  elsif (new.status is distinct from old.status) then
    insert into public.historico_status (encomenda_id, status_anterior, status_novo)
    values (new.id, old.status, new.status);
  end if;
  return new;
end;
$function$;

CREATE OR REPLACE FUNCTION public.meu_papel()
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select papel from public.perfis where id = auth.uid();
$function$;

CREATE OR REPLACE FUNCTION public.set_updated_at()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
begin
  new.updated_at = now();
  return new;
end;
$function$;

CREATE TRIGGER trg_encomendas_log_status AFTER INSERT OR UPDATE ON public.encomendas FOR EACH ROW EXECUTE FUNCTION log_status_encomenda();
CREATE TRIGGER trg_encomendas_updated BEFORE UPDATE ON public.encomendas FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER trg_moradores_updated BEFORE UPDATE ON public.moradores FOR EACH ROW EXECUTE FUNCTION set_updated_at();

alter table public.perfis enable row level security;
alter table public.moradores enable row level security;
alter table public.encomendas enable row level security;
alter table public.historico_status enable row level security;
alter table public.notificacoes enable row level security;
alter table public.uploads_planilha enable row level security;

insert into storage.buckets (id, name, public) values ('comprovantes', 'comprovantes', false) on conflict (id) do nothing;
