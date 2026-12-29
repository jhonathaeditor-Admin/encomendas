// Como o porteiro usa a página ATUAL. Só dirige a tela; nenhuma linha da página é alterada.
import { SITE } from '../navegador.mjs';
import { Porteiro, HUMANO } from './porteiro.mjs';
const livre = () => {
  const c = document.getElementById('carregando');
  return !c || getComputedStyle(c).display === 'none';
};
export async function entrar(pag, email = 'portaria@teste.local') {
  pag.on('dialog', (d) => (d.type() === 'prompt' ? d.accept('') : d.accept()));
  await pag.goto(`https://${SITE}/encomendas/`);
  await pag.waitForSelector('#login-email', { state: 'visible' });
  await pag.fill('#login-email', email);
  await pag.fill('#login-senha', 'teste123');
  await pag.press('#login-senha', 'Enter');
  await pag.waitForFunction(
    () => typeof ENCOMENDAS !== 'undefined' && ENCOMENDAS.length > 0 && MORADORES.length > 0,
    null,
    { timeout: 30000 },
  );
  await pag.waitForTimeout(600);
}
export const porteiro = (pag, o = {}) => new Porteiro(pag, { topoFixo: 137, ...o });
export async function receber(p, caixa, foto, sim) {
  const pag = p.pag,
    m = {};
  sim.cfg.ia.push({ dados: caixa.ia });
  const [esc] = await Promise.all([
    pag.waitForEvent('filechooser'),
    p.tocar(pag.locator('#aba-receber button', { hasText: 'Tirar foto da etiqueta' })),
  ]);
  await p.pausa(HUMANO.enquadrar);
  p.toques += 2;
  await p.pausa(HUMANO.tocar * 2); // câmera do aparelho: disparar e aceitar a foto
  let t = performance.now();
  await esc.setFiles({ name: 'foto.jpg', mimeType: 'image/jpeg', buffer: foto });
  await p.aguardar(() => {
    const c = document.getElementById('carregando');
    return getComputedStyle(c).display === 'none' && document.getElementById('ocr-status').innerHTML !== '';
  }, 60000);
  m.leitura = performance.now() - t;
  m.em = { leitura: [t, t + m.leitura] };
  await p.conferir();
  const c = caixa.morador,
    alvo = `Apto ${c.apartamento} Bl ${c.bloco} — ${c.nome}`,
    cand = pag.locator('#ocr-status .cand').filter({ hasText: alvo });
  if (await cand.count()) await p.tocar(cand.first());
  else {
    await p.tocar('#r-morador-busca');
    await pag.fill('#r-morador-busca', '');
    await p.digitar('#r-morador-busca', c.apartamento);
    const it = pag
      .locator('#r-morador-lista .picker-item')
      .filter({ hasText: c.nome })
      .filter({ hasText: `Bl ${c.bloco}` })
      .first();
    await it.scrollIntoViewIfNeeded();
    await p.conferir();
    await p.tocar(it, { rolar: false });
    m.digitou = true;
  }
  const bt = pag.locator('#aba-receber button', { hasText: 'Registrar encomenda' });
  await p.alcancar(bt);
  await p.pausa(HUMANO.tocar);
  p.toques++;
  t = performance.now();
  await bt.tap();
  await p.aguardar(
    () =>
      document.querySelector('#r-recibo .cod') &&
      getComputedStyle(document.getElementById('carregando')).display === 'none',
    30000,
  );
  m.salvar = performance.now() - t;
  m.em.salvar = [t, t + m.salvar];
  m.codigo = (await pag.textContent('#r-recibo .cod')).trim();
  const n = pag.impressoes.length;
  await p.tocar(pag.locator('#r-recibo button', { hasText: 'Imprimir cupom' }));
  for (let i = 0; i < 60 && pag.impressoes.length === n; i++) await pag.waitForTimeout(16);
  m.imprimiu = pag.impressoes.length > n;
  return m;
}
export { livre };
export async function baixarPorQr(p, cupom) {
  const pag = p.pag,
    m = {};
  await pag.evaluate((u) => __mostrar(u), cupom);
  const b = pag.locator('#aba-encomendas button', { hasText: 'Escanear QR' });
  await p.alcancar(b);
  await p.pausa(HUMANO.tocar);
  p.toques++;
  let t = performance.now();
  await b.tap();
  await p.aguardar(() => document.querySelector('#baixa-status .selo-verde'), 30000);
  m.identificar = performance.now() - t;
  await p.conferir();
  const c = pag.locator('#baixa-status button', { hasText: 'Confirmar retirada' });
  await p.alcancar(c);
  await p.pausa(HUMANO.tocar);
  p.toques++;
  m.codigo = (await pag.textContent('#baixa-status .selo-verde')).replace('CÓDIGO ', '').trim();
  t = performance.now();
  await c.tap();
  await p.aguardar(
    () =>
      document.getElementById('baixa-status').innerHTML === '' &&
      /Baixa registrada/.test(document.getElementById('toast').textContent),
    40000,
  );
  m.confirmar = performance.now() - t;
  m.em = { confirmar: [t, t + m.confirmar] };
  return m;
}
export async function buscar(p, unidade) {
  const pag = p.pag;
  await pag.fill('#enc-busca', '');
  await p.tocar('#enc-busca');
  const t0 = performance.now();
  await p.digitar('#enc-busca', unidade.apartamento);
  const t = performance.now();
  await pag.evaluate(() => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0))));
  const cartoes = await pag.locator('#lista-encomendas .lista-item').count();
  const certos = await pag
    .locator('#lista-encomendas .lista-item')
    .filter({ has: pag.locator('.apto', { hasText: new RegExp(`^${unidade.apartamento} Bl ${unidade.bloco}$`) }) })
    .count();
  return { busca: performance.now() - t0, final: performance.now() - t, cartoes, certos };
}
