// Abre a Central numa janela do computador, com dados fictícios e câmera simulada. Nada sai para a internet.
// Uso: node testes/abrir.mjs <banco> [pc] [atual]     pc = tela de computador; atual = a página atual em vez da versão 2
// Contas: portaria@teste.local e gestao@teste.local, senha teste123.
import { iniciar, abrirNavegador, novaPagina, SITE, PDA, PC } from './navegador.mjs';
import { instalarCamera, fotografarCupons } from './medir/camera.mjs';
import { montarLote, fotoEtiqueta } from './medir/cenario.mjs';
const [banco = 'central', ...opcoes] = process.argv.slice(2),
  sim = await iniciar({ banco }),
  nav = await abrirNavegador(sim, { visivel: !process.env.SEM_JANELA }),
  perfil = { ...(opcoes.includes('pc') ? PC : PDA), cpu: 1 },
  ctx = await nav.newContext({
    viewport: perfil.viewport,
    isMobile: perfil.isMobile,
    hasTouch: perfil.hasTouch,
    userAgent: perfil.userAgent,
    ignoreHTTPSErrors: true,
    locale: 'pt-BR',
    timezoneId: 'America/Sao_Paulo',
    permissions: ['camera'],
  });
await instalarCamera(ctx);
const etiqueta = 'data:image/jpeg;base64,' + (await fotoEtiqueta(nav, 1080, 1440)).toString('base64'),
  lote = await montarLote(sim, Date.now() % 1e6), // caixas diferentes a cada vez que abre
  oficina = await novaPagina(nav, { rede: null, aparelho: { ...PDA, cpu: 1 } }); // desenha os cupons que a câmera vai mostrar
await oficina.goto(`https://${SITE}/encomendas/`);
await oficina.waitForFunction(() => typeof montarCupomImagem === 'function' && typeof qrcode !== 'undefined');
const p = await novaPagina(nav, { contexto: ctx, rede: null, aparelho: perfil });
await p.goto(`https://${SITE}/encomendas/${opcoes.includes('atual') ? '' : 'v2/'}`);
console.log('Aberta. Em "Receber encomenda" a câmera mostra uma etiqueta e cada leitura devolve um morador diferente.');
console.log('Em "Dar baixa" ela mostra o cupom assinado da última encomenda pendente. Feche a janela para terminar.');
let mostrando = '';
const acompanhar = async () => {
  if (sim.cfg.ia.length < 2) sim.cfg.ia.push(...lote.map((x) => ({ dados: x.ia })));
  const tela = await p.evaluate(() => document.body.dataset.tela || document.querySelector('.view.active')?.id || '');
  if (/baixa/.test(tela)) {
    const [x] = await sim.sql(
      `select e.id, row_to_json(e)::text e, row_to_json(m)::text m from encomendas e join moradores m on m.id=e.morador_id where e.status<>'retirada' order by e.recebida_em desc limit 1`,
    );
    if (x && mostrando !== x.id) {
      const [foto] = await fotografarCupons(oficina, [{ e: JSON.parse(x.e), m: JSON.parse(x.m) }]);
      await p.evaluate((u) => window.__mostrar(u), foto);
      mostrando = x.id;
    }
  } else if (mostrando !== 'etiqueta') {
    await p.evaluate((u) => window.__mostrar(u), etiqueta);
    mostrando = 'etiqueta';
  }
};
p.on('load', () => (mostrando = ''));
const ritmo = setInterval(() => acompanhar().catch(() => {}), 700);
p.on('close', async () => {
  clearInterval(ritmo);
  await nav.close().catch(() => {});
  sim.fechar();
  process.exit();
});
if (process.env.SEM_JANELA) await (await import(process.env.SEM_JANELA)).default(p); // roteiro sem janela, para conferir este arquivo
