// Como o porteiro usa a VERSÃO 2, com o mesmo roteiro e o mesmo modelo de tempo humano de antes.mjs.
import { SITE } from '../navegador.mjs';
import { Porteiro, HUMANO } from './porteiro.mjs';
export const pronta = () =>
  document.querySelector('#situacao')?.textContent === 'Conectado' &&
  document.querySelector('#entrada').hidden &&
  [...document.querySelectorAll('.numero b')].every((b) => /\d/.test(b.textContent));
export async function entrar(pag, email = 'portaria@teste.local') {
  await pag.goto(`https://${SITE}/encomendas/v2/`);
  await pag.fill('#email', email);
  await pag.fill('#senha', 'teste123');
  await pag.press('#senha', 'Enter');
  await pag.waitForFunction(pronta, null, { timeout: 30000 });
  await pag.waitForTimeout(600);
}
export const ir = async (pag, tela) => {
  await pag.evaluate((t) => {
    location.hash = t;
  }, tela);
  await pag.locator('#tela-' + tela).waitFor();
};
export const porteiro = (pag, o = {}) => new Porteiro(pag, { topoFixo: 0, rodapeFixo: 90, ...o });
const camera = () => {
  const v = document.querySelector('.tela:not([hidden]) .visor video');
  return v && v.readyState >= 2 && v.videoWidth > 0;
};
/** Uma caixa: a etiqueta entra na frente da câmera, um toque fotografa, confere, um toque grava e imprime. */
export async function receber(p, caixa, etiqueta) {
  const pag = p.pag,
    m = {},
    t = (s) => pag.locator('#tela-receber ' + s),
    sim = p.sim;
  sim.cfg.ia.push({ dados: caixa.ia });
  await pag.waitForFunction(camera);
  await p.pausa(HUMANO.enquadrar);
  await pag.evaluate((u) => __mostrar(u), etiqueta);
  const antes = await pag.evaluate(() => document.querySelector('#tela-receber .faixa b')?.textContent || ''),
    n = pag.impressoes.length,
    disparo = t('.disparo');
  await p.alcancar(disparo);
  await p.pausa(HUMANO.tocar);
  p.toques++;
  let t0 = performance.now();
  await disparo.tap();
  await p.aguardar(() => {
    const s = document.querySelector('#tela-receber .leitura .selo');
    return s && !/Lendo/.test(s.textContent);
  }, 60000);
  m.leitura = performance.now() - t0;
  m.em = { leitura: [t0, t0 + m.leitura] };
  await p.conferir();
  const mesma = pag.getByRole('button', { name: 'É a mesma caixa' });
  if (await mesma.isVisible()) {
    // só é perguntado quando o rastreio já está registrado
    m.perguntou = true;
    if (caixa.repetida) {
      await p.tocar(mesma, { rolar: false });
      m.evitada = true;
      await p.aguardar(() => !!document.querySelector('#tela-receber .disparo')?.offsetParent);
      return m;
    }
  }
  const c = caixa.morador,
    escolhido = await pag.evaluate(() => document.querySelector('#tela-receber .escolhido')?.innerText || '');
  m.sozinho = escolhido.includes(c.nome) && escolhido.includes(c.apartamento);
  if (!m.sozinho) {
    const certo = (l) =>
        l
          .filter({ hasText: c.nome })
          .filter({ hasText: `Bl ${c.bloco}` })
          .first(),
      sugestao = certo(t('.sugestoes .resultado'));
    if (await sugestao.count()) await p.tocar(sugestao);
    else {
      await p.tocar(t('.busca input'));
      await p.digitar(t('.busca input'), c.apartamento);
      const it = certo(t('.resultado'));
      await it.waitFor();
      await p.conferir();
      await p.tocar(it);
      m.digitou = true;
    }
  }
  const outra = pag.getByRole('button', { name: 'É outra caixa' }),
    bt = (await outra.isVisible()) ? outra : t('.barra .acao.grande');
  await p.pausa(HUMANO.tocar);
  p.toques++;
  t0 = performance.now();
  await bt.tap();
  await p.aguardar(
    {
      f: (a) => {
        const f = document.querySelector('#tela-receber .faixa');
        return (
          f &&
          !f.hidden &&
          f.querySelector('b').textContent !== a &&
          !!document.querySelector('#tela-receber .disparo')?.offsetParent
        );
      },
      a: antes,
    },
    30000,
  );
  m.salvar = performance.now() - t0;
  m.em.salvar = [t0, t0 + m.salvar];
  m.codigo = (await pag.locator('#tela-receber .faixa b').textContent()).trim().slice(-4);
  for (let i = 0; i < 60 && pag.impressoes.length === n; i++) await pag.waitForTimeout(16);
  m.cupom = performance.now() - t0;
  m.imprimiu = pag.impressoes.length > n;
  return m;
}
/** Uma baixa: o cupom entra na frente da câmera (já aberta), confere e um toque. */
export async function baixarPorQr(p, cupom) {
  const pag = p.pag,
    m = {};
  await pag.waitForFunction(camera);
  await pag.evaluate((u) => __mostrar(u), cupom);
  m.identificar = await p.aguardar(() => !!document.querySelector('#tela-baixa .cartao.entrega'), 30000);
  await p.conferir();
  m.codigo = (await pag.locator('#tela-baixa .cartao.entrega strong').first().textContent()).trim();
  const b = pag.getByRole('button', { name: 'O próprio morador' });
  await p.alcancar(b);
  await p.pausa(HUMANO.tocar);
  p.toques++;
  const t0 = performance.now();
  await b.tap();
  await p.aguardar(() => !document.querySelector('#tela-baixa .cartao.entrega'), 30000);
  m.livre = performance.now() - t0; // já dá para mostrar o próximo cupom
  await pag.waitForFunction(
    (c) => {
      const r = document.querySelector('#tela-baixa .recente');
      return r && r.textContent.includes(c) && r.querySelector('.selo.verde');
    },
    m.codigo,
    { polling: 16, timeout: 40000 },
  );
  m.confirmar = performance.now() - t0; // gravada no servidor
  m.em = { confirmar: [t0, t0 + m.confirmar] };
  return m;
}
export async function buscar(p, unidade) {
  const pag = p.pag,
    campo = pag.locator('#tela-encomendas .busca input'),
    itens = pag.locator('#tela-encomendas .item');
  await campo.fill('');
  await p.tocar(campo);
  const t0 = performance.now();
  await p.digitar(campo, unidade.apartamento);
  const t = performance.now();
  await pag.waitForFunction(
    (a) => {
      const i = [...document.querySelectorAll('#tela-encomendas .item')];
      return i.length && i.every((x) => x.innerText.includes(a));
    },
    unidade.apartamento,
    { polling: 16 },
  );
  await pag.evaluate(() => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0))));
  const fim = performance.now();
  return {
    busca: fim - t0,
    final: fim - t,
    cartoes: await itens.count(),
    certos: await itens.filter({ hasText: new RegExp(`${unidade.apartamento}\\s*Bl ${unidade.bloco}`) }).count(),
  };
}
