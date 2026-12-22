// Junta os arquivos de uma medição e imprime mediana e p95. Uso: node testes/medir/resumo.mjs <pasta> [<pasta2>]
import { readdirSync, readFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { estat } from './porteiro.mjs';
export function resumir(pasta) {
  const L = readdirSync(pasta)
      .filter((f) => f.endsWith('.json'))
      .map((f) => JSON.parse(readFileSync(path.join(pasta, f)))),
    de = (p) => L.filter((x) => x.parte === p),
    itens = (p) => de(p).flatMap((x) => x.itens || []),
    c = (v, k) => estat(v.map((x) => x[k]).filter((x) => typeof x === 'number')),
    r = itens('receber'),
    l = itens('lote'),
    b = itens('baixa'),
    s = itens('busca'),
    a = de('abrir')[0] || {};
  return {
    abrir_fria: estat(a.fria || []),
    abrir_quente: estat(a.quente || []),
    receber: {
      leitura: c(r, 'leitura'),
      salvar: c(r, 'salvar'),
      espera: c(r, 'espera'),
      toques: c(r, 'toques'),
      rolagens: c(r, 'rolagens'),
      pixels: c(r, 'pixels'),
      teclas: c(r, 'teclas'),
      humano: c(r, 'humano'),
    },
    baixa: {
      identificar: c(b, 'identificar'),
      confirmar: c(b, 'confirmar'),
      espera: c(b, 'espera'),
      toques: c(b, 'toques'),
      rolagens: c(b, 'rolagens'),
      humano: c(b, 'humano'),
      certos: b.filter((x) => x.certo).length,
    },
    busca: { tempo: c(s, 'busca'), final: c(s, 'final'), teclas: c(s, 'teclas'), cartoes: c(s, 'cartoes') },
    lote: {
      leituras: l.length,
      por_caixa: c(l, 'total'),
      minutos: Math.round(de('lote').reduce((t, x) => t + x.duracao, 0) / 600) / 100,
      toques: l.reduce((t, x) => t + x.toques, 0),
      rolagens: l.reduce((t, x) => t + x.rolagens, 0),
      teclas: l.reduce((t, x) => t + x.teclas, 0),
      duplicadas: l.filter((x) => x.repetida && !x.evitada).length,
    },
  };
}
if (process.argv[2] && import.meta.url.endsWith(path.basename(process.argv[1])))
  for (const p of process.argv.slice(2))
    if (existsSync(p)) {
      const R = resumir(p),
        f = (e) => (e?.n ? `${e.mediana} / ${e.p95} (n=${e.n})` : JSON.stringify(e));
      console.log('== ' + p);
      for (const [k, v] of Object.entries(R))
        if (v.mediana !== undefined || v.n === 0) console.log(k.padEnd(24), f(v));
        else for (const [q, w] of Object.entries(v)) console.log((k + '.' + q).padEnd(24), f(w));
    }
