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
    c = (v, k) => estat(v.map(typeof k === 'function' ? k : (x) => x[k]).filter((x) => Number.isFinite(x))),
    r = itens('receber'),
    l = itens('lote'),
    b = itens('baixa'),
    s = itens('busca'),
    a = de('abrir')[0] || {},
    parte = (v, fase) =>
      Object.fromEntries(
        ['pagina', 'envio', 'servidor', 'banco', 'chamadas', 'kb'].map((k) => [k, c(v, (x) => x.partes?.[fase]?.[k])]),
      ),
    soma = (v, k) => v.reduce((t, x) => t + (x[k] || 0), 0),
    quantos = (v, k) => `${v.filter((x) => x[k]).length}/${v.length}`;
  return {
    abrir_fria: estat(a.fria || []),
    abrir_quente: estat(a.quente || []),
    receber: {
      leitura: c(r, 'leitura'),
      salvar: c(r, 'salvar'),
      parado: c(r, (x) => x.leitura + (x.salvar || 0)), // tempo em que o porteiro só espera
      toques: c(r, 'toques'),
      rolagens: c(r, 'rolagens'),
      pixels: c(r, 'pixels'),
      teclas: c(r, 'teclas'),
      humano: c(r, 'humano'),
      cupons: quantos(r, 'imprimiu'),
      certos: de('receber')
        .map((x) => x.resultado?.certos || '?')
        .join(' '), // conferidos no banco: caixa no morador certo
    },
    leitura_partes: parte(r, 'leitura'),
    salvar_partes: parte(r, 'salvar'),
    baixa: {
      identificar: c(b, 'identificar'),
      livre: c(b, 'livre'), // toque → já dá para mostrar o próximo cupom (só na versão 2)
      confirmar: c(b, 'confirmar'), // toque → gravada no servidor
      parado: c(b, (x) => x.identificar + (x.livre ?? x.confirmar)), // na versão 2 dá para seguir antes da confirmação
      toques: c(b, 'toques'),
      rolagens: c(b, 'rolagens'),
      humano: c(b, 'humano'),
      certos: quantos(b, 'certo'),
    },
    confirmar_partes: parte(b, 'confirmar'),
    busca: { tempo: c(s, 'busca'), final: c(s, 'final'), teclas: c(s, 'teclas'), cartoes: c(s, 'cartoes') },
    lote: {
      leituras: l.length,
      por_caixa: c(l, 'total'),
      minutos: Math.round(de('lote').reduce((t, x) => t + x.duracao, 0) / 600) / 100,
      toques: soma(l, 'toques'),
      rolagens: soma(l, 'rolagens'),
      teclas: soma(l, 'teclas'),
      parado: c(l, (x) => x.leitura + (x.salvar || 0)),
      certos: de('lote')
        .map((x) => x.resultado?.certos || '?')
        .join(' '),
      duplicadas: l.filter((x) => x.repetida && !x.evitada).length,
      registradas: l.filter((x) => x.codigo && !x.repetida).length,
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
        if (v.mediana !== undefined || v.n === 0) console.log(k.padEnd(26), f(v));
        else for (const [q, w] of Object.entries(v)) console.log((k + '.' + q).padEnd(26), f(w));
    }
