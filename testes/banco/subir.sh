#!/bin/bash
# Sobe um Postgres local e descartável e cria o banco de teste com dados fictícios.
# Uso: testes/banco/subir.sh <nome-do-banco> [antes|depois] [encomendas]
#   antes  = estrutura atual, sem a migração
#   depois = estrutura atual + migração da versão 2 (padrão)
# Regras de acesso: usa regras-de-teste.sql; para ensaiar com as regras reais, aponte POLITICAS_ANTES para o arquivo delas.
set -euo pipefail
AQUI="$(cd "$(dirname "$0")" && pwd)"; RAIZ="$(cd "$AQUI/../.." && pwd)"
BANCO="${1:-central}"; ESTADO="${2:-depois}"; QTD="${3:-14400}"
BIN="${PG_BIN:-$(ls -d /usr/lib/postgresql/*/bin | tail -1)}"; DADOS="${PG_DADOS:-/var/lib/postgresql/central-teste}"; PORTA="${PG_PORTA:-54329}"
como() { if [ "$(id -u)" = 0 ]; then runuser -u postgres -- "$@"; else "$@"; fi; }
if [ ! -s "$DADOS/PG_VERSION" ]; then
  mkdir -p "$DADOS"; [ "$(id -u)" = 0 ] && chown postgres "$DADOS"
  como "$BIN/initdb" -D "$DADOS" -U postgres -A trust -E UTF8 --locale=C.UTF-8 >/dev/null
fi
if ! como "$BIN/pg_ctl" -D "$DADOS" status >/dev/null 2>&1; then
  como "$BIN/pg_ctl" -D "$DADOS" -w -l "$DADOS/log" -o "-p $PORTA -c listen_addresses=127.0.0.1 -c unix_socket_directories='' -c fsync=off -c synchronous_commit=off -c timezone=UTC" start >/dev/null
fi
P=(psql -h 127.0.0.1 -p "$PORTA" -U postgres -v ON_ERROR_STOP=1 -q -X)
"${P[@]}" -d postgres -c "drop database if exists \"$BANCO\" with (force)" -c "create database \"$BANCO\""
"${P[@]}" -d "$BANCO" -f "$AQUI/supabase-falso.sql" -f "$RAIZ/supabase/base/estrutura.sql" >/dev/null
node "$AQUI/dados.mjs" "$QTD" | "${P[@]}" -d "$BANCO" >/dev/null
"${P[@]}" -d "$BANCO" < "${POLITICAS_ANTES:-$AQUI/regras-de-teste.sql}"
if [ "$ESTADO" = depois ]; then "${P[@]}" -d "$BANCO" -f "$RAIZ/supabase/migracoes/20261222_central_v2.sql" >/dev/null; fi
echo "banco '$BANCO' pronto ($ESTADO): $("${P[@]}" -d "$BANCO" -At -c "select (select count(*) from encomendas)||' encomendas, '||(select count(*) from encomendas where status<>'retirada')||' pendentes, '||(select count(*) from moradores where ativo)||' moradores ativos'")"
