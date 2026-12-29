// A página atual e a versão 2 usadas ao mesmo tempo, no mesmo banco já migrado: o que uma faz a outra enxerga, e nada se perde.
// Uso: node --test testes/telas/juntas.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { montar, semErros, PDA, PC } from './apoio.mjs';
import { novaPagina, SITE } from '../navegador.mjs';
import { CURTO } from '../servidor/servidor.mjs';
import { instalarCamera } from '../medir/camera.mjs';
import * as A from '../medir/antes.mjs';
const T = await montar('juntas'),
  { sim, nav } = T,
  L = await T.lote();
async function paginaAtual(quem, perfil = PDA) {
  const ctx = await nav.newContext({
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
  const p = await novaPagina(nav, { contexto: ctx, rede: null, aparelho: { ...perfil, cpu: 1 } });
  p.setDefaultTimeout(9000);
  await A.entrar(p, quem + '@teste.local');
  return p;
}
const [velha, nova, velhaGestao, novaGestao] = await Promise.all([
  paginaAtual('portaria'),
  T.aparelho({ tela: 'receber' }),
  paginaAtual('gestao', PC),
  T.aparelho({ quem: 'gestao', perfil: PC }),
]);
const mao = A.porteiro(velha, { ritmo: 0 });
const ver = (codigo) =>
    T.uma(
      `select id, status, morador_id, retirada_por, retirada_em, foto_url, foto_retirada_url comprovante, impresso from encomendas where codigo_retirada='${codigo}' order by recebida_em desc limit 1`,
    ),
  rastro = async (id) =>
    (await sim.sql(`select tipo, origem from operacoes where encomenda_id='${id}' order by n`)).map(
      (x) => `${x.tipo}/${x.origem}`,
    ),
  recarregar = (p, aba = 'encomendas') => p.evaluate((a) => (a === 'encomendas' ? carregarEncomendas() : null), aba),
  cartaoAtual = async (p, codigo, filtro = 'todas') => {
    await p.evaluate((f) => {
      trocarAba('encomendas');
      setFiltro(f);
    }, filtro);
    await recarregar(p);
    await p.fill('#enc-busca', codigo);
    const c = p.locator('#lista-encomendas .lista-item').filter({ hasText: codigo }).first();
    await c.waitFor();
    return c;
  },
  acordar = async (p) => {
    // como voltar para a tela depois de um tempo fora: ela busca o que mudou
    await Promise.all([
      p.waitForResponse((r) => /v2_atualizar/.test(r.url()) && r.request().method() === 'POST'),
      p.evaluate(() => document.dispatchEvent(new Event('visibilitychange'))),
    ]);
    await sim.espera(120);
  },
  itemNovo = async (p, codigo) => {
    await T.ir(p, 'encomendas');
    await acordar(p);
    await p.locator('#tela-encomendas').getByRole('button', { name: 'Pendentes', exact: true }).click();
    await p.fill('#tela-encomendas .busca input', codigo);
    const c = p.locator('#tela-encomendas .item', { hasText: codigo }).first();
    await c.waitFor();
    return c;
  };

test('registrada na atual, aparece na nova e recebe baixa por lá; a atual mostra quem retirou e abre a foto', async () => {
  const c = L[0];
  await velha.evaluate(() => trocarAba('receber'));
  const { codigo, imprimiu } = await A.receber(mao, c, await T.fotoDaEtiqueta(), sim);
  assert.ok(imprimiu);
  const e = await ver(codigo);
  assert.equal(e.morador_id, c.morador.id);
  assert.deepEqual(await rastro(e.id), ['recebimento/pagina_atual']);
  assert.match(await (await itemNovo(nova, codigo)).innerText(), new RegExp(c.morador.nome));
  const [f] = await T.fotosDosCupons([e.id]);
  await T.ir(nova, 'baixa');
  await T.mostrarFoto(nova, f);
  await nova.locator('#tela-baixa .entrega').waitFor();
  await nova.getByRole('button', { name: 'O próprio morador' }).click();
  await T.ate(async () => (await ver(codigo)).comprovante);
  const cartao = await cartaoAtual(velha, codigo, 'retiradas');
  assert.match(await cartao.innerText(), /Retirado por O próprio morador em \d\d/);
  await cartao.getByRole('button', { name: 'Comprovante' }).click();
  await T.ate(() =>
    velha.evaluate(() => [...document.images].some((i) => i.src.includes('sign') || i.src.startsWith('blob:'))),
  );
  await velha.reload();
  await velha.waitForFunction(() => typeof ENCOMENDAS !== 'undefined' && ENCOMENDAS.length > 0 && MORADORES.length > 0);
});
test('registrada na nova, aparece na atual: reimprime, avisa e dá baixa por lá; a nova reconhece tudo', async () => {
  await T.ir(nova, 'receber');
  const c = L[1];
  await T.fotografar(nova, c.ia);
  const codigo = await T.confirmar(nova);
  await T.ate(async () => (await ver(codigo)).foto_url);
  const e = await ver(codigo),
    n = velha.impressoes.length;
  let cartao = await cartaoAtual(velha, codigo, 'pendentes');
  assert.match(await cartao.innerText(), new RegExp(`${c.morador.nome}[\\s\\S]*Cupom impresso`));
  await cartao.getByRole('button', { name: 'Reimprimir cupom' }).click();
  await T.ate(() => velha.impressoes.length > n);
  await sim.sql(`update moradores set telefone='11 98888-7777' where id='${c.morador.id}'; select 1`);
  await velha.evaluate(() => carregarMoradores());
  const [zap] = await Promise.all([
    velha.context().waitForEvent('page'),
    cartao.getByRole('button', { name: 'Avisar no WhatsApp' }).click(),
  ]);
  await zap.close();
  await T.ate(async () => (await ver(codigo)).status === 'notificada');
  assert.doesNotMatch(await (await itemNovo(nova, codigo)).innerText(), /Falta avisar/);
  await nova.evaluate(async () => (await import('./servidor.js')).rpc('v2_avisar', { p_tipo: 'chegada' }));
  assert.equal(
    await T.numero(`select count(*) from avisos_fila where encomenda_id='${e.id}'`),
    0,
    'avisaria duas vezes',
  );
  await sim.sql(`update avisos_fila set situacao='cancelado', terminado_em=now() where situacao='na_fila'; select 1`);
  const [f] = await T.fotosDosCupons([e.id], { perto: true });
  cartao = await cartaoAtual(velha, codigo, 'pendentes');
  await velha.evaluate(() => scrollTo(0, 0));
  assert.equal((await A.baixarPorQr(mao, f)).codigo, codigo);
  assert.equal((await ver(codigo)).status, 'retirada');
  const [inteiro] = await T.fotosDosCupons([e.id]);
  await acordar(nova);
  await T.ir(nova, 'baixa');
  await T.mostrarFoto(nova, inteiro);
  await nova.locator('#tela-baixa', { hasText: /já foi retirada/i }).waitFor();
  assert.deepEqual(await rastro(e.id), ['recebimento/v2', 'baixa/pagina_atual']);
});
test('o cupom desenhado pela versão nova é lido pela câmera da página atual', async () => {
  const [e] = await T.pendentes(1, `and m.telefone is not null`),
    foto = await nova.evaluate(async (e) => {
      const { desenharCupom } = await import('./cupom.js'),
        c = await desenharCupom({ ...e, recebida_em: new Date().toISOString() }),
        z = document.createElement('canvas');
      z.width = 480;
      z.height = 640;
      const x = z.getContext('2d');
      x.fillStyle = '#6d5a45';
      x.fillRect(0, 0, 480, 640);
      x.drawImage(c, 57, 440, 270, 360, 0, 0, 480, 640);
      return z.toDataURL('image/jpeg', 0.85);
    }, e);
  await velha.evaluate(() => {
    trocarAba('encomendas');
    return carregarEncomendas();
  });
  assert.equal((await A.baixarPorQr(mao, foto)).codigo, e.codigo);
});
test('baixa dada numa e desfeita na outra, nos dois sentidos, com o caminho inteiro guardado', async () => {
  const [a, b] = await T.pendentes(2);
  const baixar = (p, e, quem) =>
    p.evaluate(
      async ([id, quem]) =>
        (await import('./servidor.js')).gravar('v2_dar_baixa', {
          p_id: crypto.randomUUID(),
          p_encomenda_id: id,
          p_retirada_por: quem,
        }),
      [e.id, quem],
    );
  assert.equal((await baixar(nova, a, 'Fulano Fictício')).situacao, 'baixada');
  await (await cartaoAtual(velha, a.codigo, 'retiradas')).getByRole('button', { name: /Desfazer baixa/ }).click();
  await T.ate(async () => (await ver(a.codigo)).status === 'recebida');
  assert.match(await (await itemNovo(nova, a.codigo)).innerText(), new RegExp(a.nome));
  assert.deepEqual((await rastro(a.id)).slice(-2), ['baixa/v2', 'baixa_desfeita/pagina_atual']);
  await cartaoAtual(velha, b.codigo, 'pendentes');
  const cupom = T.arquivoDe((await T.fotosDosCupons([b.id]))[0]);
  const [esc] = await Promise.all([
    velha.waitForEvent('filechooser'),
    velha
      .locator('#lista-encomendas .lista-item')
      .first()
      .getByRole('button', { name: /Dar baixa/ })
      .click(),
  ]);
  await esc.setFiles(cupom);
  await T.ate(async () => (await ver(b.codigo)).status === 'retirada');
  await T.ir(nova, 'encomendas');
  await nova.locator('#tela-encomendas').getByRole('button', { name: 'Retiradas', exact: true }).click();
  await nova.fill('#tela-encomendas .busca input', b.codigo);
  const it = nova.locator('#tela-encomendas .item', { hasText: b.codigo }).first();
  await it.waitFor();
  await it.getByRole('button', { name: /Desfazer/ }).click();
  await nova.locator('dialog[open]').getByRole('button', { name: 'Desfazer baixa' }).click();
  await T.ate(async () => (await ver(b.codigo)).status !== 'retirada');
  await cartaoAtual(velha, b.codigo, 'pendentes');
  assert.deepEqual((await rastro(b.id)).slice(-2), ['baixa/pagina_atual', 'baixa_desfeita/v2']);
});
test('a mesma caixa baixada nas duas: a segunda não apaga o rastro da primeira', async () => {
  const [e] = await T.pendentes(1);
  await cartaoAtual(velha, e.codigo, 'pendentes'); // a atual ficou com a lista aberta
  await nova.evaluate(
    async (id) =>
      (await import('./servidor.js')).gravar('v2_dar_baixa', {
        p_id: crypto.randomUUID(),
        p_encomenda_id: id,
        p_retirada_por: 'Primeira Pessoa',
      }),
    e.id,
  );
  const [esc] = await Promise.all([
    velha.waitForEvent('filechooser'),
    velha
      .locator('#lista-encomendas .lista-item')
      .first()
      .getByRole('button', { name: /Dar baixa/ })
      .click(),
  ]);
  await esc.setFiles(T.arquivoDe((await T.fotosDosCupons([e.id]))[0]));
  await T.ate(async () => (await ver(e.codigo)).retirada_por !== 'Primeira Pessoa');
  const r = await nova.evaluate(
    async (id) => JSON.stringify(await (await import('./servidor.js')).rpc('v2_rastro', { p_encomenda_id: id })),
    e.id,
  );
  assert.match(r, /Primeira Pessoa/);
  assert.deepEqual((await rastro(e.id)).slice(-2), ['baixa/v2', 'baixa_trocada/pagina_atual']);
});
test('Gestão na página atual: edita morador, exclui encomenda da nova e a versão nova acompanha', async () => {
  await T.ir(nova, 'receber');
  const c = L[2];
  await T.fotografar(nova, c.ia);
  const codigo = await T.confirmar(nova),
    e = await ver(codigo);
  await velhaGestao.evaluate(() => {
    trocarAba('moradores');
    document.getElementById('m-busca').value = '';
  });
  await velhaGestao.fill('#m-busca', c.morador.nome);
  await velhaGestao.getByRole('button', { name: 'Editar morador' }).first().click();
  await velhaGestao.locator(`[id^="em-nome-"]`).fill('Nome Trocado Na Atual');
  await velhaGestao.getByRole('button', { name: 'Salvar alterações' }).click();
  await T.ate(
    async () => (await T.valor(`select nome from moradores where id='${c.morador.id}'`)) === 'Nome Trocado Na Atual',
  );
  assert.match(await (await itemNovo(nova, codigo)).innerText(), /Nome Trocado Na Atual/);
  await (await cartaoAtual(velhaGestao, codigo, 'pendentes'))
    .getByRole('button', { name: /Excluir esta encomenda/ })
    .click();
  await T.ate(async () => !(await T.numero(`select count(*) from encomendas where id='${e.id}'`)));
  await acordar(nova);
  await T.ate(async () => !(await nova.locator('#tela-encomendas .item', { hasText: codigo }).count()));
  assert.deepEqual(await rastro(e.id), ['recebimento/v2', 'exclusao/pagina_atual']);
  await acordar(novaGestao);
  await T.ir(novaGestao, 'encomendas');
  await novaGestao.fill('#tela-encomendas .busca input', codigo);
  await sim.espera(500);
  assert.equal(await novaGestao.locator('#tela-encomendas .item', { hasText: codigo }).count(), 0);
});
test('publicada sozinha em outro endereço, na raiz: entra, recebe, dá baixa e ainda leva para a versão antiga', async () => {
  const x = await T.aparelho({ endereco: `https://${CURTO}/`, tela: 'receber' });
  assert.equal(await x.evaluate(() => location.origin + location.pathname), `https://${CURTO}/`);
  await T.fotografar(x, L[6].ia);
  const codigo = await T.confirmar(x),
    e = await ver(codigo);
  assert.equal(e.morador_id, L[6].morador.id);
  await T.ate(() => x.impressoes.length === 1);
  await T.ate(async () => (await ver(codigo)).foto_url);
  assert.match(await (await itemNovo(nova, codigo)).innerText(), new RegExp(L[6].morador.nome));
  const [f] = await T.fotosDosCupons([e.id]);
  await T.ir(x, 'baixa');
  await T.mostrarFoto(x, f);
  await x.locator('#tela-baixa .entrega').waitFor();
  await x.getByRole('button', { name: 'O próprio morador' }).click();
  await T.ate(async () => (await ver(codigo)).comprovante);
  for (const t of ['encomendas', 'avisos', 'moradores', 'relatorios', 'mais']) {
    await T.ir(x, t);
    await x.waitForFunction((n) => document.body.dataset.tela === n, t);
  }
  assert.equal(
    await x.getByRole('link', { name: /Versão antiga/ }).evaluate((l) => l.href),
    `https://${SITE}/encomendas/`,
  );
  semErros(assert, x);
  await x.context().close();
});
test('os números do Início são iguais nas duas', async () => {
  await velha.evaluate(async () => {
    await carregarEncomendas();
    trocarAba('inicio');
  });
  await sim.espera(700);
  const a = await velha.evaluate(() => document.getElementById('inicio-metrics').innerText);
  await T.ir(nova, 'inicio');
  await nova.evaluate(async () => (await import('./estado.js')).atualizar({ tudo: true }));
  const b = await nova.locator('#tela-inicio').innerText(),
    de = (t, r) => +(t.match(r) || [])[1];
  const pares = [
    [/(\d+)\s*\n+\s*(?:Pendentes|Na portaria)/i, /(\d+)\s*\n+\s*(?:Pendentes|Na portaria)/i],
    [/(\d+)\s*\n+\s*Recebidas hoje/i, /(\d+)\s*\n+\s*Recebidas hoje/i],
    [/(\d+)\s*\n+\s*Retiradas hoje/i, /(\d+)\s*\n+\s*Retiradas hoje/i],
  ];
  for (const [x, y] of pares)
    assert.ok(de(a, x) >= 0 && de(a, x) === de(b, y), `${x}: ${de(a, x)} e ${de(b, y)}\n${a}\n---\n${b}`);
  const cores = (p, sel) =>
      p.locator(sel).evaluateAll((l) => l.map((x) => [+x.textContent.replace(/\D/g, ''), getComputedStyle(x).color])),
    daAtual = await cores(velha, '#inicio-metrics .n'),
    daNova = await cores(nova, '#tela-inicio .numero b'),
    VERMELHO = 'rgb(226, 75, 74)';
  assert.equal(new Set(daAtual.map((x) => x[1])).size, 4, 'a página atual usa quatro cores nos números');
  daAtual.forEach(([, cor], i) => {
    const [n, minha] = daNova[i];
    if (n || cor !== VERMELHO) assert.equal(minha, cor, `cor do número ${i + 1}`);
    else assert.notEqual(minha, VERMELHO, 'zero não é alerta'); // única diferença de propósito
  });
});
test('nenhum erro nas quatro telas', () => {
  semErros(assert, nova, novaGestao);
  assert.deepEqual([...velha.erros, ...velhaGestao.erros], []);
});
test.after(T.fechar);
