#!/bin/bash
# Mede uma versão inteira, em grupos de até 3 processos, cada um com a sua cópia do banco.
# Uso: testes/medir/rodar.sh antes|depois <pasta-de-saida>
set -uo pipefail
AQUI="$(cd "$(dirname "$0")" && pwd)"; V="$1"; S="$2"; mkdir -p "$S"
P=(psql -h 127.0.0.1 -p "${PG_PORTA:-54329}" -U postgres -q -X -At)
uma() { local n="m_${V}_$(echo "$1" | tr ':-' '__')"; "${P[@]}" -d postgres -c "drop database if exists $n with (force)" -c "create database $n template $V" 2>/dev/null; BANCO="$n" timeout 400 node "$AQUI/medir-$V.mjs" "$1" "$S/$(echo "$1" | tr ':' '-').json"; "${P[@]}" -d postgres -c "drop database if exists $n with (force)" 2>/dev/null; }
grupo() { for x in "$@"; do uma "$x" & sleep 1.5; done; wait; }
grupo receber:1 receber:2 receber:3
grupo baixa:1 baixa:2 baixa:3
grupo abrir busca
grupo lote:0-7 lote:7-14 lote:14-21
echo "fim $V"
