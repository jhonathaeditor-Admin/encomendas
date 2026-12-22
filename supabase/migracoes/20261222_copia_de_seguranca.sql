-- Cópia de segurança dos dados, feita dentro do próprio banco. Rode ANTES de 20261222_central_v2.sql.
--
-- Copia as seis tabelas para uma gaveta separada, "copia_20261222", que a API não publica: ninguém a vê pelo site.
-- Só lê as tabelas em uso; não muda nada nelas e a portaria pode continuar trabalhando.
-- As fotos não entram aqui: ficam no Storage, e a versão 2 não mexe nas que já existem.
-- Se a gaveta já existir, o banco avisa ("already exists") e a cópia anterior fica como está.
begin isolation level repeatable read; -- todas as tabelas copiadas no mesmo instante
create schema copia_20261222;
revoke all on schema copia_20261222 from public;
create table copia_20261222.perfis as table public.perfis;
create table copia_20261222.moradores as table public.moradores;
create table copia_20261222.encomendas as table public.encomendas;
create table copia_20261222.historico_status as table public.historico_status;
create table copia_20261222.notificacoes as table public.notificacoes;
create table copia_20261222.uploads_planilha as table public.uploads_planilha;
-- fechada também linha por linha, sem nenhuma regra que libere: só quem administra o banco lê
alter table copia_20261222.perfis enable row level security;
alter table copia_20261222.moradores enable row level security;
alter table copia_20261222.encomendas enable row level security;
alter table copia_20261222.historico_status enable row level security;
alter table copia_20261222.notificacoes enable row level security;
alter table copia_20261222.uploads_planilha enable row level security;
commit;

-- Conferência: as duas colunas de cada linha têm de ser iguais (ou a primeira maior, se alguém gravou neste meio-tempo).
select 'moradores' as tabela, (select count(*) from public.moradores) as em_uso, (select count(*) from copia_20261222.moradores) as copiadas
union all select 'encomendas', (select count(*) from public.encomendas), (select count(*) from copia_20261222.encomendas)
union all select 'historico_status', (select count(*) from public.historico_status), (select count(*) from copia_20261222.historico_status)
union all select 'notificacoes', (select count(*) from public.notificacoes), (select count(*) from copia_20261222.notificacoes)
union all select 'uploads_planilha', (select count(*) from public.uploads_planilha), (select count(*) from copia_20261222.uploads_planilha)
union all select 'perfis', (select count(*) from public.perfis), (select count(*) from copia_20261222.perfis);

-- Quando não precisar mais dela (sugestão: depois de um mês de uso da versão 2):
-- drop schema copia_20261222 cascade;
