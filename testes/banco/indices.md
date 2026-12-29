# Índices da versão 2: por que estes três

Tempo de cada função, em milissegundos (mediana de 11 execuções), num Postgres local com dados fictícios.
"sem X" é o tempo quando aquele índice não existe. Para repetir: `node testes/banco/medir-indices.mjs <banco descartável>`.

**Ficaram:** `encomendas_retirada` (abrir a tela), `encomendas_recebida` (histórico e relatório) e `encomendas_rastreio_limpo` (conferir rastreio repetido).
**Ficaram de fora:** `encomendas_codigo` e `encomendas_pendentes`. O ganho era de poucos milissegundos, que ninguém percebe, e cada índice deixa a gravação um pouco mais lenta.

## 14.400 encomendas (cerca de 1 ano)
| situação | abrir | histórico (1ª página) | retiradas (1ª página) | recebidas hoje | código do cupom | registrar com rastreio | relatório 30 dias | busca no histórico |
|---|---|---|---|---|---|---|---|---|
| com todos | 22.7 | 1.9 | 2.1 | 1.4 | 0.6 | 1.1 | 6.3 | 7.8 |
| sem encomendas_codigo | 27.6 | 1.8 | 1.9 | 1.5 | 1.9 | 1.5 | 4.4 | 5.5 |
| sem encomendas_pendentes | 21.6 | 1.4 | 1.4 | 1.2 | 0.4 | 0.9 | 4.3 | 4.7 |
| sem encomendas_rastreio_limpo | 20.8 | 1.2 | 1.4 | 1.6 | 0.5 | 7.6 | 4.8 | 6.7 |
| sem encomendas_recebida | 22.2 | 10.8 | 1.4 | 1.6 | 0.3 | 1.3 | 10.7 | 7.8 |
| sem encomendas_retirada | 78.1 | 1.4 | 17.7 | 2.1 | 0.6 | 1.3 | 7.2 | 8.2 |
| sem nenhum | 148.2 | 16.5 | 19.2 | 4.1 | 2.2 | 8.1 | 6.3 | 4.8 |

encomendas: 14491; tamanho dos índices: encomendas_codigo 464 kB, encomendas_pendentes 40 kB, encomendas_pkey 592 kB, encomendas_rastreio_limpo 312 kB, encomendas_recebida 592 kB, encomendas_retirada 568 kB

## 43.200 encomendas (cerca de 3 anos)
| situação | abrir | histórico (1ª página) | retiradas (1ª página) | recebidas hoje | código do cupom | registrar com rastreio | relatório 30 dias | busca no histórico |
|---|---|---|---|---|---|---|---|---|
| com todos | 26.2 | 1.6 | 2.1 | 1.5 | 0.4 | 1.1 | 11.6 | 5.2 |
| sem encomendas_codigo | 27.7 | 1.6 | 2.0 | 2.1 | 5.7 | 3.8 | 8.7 | 5.6 |
| sem encomendas_pendentes | 28.9 | 1.8 | 2.1 | 2.1 | 0.7 | 1.4 | 13.7 | 8.5 |
| sem encomendas_rastreio_limpo | 33.2 | 1.9 | 2.2 | 2.1 | 0.9 | 24.9 | 8.9 | 5.3 |
| sem encomendas_recebida | 39.8 | 48.8 | 2.2 | 3.6 | 0.7 | 1.5 | 25.8 | 8.6 |
| sem encomendas_retirada | 186.9 | 1.8 | 52.9 | 2.3 | 0.7 | 1.3 | 13.3 | 8.1 |
| sem nenhum | 380.8 | 40.7 | 34.0 | 6.2 | 4.3 | 41.0 | 25.3 | 7.7 |

encomendas: 43382; tamanho dos índices: encomendas_codigo 1352 kB, encomendas_pendentes 48 kB, encomendas_pkey 1736 kB, encomendas_rastreio_limpo 904 kB, encomendas_recebida 1728 kB, encomendas_retirada 1704 kB
