// Mede a versão 2, nas mesmas condições de medir-antes.mjs. Uso: node testes/medir/medir-depois.mjs <parte> [arquivo.json]
// Partes: abrir | receber:<semente> | baixa:<semente> | busca | lote:<inicio>-<fim>
import { writeFileSync } from 'node:fs';
import { iniciar, abrirNavegador, novaPagina, SITE, PDA } from '../navegador.mjs';
import * as D from './depois.mjs';
import { montarLote, fotoEtiqueta, partes } from './cenario.mjs';
import { estat } from './porteiro.mjs';
import { instalarCamera, fotografarCupons } from './camera.mjs';
const [parte, arg = ''] = (process.argv[2] || 'receber:1').split(':'),
  saida = process.argv[3],
  banco = process.env.BANCO || 'depois',
  R = { parte, arg, versao: 'v2' };
const sim = await iniciar({ banco }),
  nav = await abrirNavegador(sim);
sim.cfg.semente = +arg || 7;
sim.cfg.trabalhador = PDA.cpu; // o leitor de imagens também sofre com o processador lento do PDA
async function comCamera() {
  const ctx = await nav.newContext({
    viewport: PDA.viewport,
    isMobile: true,
    hasTouch: true,
    userAgent: PDA.userAgent,
    ignoreHTTPSErrors: true,
    locale: 'pt-BR',
    timezoneId: 'America/Sao_Paulo',
    permissions: ['camera'],
  });
  await instalarCamera(ctx);
  const pag = await novaPagina(nav, { contexto: ctx });
  await D.entrar(pag);
  return pag;
}
const porteiro = (pag, ritmo) => Object.assign(D.porteiro(pag, { ritmo }), { sim });
try {
  if (parte === 'abrir') {
    R.fria = [];
    R.quente = [];
    const l = await novaPagina(nav);
    await D.entrar(l);
    const estado = await l.context().storageState();
    await l.context().close();
    for (let i = 0; i < 10; i++) {
      const p = await novaPagina(nav, { estado });
      for (const k of ['fria', 'quente']) {
        const t = performance.now();
        await p.goto(`https://${SITE}/encomendas/v2/`, { waitUntil: 'commit' });
        await p.waitForFunction(D.pronta, null, { polling: 16, timeout: 40000 });
        R[k].push(performance.now() - t);
      }
      await p.context().close();
    }
    R.resultado = { fria: estat(R.fria), quente: estat(R.quente) };
  } else if (parte === 'receber' || parte === 'lote') {
    const lote = await montarLote(sim),
      etiqueta = 'data:image/jpeg;base64,' + (await fotoEtiqueta(nav)).toString('base64'),
      pag = await comCamera();
    await D.ir(pag, 'receber');
    const p = porteiro(pag, parte === 'lote' ? 1 : 0);
    const [a, b] = parte === 'lote' ? arg.split('-').map(Number) : [((+arg || 1) - 1) * 10, 0],
      caixas = parte === 'lote' ? lote.slice(a, b) : Array.from({ length: 10 }, (_, i) => lote[(a + i) % lote.length]);
    if (parte === 'lote' && a > 0) {
      // o lote é medido em três pedaços: a caixa que se repete já está registrada quando chega a vez dela
      const rep = caixas.find((c) => c.repetida);
      if (rep && !caixas.some((c) => !c.repetida && c.ia.rastreio === rep.ia.rastreio))
        await pag.evaluate(
          async ([m, t, r]) => {
            const s = await import('./servidor.js'),
              e = await import('./estado.js');
            await s.gravar('v2_registrar', {
              p_id: crypto.randomUUID(),
              p_morador_id: m,
              p_transportadora: t,
              p_rastreio: r,
            });
            await e.atualizar();
          },
          [rep.morador.id, rep.ia.transportadora, rep.ia.rastreio],
        );
    }
    R.itens = [];
    const t0 = performance.now();
    for (const c of caixas) {
      p.zerar();
      const t = performance.now(),
        m = await D.receber(p, c, etiqueta);
      R.itens.push({
        tipo: c.tipo,
        repetida: c.repetida,
        total: performance.now() - t,
        ...m,
        ...p.resumo(),
        quem: c.morador.id,
      });
    }
    R.duracao = performance.now() - t0;
    R.erros = pag.erros;
    for (const x of R.itens) {
      if (!x.codigo) continue;
      const [g] = await sim.sql(
        `select morador_id, impresso from encomendas where codigo_retirada='${x.codigo}' and status<>'retirada'`,
      );
      x.certo = g?.morador_id === x.quem;
      delete x.quem;
    }
    const f = R.itens.filter((x) => x.codigo);
    R.resultado = {
      leitura: estat(R.itens.map((x) => x.leitura)),
      salvar: estat(f.map((x) => x.salvar)),
      total: estat(R.itens.map((x) => x.total)),
      toques: estat(R.itens.map((x) => x.toques)),
      rolagens: estat(R.itens.map((x) => x.rolagens)),
      certos: f.filter((x) => x.certo).length + '/' + f.length,
      impressos: f.filter((x) => x.imprimiu).length,
    };
  } else if (parte === 'baixa') {
    const n = +(process.env.N || 10),
      ini = ((+arg || 1) - 1) * n;
    const L = await sim.sql(
      `select row_to_json(e)::text e, row_to_json(m)::text m from encomendas e join moradores m on m.id=e.morador_id where e.status='notificada' order by e.id limit ${n} offset ${ini}`,
    );
    const E = L.map((x) => ({ e: JSON.parse(x.e), m: JSON.parse(x.m) })),
      atual = await novaPagina(nav, { rede: null, aparelho: { ...PDA, cpu: 1 } });
    await atual.goto(`https://${SITE}/encomendas/`);
    await atual.waitForFunction(() => typeof montarCupomImagem === 'function' && typeof qrcode !== 'undefined');
    const fotos = await fotografarCupons(atual, E);
    await atual.context().close();
    const pag = await comCamera();
    await D.ir(pag, 'baixa');
    await pag.waitForTimeout(1500);
    const p = porteiro(pag, +(process.env.RITMO || 0));
    R.itens = [];
    for (let i = 0; i < E.length; i++) {
      p.zerar();
      const t = performance.now(),
        m = await D.baixarPorQr(p, fotos[i]);
      R.itens.push({
        certo: m.codigo === E[i].e.codigo_retirada,
        total: performance.now() - t,
        ...m,
        ...p.resumo(),
      });
    }
    R.erros = pag.erros;
    R.resultado = {
      identificar: estat(R.itens.map((x) => x.identificar)),
      livre: estat(R.itens.map((x) => x.livre)),
      confirmar: estat(R.itens.map((x) => x.confirmar)),
      toques: estat(R.itens.map((x) => x.toques)),
      certos: R.itens.filter((x) => x.certo).length,
      gravadas: +(
        await sim.sql(
          `select count(*) n from encomendas where status='retirada' and id in ('${E.map((x) => x.e.id).join("','")}')`,
        )
      )[0].n,
    };
  } else if (parte === 'busca') {
    const pag = await novaPagina(nav);
    await D.entrar(pag);
    await D.ir(pag, 'encomendas');
    await pag.waitForTimeout(1500);
    const U = await sim.sql(
        `select m.apartamento, m.bloco, count(*) n from encomendas e join moradores m on m.id=e.morador_id where e.status<>'retirada' group by 1,2 order by 1,2 limit 20`,
      ),
      p = porteiro(pag, 0);
    R.itens = [];
    for (const u of U) {
      p.zerar();
      R.itens.push({ ...(await D.buscar(p, u)), ...p.resumo(), esperados: +u.n });
    }
    R.erros = pag.erros;
    R.resultado = {
      busca: estat(R.itens.map((x) => x.busca)),
      cartoes: estat(R.itens.map((x) => x.cartoes)),
      teclas: estat(R.itens.map((x) => x.teclas)),
      certos: R.itens.filter((x) => x.certos === x.esperados).length,
    };
  }
  const ROTAS = { leitura: /ler-etiqueta/, salvar: /v2_registrar/, confirmar: /v2_dar_baixa/ };
  for (const x of R.itens || []) {
    x.partes = Object.fromEntries(Object.entries(x.em || {}).map(([k, [a, b]]) => [k, partes(sim, a, b, ROTAS[k])]));
    delete x.em;
  }
  console.log(process.argv[2], JSON.stringify(R.resultado), R.erros?.length ? 'ERROS ' + R.erros : '');
  if (saida) writeFileSync(saida, JSON.stringify(R));
} catch (e) {
  console.error('FALHOU', process.argv[2], e.message.slice(0, 400));
  process.exitCode = 1;
}
await nav.close();
sim.fechar();
process.exit();
