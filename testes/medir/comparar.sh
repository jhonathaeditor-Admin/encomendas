#!/bin/bash
# Mede as duas versões uma ao lado da outra, na mesma máquina e alternando, cada processo com a sua cópia do banco.
# Uso: testes/medir/comparar.sh <pasta-de-saida>   (cria <pasta>/antes e <pasta>/depois; leva uns 10 minutos)
set -uo pipefail
AQUI="$(cd "$(dirname "$0")" && pwd)"; S="$1"; mkdir -p "$S/antes" "$S/depois"
P=(psql -h 127.0.0.1 -p "${PG_PORTA:-54329}" -U postgres -q -X -At)
uma() { local v="$1" x="$2" n; n="m_${v}_$(echo "$x" | tr ':-' '__')"; "${P[@]}" -d postgres -c "drop database if exists $n with (force)" -c "create database $n template $v" 2>/dev/null; BANCO="$n" timeout 400 node "$AQUI/medir-$v.mjs" "$x" "$S/$v/$(echo "$x" | tr ':' '-').json"; "${P[@]}" -d postgres -c "drop database if exists $n with (force)" 2>/dev/null; }
grupo() { local v; for v in antes depois; do echo "-- $v: $*"; for x in "$@"; do uma "$v" "$x" & sleep 1.5; done; wait; done; }
grupo receber:1 receber:2 receber:3
grupo baixa:1 baixa:2 baixa:3
grupo abrir busca
grupo lote:0-7 lote:7-14 lote:14-21
echo fim
