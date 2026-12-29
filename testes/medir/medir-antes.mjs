// Mede a página atual. Uso: node testes/medir/medir-antes.mjs <parte> [arquivo.json]
// Partes: abrir | receber:<semente> | baixa:<semente> | busca | lote:<inicio>-<fim>
import { writeFileSync } from 'node:fs';
import { iniciar, abrirNavegador, novaPagina, SITE } from '../navegador.mjs';
import * as A from './antes.mjs';
import { montarLote, fotoEtiqueta, partes } from './cenario.mjs';
import { estat } from './porteiro.mjs';
import { instalarCamera, fotografarCupons } from './camera.mjs';
const [parte, arg = ''] = (process.argv[2] || 'receber:1').split(':'),
  saida = process.argv[3],
  banco = process.env.BANCO || 'antes',
  R = { parte, arg, versao: 'atual' };
const sim = await iniciar({ banco }),
  nav = await abrirNavegador(sim);
sim.cfg.semente = +arg || 7;
try {
  if (parte === 'abrir') {
    R.fria = [];
    R.quente = [];
    const pronta = () => {
      const s = document.getElementById('splash'),
        a = document.getElementById('app');
      return (
        typeof MORADORES !== 'undefined' &&
        MORADORES.length > 0 &&
        ENCOMENDAS.length > 0 &&
        a &&
        getComputedStyle(a).display !== 'none' &&
        (!s || getComputedStyle(s).display === 'none' || getComputedStyle(s).opacity === '0') &&
        !!document.querySelector('#inicio-metrics .metric')
      );
    };
    const l = await novaPagina(nav);
    await A.entrar(l);
    const estado = await l.context().storageState();
    await l.context().close();
    for (let i = 0; i < 10; i++) {
      const p = await novaPagina(nav, { estado });
      for (const k of ['fria', 'quente']) {
        const t = performance.now();
        await p.goto(`https://${SITE}/encomendas/`, { waitUntil: 'commit' });
        await p.waitForFunction(pronta, null, { polling: 16, timeout: 40000 });
        R[k].push(performance.now() - t);
      }
      await p.context().close();
    }
    R.resultado = { fria: estat(R.fria), quente: estat(R.quente) };
  } else if (parte === 'receber' || parte === 'lote') {
    const lote = await montarLote(sim),
      foto = await fotoEtiqueta(nav),
      pag = await novaPagina(nav);
    await A.entrar(pag);
    await pag.evaluate(() => trocarAba('receber'));
    const p = A.porteiro(pag, { ritmo: parte === 'lote' ? 1 : 0 });
    const [a, b] = parte === 'lote' ? arg.split('-').map(Number) : [((+arg || 1) - 1) * 10, 0],
      caixas = parte === 'lote' ? lote.slice(a, b) : Array.from({ length: 10 }, (_, i) => lote[(a + i) % lote.length]);
    R.itens = [];
    const t0 = performance.now();
    for (const c of caixas) {
      p.zerar();
      const t = performance.now(),
        m = await A.receber(p, c, foto, sim);
      R.itens.push({ tipo: c.tipo, repetida: c.repetida, total: performance.now() - t, ...m, ...p.resumo() });
    }
    R.duracao = performance.now() - t0;
    R.erros = pag.erros;
    R.resultado = {
      leitura: estat(R.itens.map((x) => x.leitura)),
      salvar: estat(R.itens.map((x) => x.salvar)),
      total: estat(R.itens.map((x) => x.total)),
      toques: estat(R.itens.map((x) => x.toques)),
      rolagens: estat(R.itens.map((x) => x.rolagens)),
    };
  } else if (parte === 'baixa') {
    const ctx = await nav.newContext({
      viewport: { width: 360, height: 592 },
      isMobile: true,
      hasTouch: true,
      ignoreHTTPSErrors: true,
      locale: 'pt-BR',
      timezoneId: 'America/Sao_Paulo',
      permissions: ['camera'],
    });
    await instalarCamera(ctx);
    const pag = await novaPagina(nav, { contexto: ctx });
    await A.entrar(pag);
    await pag.evaluate(() => trocarAba('encomendas'));
    await pag.waitForTimeout(2500);
    const n = +(process.env.N || 10),
      ini = ((+arg || 1) - 1) * n;
    const L = await sim.sql(
      `select row_to_json(e)::text e, row_to_json(m)::text m from encomendas e join moradores m on m.id=e.morador_id where e.status='notificada' order by e.id limit ${n} offset ${ini}`,
    );
    const E = L.map((x) => ({ e: JSON.parse(x.e), m: JSON.parse(x.m) })),
      fotos = await fotografarCupons(pag, E, { perto: true }),
      p = A.porteiro(pag, { ritmo: +(process.env.RITMO || 0) });
    R.itens = [];
    for (let i = 0; i < E.length; i++) {
      p.zerar();
      const t = performance.now(),
        m = await A.baixarPorQr(p, fotos[i]);
      R.itens.push({ certo: m.codigo === E[i].e.codigo_retirada, total: performance.now() - t, ...m, ...p.resumo() });
    }
    R.erros = pag.erros;
    R.resultado = {
      identificar: estat(R.itens.map((x) => x.identificar)),
      confirmar: estat(R.itens.map((x) => x.confirmar)),
      total: estat(R.itens.map((x) => x.total)),
      toques: estat(R.itens.map((x) => x.toques)),
      certos: R.itens.filter((x) => x.certo).length,
    };
  } else if (parte === 'busca') {
    const pag = await novaPagina(nav);
    await A.entrar(pag);
    await pag.evaluate(() => trocarAba('encomendas'));
    await pag.waitForTimeout(2500);
    const U = await sim.sql(
        `select m.apartamento, m.bloco, count(*) n from encomendas e join moradores m on m.id=e.morador_id where e.status<>'retirada' group by 1,2 order by 1,2 limit 20`,
      ),
      p = A.porteiro(pag, { ritmo: 0 });
    R.itens = [];
    for (const u of U) {
      p.zerar();
      R.itens.push({ ...(await A.buscar(p, u)), ...p.resumo(), esperados: +u.n });
    }
    R.resultado = {
      busca: estat(R.itens.map((x) => x.busca)),
      cartoes: estat(R.itens.map((x) => x.cartoes)),
      teclas: estat(R.itens.map((x) => x.teclas)),
    };
  }
  const ROTAS = {
    leitura: /ler-etiqueta/,
    salvar: /POST \/rest\/v1\/encomendas/,
    confirmar: /storage|PATCH \/rest\/v1\/encomendas/,
  };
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
