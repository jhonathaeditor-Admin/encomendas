// Lote fixo de 20 caixas (21 leituras), igual para as duas versões. Tudo fictício.
import { sorteador, rastreio, semAcento } from '../banco/dados.mjs';
export async function montarLote(sim, semente = 11) {
  const r = sorteador(semente),
    M = await sim.sql(`select id,nome,apartamento,bloco from moradores where ativo order by apartamento,bloco,nome`);
  const un = (m) => m.apartamento + '/' + m.bloco,
    porUn = Map.groupBy(M, un),
    nomes = Map.groupBy(M, (m) => semAcento(m.nome));
  const unicos = M.filter((m) => nomes.get(semAcento(m.nome)).length === 1 && !/souto exemplar/i.test(m.nome)),
    usados = new Set();
  const pega = (f = () => true) => {
    let m;
    do m = r.um(unicos);
    while (usados.has(un(m)) || !f(m));
    usados.add(un(m));
    return m;
  };
  const T = ['Shopee', 'Mercado Livre', 'J&T Express', 'Amazon', 'Shein', 'Correios'],
    caixa = (tipo, m, ia = {}) => ({
      tipo,
      morador: m,
      ia: {
        nome: semAcento(m.nome).toUpperCase(),
        apartamento: m.apartamento,
        bloco: m.bloco,
        transportadora: r.um(T),
        rastreio: rastreio(r),
        ...ia,
      },
    });
  const L = [];
  for (let i = 0; i < 11; i++) L.push(caixa('completa', pega()));
  L.push(caixa('mesmo morador, outra caixa', L[4].morador));
  const par = pega((m) => porUn.get(un(m)).length > 1);
  L.push(caixa('completa', par));
  L.push(
    caixa(
      'mesma unidade, outro morador',
      porUn.get(un(par)).find((x) => x.id !== par.id),
    ),
  );
  for (let i = 0; i < 2; i++) {
    const m = pega(),
      p = semAcento(m.nome).toUpperCase().split(' ');
    L.push(caixa('nome abreviado', m, { nome: `${p[0][0]}. ${p.at(-1)}` }));
  }
  const sb = pega();
  L.push(caixa('sem bloco na etiqueta', sb, { bloco: '' }));
  L.push(
    caixa(
      'nomes parecidos',
      M.find((m) => m.nome === 'Marina Souto Exemplar'),
    ),
  );
  L.push(caixa('ilegível', pega(), { nome: '', apartamento: '', bloco: '', transportadora: '', rastreio: '' }));
  L.push(
    caixa('nome não cadastrado', porUn.get(un(pega((m) => porUn.get(un(m)).length > 1)))[0], {
      nome: 'VISITANTE FICTICIO SOBRINHO',
    }),
  );
  // ordem de chegada embaralhada, com a caixa 3 lida de novo por engano mais adiante
  const ordem = [0, 1, 2, 14, 3, 4, 11, 16, 5, 17, 6, 12, 13, 18, 7, 15, 8, 19, 9, 10],
    lote = ordem.map((i) => L[i]);
  lote.splice(12, 0, { ...L[2], tipo: 'leitura repetida', repetida: true });
  return lote;
}
/** Em que foi gasto o tempo entre `a` e `b` (performance.now() deste processo): envio, servidor e o resto (página + idas e voltas da internet). */
export function partes(sim, a, b, rota) {
  const v = sim.registro.filter(
      (r) => r.inicio >= a && r.inicio <= b && r.metodo !== 'OPTIONS' && rota.test(r.metodo + ' ' + r.rota),
    ),
    soma = (f) => v.reduce((t, r) => t + f(r), 0),
    envio = soma((r) => r.recebido - r.inicio),
    servidor = soma((r) => r.fim - r.recebido);
  return {
    total: b - a,
    envio,
    servidor,
    banco: soma((r) => r.msBanco || 0),
    pagina: b - a - envio - servidor,
    chamadas: v.length,
    kb: soma((r) => r.entrada) / 1024,
  };
}
// Foto de etiqueta com o tamanho da câmera de um celular (8 megapixels), gerada na hora.
export async function fotoEtiqueta(nav, w = 2448, h = 3264) {
  const p = await nav.newPage();
  const b = await p.evaluate(
    async ([w, h]) => {
      const c = new OffscreenCanvas(w, h),
        x = c.getContext('2d');
      x.fillStyle = '#c9b79a';
      x.fillRect(0, 0, w, h);
      for (let i = 0; i < 26000; i++) {
        x.fillStyle = `rgba(${90 + ((i * 7) % 120)},${70 + ((i * 13) % 110)},${50 + ((i * 5) % 90)},.35)`;
        x.fillRect((i * 7919) % w, (i * 104729) % h, 9 + (i % 40), 5 + (i % 23));
      }
      x.fillStyle = '#fff';
      x.fillRect(w * 0.1, h * 0.25, w * 0.8, h * 0.4);
      x.fillStyle = '#111';
      x.font = `${w / 16}px sans-serif`;
      ['DESTINATARIO', 'PESSOA FICTICIA', 'APTO 000 BLOCO 00'].forEach((t, i) =>
        x.fillText(t, w * 0.14, h * (0.33 + i * 0.08)),
      );
      const bl = await c.convertToBlob({ type: 'image/jpeg', quality: 0.92 });
      return Array.from(new Uint8Array(await bl.arrayBuffer()));
    },
    [w, h],
  );
  await p.close();
  return Buffer.from(b);
}
