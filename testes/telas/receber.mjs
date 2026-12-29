// Receber encomenda, pela tela, com tudo funcionando. Uso: node --test testes/telas/receber.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { montar, semErros, PC } from './apoio.mjs';
const T = await montar('receber'),
  { sim } = T,
  L = await T.lote(),
  caixa = (tipo, n = 0) => L.filter((c) => c.tipo === tipo)[n],
  p = await T.aparelho({ tela: 'receber' });
const total = () => T.numero('select count(*) from encomendas'),
  gravada = (cod) =>
    T.uma(
      `select e.id, e.morador_id, e.transportadora, e.codigo_rastreio, e.peso, e.observacoes, e.status, e.impresso, e.foto_url from encomendas e where e.codigo_retirada='${cod}' and e.status<>'retirada'`,
    ),
  outra = async () => {
    await p.getByRole('button', { name: 'Outra foto' }).click();
    await p.locator('#tela-receber .disparo').waitFor();
  };
test.beforeEach(() => T.limpo(p));

test('uma caixa: fotografar, conferir, confirmar; cupom sai uma vez e a câmera volta para a próxima', async () => {
  const c = caixa('completa'),
    n = await total(),
    imp = p.impressoes.length;
  await T.fotografar(p, c.ia);
  assert.match(
    await p.locator('#tela-receber .escolhido').innerText(),
    new RegExp(`${c.morador.apartamento}\\s+Bl ${c.morador.bloco}[\\s\\S]+${c.morador.nome}`),
  );
  const cod = await T.confirmar(p);
  await p.locator('#tela-receber .disparo').waitFor();
  const g = await gravada(cod);
  assert.equal(g.morador_id, c.morador.id);
  assert.equal(g.codigo_rastreio, c.ia.rastreio);
  assert.equal(g.status, 'recebida');
  assert.equal(await total(), n + 1);
  await T.ate(async () => (await gravada(cod)).impresso === 't' || (await gravada(cod)).impresso === true);
  const f = await T.ate(async () => (await gravada(cod)).foto_url);
  assert.ok(f.startsWith('recebimento/'));
  assert.ok(sim.arquivos.get(f).length > 5000);
  await T.ate(() => p.impressoes.length > imp);
  await sim.espera(600);
  assert.equal(p.impressoes.length, imp + 1, 'o cupom deveria sair uma vez só');
});
test('três em sequência, sem baixar a lista inteira entre elas', async () => {
  const n = await total(),
    i = sim.registro.length;
  for (let k = 1; k <= 3; k++) {
    const c = caixa('completa', k);
    await T.fotografar(p, c.ia);
    assert.equal((await gravada(await T.confirmar(p))).morador_id, c.morador.id);
  }
  assert.equal(await total(), n + 3);
  await sim.espera(3000);
  const v = sim.registro.slice(i).filter((r) => r.metodo === 'POST' && /v2_(abrir|atualizar)/.test(r.rota));
  assert.ok(v.length > 0);
  assert.ok(
    v.every((r) => r.bruto < 25_000),
    'baixou a lista inteira: ' + v.map((r) => r.bruto),
  ); // só o que mudou
});
test('leitura repetida da mesma caixa: pergunta; "é a mesma" não grava de novo', async () => {
  const c = caixa('completa', 1),
    n = await total();
  await T.fotografar(p, c.ia);
  assert.equal(await p.locator('#tela-receber .barra .acao.grande').isVisible(), false);
  await p.getByRole('button', { name: 'É a mesma caixa' }).click();
  await p.locator('#tela-receber .disparo').waitFor();
  assert.equal(await total(), n);
});
test('duas caixas de verdade com o mesmo rastreio: "é outra caixa" grava as duas', async () => {
  const c = caixa('completa', 1),
    n = await total();
  await T.fotografar(p, c.ia);
  await T.confirmar(p, p.getByRole('button', { name: 'É outra caixa' }));
  assert.equal(await total(), n + 1);
  assert.equal(
    await T.numero(`select count(distinct codigo_retirada) from encomendas where codigo_rastreio='${c.ia.rastreio}'`),
    2,
  );
});
test('outra caixa para o mesmo morador entra direto, avisando que já há encomenda esperando', async () => {
  const c = caixa('mesmo morador, outra caixa');
  await T.fotografar(p, { ...c.ia, rastreio: '' });
  await T.confirmar(p);
  await T.fotografar(p, c.ia);
  assert.match(await p.locator('#tela-receber .info').innerText(), /já tem \d+ encomendas? esperando/);
  assert.equal((await gravada(await T.confirmar(p))).morador_id, c.morador.id);
});
test('nome abreviado e etiqueta sem bloco: só preseleciona se sobrar uma pessoa', async () => {
  for (const c of [caixa('nome abreviado'), caixa('sem bloco na etiqueta')]) {
    await T.fotografar(p, c.ia);
    const certo = p.locator('#tela-receber .escolhido');
    if (!(await certo.count()))
      await p.locator('#tela-receber .sugestoes .resultado', { hasText: c.morador.nome }).click();
    assert.match(await certo.innerText(), new RegExp(c.morador.nome));
    assert.equal((await gravada(await T.confirmar(p))).morador_id, c.morador.id);
  }
});
test('nomes parecidos em apartamentos diferentes: vale o apartamento da etiqueta', async () => {
  const c = caixa('nomes parecidos');
  await T.fotografar(p, c.ia);
  assert.equal((await gravada(await T.confirmar(p))).morador_id, c.morador.id);
});
test('nome que não é do apartamento: não escolhe ninguém sozinho', async () => {
  const c = caixa('nome não cadastrado');
  await T.fotografar(p, c.ia);
  assert.equal(await p.locator('#tela-receber .escolhido').count(), 0);
  assert.ok(await p.locator('#tela-receber .barra .acao.grande').isDisabled());
  assert.match(await p.locator('#tela-receber .sugestoes .rotulo').innerText(), /não está no cadastro do apartamento/);
  await outra();
});
test('etiqueta ilegível: busca pelo apartamento e grava', async () => {
  const c = caixa('ilegível'),
    m = c.morador;
  await T.fotografar(p, c.ia);
  assert.match(await p.locator('#tela-receber .leitura').innerText(), /ilegível/);
  await p.fill('#tela-receber .busca input', m.apartamento);
  await p.locator('#tela-receber .busca .resultado', { hasText: m.nome }).filter({ hasText: m.bloco }).first().click();
  assert.equal((await gravada(await T.confirmar(p))).morador_id, m.id);
});
test('leitura fora do ar: avisa sem termo técnico, deixa buscar à mão e tentar ler de novo', async () => {
  const c = caixa('completa', 4);
  await T.fotografar(p, { erro: 'IA indisponível (HTTP 503) quota' });
  const t = await p.locator('#tela-receber .leitura').innerText();
  assert.match(t, /Não consegui ler a etiqueta/);
  assert.doesNotMatch(t, /IA|HTTP|quota/);
  sim.cfg.ia.push({ dados: c.ia });
  await p.getByRole('button', { name: 'Tentar ler de novo' }).click();
  await p.locator('#tela-receber .escolhido').waitFor();
  assert.equal((await gravada(await T.confirmar(p))).morador_id, c.morador.id);
});
test('morador escolhido antes da leitura terminar não é trocado por ela; a diferença é avisada', async () => {
  const c = caixa('completa', 5),
    outro = caixa('completa', 6).morador;
  await T.fotografar(p, { dados: c.ia, ms: 1500 }, { esperar: false });
  await p.locator('#tela-receber .leitura').waitFor();
  await p.fill('#tela-receber .busca input', outro.nome);
  await p.locator('#tela-receber .busca .resultado', { hasText: outro.nome }).first().click();
  await p.locator('#tela-receber .leitura .selo.verde').waitFor();
  assert.match(await p.locator('#tela-receber .escolhido').innerText(), new RegExp(outro.nome));
  const al = p.locator('#tela-receber .alerta').first();
  assert.match(await al.innerText(), new RegExp(`parece ser de ${c.morador.nome}`));
  await al.getByRole('button', { name: 'Trocar' }).click();
  assert.match(await p.locator('#tela-receber .escolhido').innerText(), new RegExp(c.morador.nome));
  await outra();
});
test('transportadora, rastreio, peso e observação corrigidos à mão são os que valem', async () => {
  const c = caixa('completa', 7);
  await T.fotografar(p, c.ia);
  await p.getByRole('button', { name: 'Editar' }).click();
  await p.locator('#tela-receber .chip', { hasText: 'Outra…' }).click();
  await p.fill('[aria-label="Outra transportadora"]', 'Entrega Fictícia');
  await p.getByLabel('Código de rastreio').fill('XX123456789YY');
  await p.getByLabel('Peso').fill('2,5');
  await p.getByLabel('Observações').fill('caixa grande');
  const g = await gravada(await T.confirmar(p));
  assert.deepEqual(
    [g.transportadora, g.codigo_rastreio, +g.peso, g.observacoes],
    ['Entrega Fictícia', 'XX123456789YY', 2.5, 'caixa grande'],
  );
});
test('toque triplo em Confirmar grava uma vez só', async () => {
  const c = caixa('completa', 8),
    n = await total();
  await T.fotografar(p, c.ia);
  const antes = await T.naFaixa(p);
  await p.evaluate(() => {
    const b = document.querySelector('#tela-receber .barra .acao.grande');
    b.click();
    b.click();
    b.click();
  });
  await T.registrada(p, antes);
  await sim.espera(300);
  assert.equal(await total(), n + 1);
});
test('"Trocar" vale: uma atualização automática não devolve o morador recusado nem apaga o que está sendo digitado', async () => {
  const c = caixa('completa', 9);
  await T.fotografar(p, c.ia);
  await p.locator('#tela-receber .escolhido').getByRole('button', { name: 'Trocar' }).click();
  await p.fill('#tela-receber .busca input', '10');
  await sim.sql(`update moradores set updated_at=now() where id='${c.morador.id}'; select 1`);
  const i = sim.registro.length;
  await p.evaluate(() => dispatchEvent(new Event('online')));
  await T.ate(() => sim.registro.slice(i).some((r) => /v2_atualizar/.test(r.rota) && r.metodo === 'POST' && r.fim));
  await sim.espera(300);
  assert.equal(await p.locator('#tela-receber .escolhido').count(), 0);
  assert.equal(await p.locator('#tela-receber .busca input').inputValue(), '10');
  await outra();
});
test('toque duplo num resultado da busca não confirma a caixa sozinho', async () => {
  const x = await T.aparelho({ tela: 'receber', toqueDuplo: true }),
    n = await T.numero('select count(*) from encomendas');
  await x.locator('#tela-receber .disparo').waitFor();
  await x.fill('#tela-receber .busca input', '10');
  const alvo = await x.evaluate(async () => {
    const r = [...document.querySelectorAll('#tela-receber .resultado')];
    for (const b of r) {
      b.scrollIntoView({ block: 'end' });
      const c = b.getBoundingClientRect();
      if (c.top > innerHeight - 70) return { x: c.x + c.width / 2, y: c.y + c.height / 2 };
    }
    r.at(-1).scrollIntoView({ block: 'end' });
    const c = r.at(-1).getBoundingClientRect();
    return { x: c.x + c.width / 2, y: c.y + c.height / 2 };
  });
  await x.touchscreen.tap(alvo.x, alvo.y);
  await x.locator('#tela-receber .escolhido').waitFor();
  await x.waitForTimeout(120);
  await x.touchscreen.tap(alvo.x, alvo.y);
  await x.waitForTimeout(700);
  assert.equal(await T.numero('select count(*) from encomendas'), n, 'o segundo toque confirmou');
  await x.locator('#tela-receber .barra .acao.grande').click();
  await T.ate(async () => (await T.numero('select count(*) from encomendas')) === n + 1);
  await x.context().close();
});
test('a leitura chega enquanto o porteiro procura à mão: a lista não sai do lugar; limpou a busca, vale a etiqueta', async () => {
  await T.limpo(p);
  const [c] = L.filter((x) => x.tipo === 'completa').slice(-1);
  await T.fotografar(p, { dados: { ...c.ia, rastreio: 'PROCURA123' }, ms: 1200 }, { esperar: false });
  await p.locator('#tela-receber .leitura').waitFor();
  await p.fill('#tela-receber .busca input', '10');
  await p.locator('#tela-receber .leitura', { hasText: 'Etiqueta lida' }).waitFor();
  await p.waitForTimeout(150);
  assert.equal(await p.inputValue('#tela-receber .busca input'), '10');
  assert.equal(await p.locator('#tela-receber .escolhido').count(), 0);
  assert.ok((await p.locator('#tela-receber .busca .resultado').count()) > 1);
  await p.getByLabel('Limpar busca').click();
  await p.locator('#tela-receber .escolhido', { hasText: c.morador.nome }).waitFor();
  await p.getByRole('button', { name: 'Outra foto' }).click();
});
test('teclado aberto depois de uma etiqueta ilegível: pelo menos quatro resultados à vista', async () => {
  await T.fotografar(p, { nome: '', apartamento: '', bloco: '', transportadora: '', rastreio: '' });
  await p.setViewportSize({ width: 360, height: 330 });
  await p.fill('#tela-receber .busca input', '10');
  await p.waitForTimeout(150);
  const visiveis = await p
    .locator('#tela-receber .busca .resultado')
    .evaluateAll(
      (l) =>
        l.filter((b) => b.getBoundingClientRect().top >= 0 && b.getBoundingClientRect().bottom <= innerHeight).length,
    );
  assert.ok(visiveis >= 4, `só ${visiveis} à vista`);
  await p.setViewportSize({ width: 360, height: 592 });
  await p.fill('#tela-receber .busca input', '');
  await p.getByRole('button', { name: 'Outra foto' }).click();
});
test('toque que já estava a caminho quando a tela mudou sozinha não vale; o seguinte vale', async () => {
  const x = await T.aparelho({ toqueDuplo: true }),
    alvo = x.locator('.tarefa.azul'),
    b = await alvo.boundingBox(),
    tocar = () => x.touchscreen.tap(b.x + b.width / 2, b.y + b.height / 2);
  await x.evaluate(async () => (await import(new URL('tela.js', location.href))).mudouSozinha());
  await tocar();
  await x.waitForTimeout(500);
  assert.equal(await x.evaluate(() => document.body.dataset.tela), 'inicio');
  await tocar();
  await x.locator('#tela-receber .disparo').waitFor();
  await x.evaluate(async () => (await import(new URL('tela.js', location.href))).mudouSozinha());
  await x.locator('nav a', { hasText: 'Dar baixa' }).tap(); // o menu não sai do lugar: vale na hora
  await x.locator('#tela-baixa').waitFor();
  await x.context().close();
});
test('tecla de busca do PDA com vários resultados: mostra a lista em vez de escolher o primeiro', async () => {
  await T.limpo(p);
  await p.fill('#tela-receber .busca input', '10');
  await p.press('#tela-receber .busca input', 'Enter');
  assert.equal(await p.locator('#tela-receber .escolhido').count(), 0);
  assert.ok((await p.locator('#tela-receber .busca .resultado').count()) > 1);
  await p.fill('#tela-receber .busca input', '');
});
test('nome parecido vem marcado para conferir; nome igual, não', async () => {
  const [a] = L.filter((c) => c.tipo === 'completa' && c.morador.nome.split(' ')[1]?.length >= 5).slice(-1),
    [um, ...resto] = a.ia.nome.split(' ');
  await T.fotografar(p, { ...a.ia, rastreio: 'PRC1', nome: [um, resto[0].slice(0, -1), ...resto.slice(1)].join(' ') });
  await p.locator('#tela-receber .escolhido', { hasText: 'Parecido com a etiqueta. Confira o nome.' }).waitFor();
  await p.getByRole('button', { name: 'Outra foto' }).click();
  await T.fotografar(p, { ...a.ia, rastreio: 'PRC2' });
  await p.locator('#tela-receber .escolhido', { hasText: 'Igual à etiqueta. Confira.' }).waitFor();
  await p.getByRole('button', { name: 'Outra foto' }).click();
});
test('detalhes abertos enquanto a leitura termina: os campos mostram o que vai ser gravado', async () => {
  const [a] = L.filter((c) => c.tipo === 'completa').slice(-2);
  await T.fotografar(
    p,
    { dados: { ...a.ia, transportadora: 'Correios', rastreio: 'DET123456' }, ms: 1200 },
    { esperar: false },
  );
  await p.getByRole('button', { name: 'Preencher' }).click();
  await p.getByLabel('Peso').fill('2,5');
  await T.ate(async () => (await p.getByLabel('Código de rastreio').inputValue()) === 'DET123456');
  assert.equal(await p.locator('#tela-receber .chip[aria-pressed=true]').innerText(), 'Correios');
  assert.equal(await p.getByLabel('Peso').inputValue(), '2,5');
  await p.getByRole('button', { name: 'Outra foto' }).click();
});
test('morador escolhido antes da foto: ainda dá para fotografar, e a escolha fica', async () => {
  await T.limpo(p);
  const [a, b] = L.filter((c) => c.tipo === 'completa').slice(-3);
  await p.fill('#tela-receber .busca input', a.morador.nome);
  await p.locator('#tela-receber .busca .resultado', { hasText: a.morador.nome }).first().click();
  const d = p.locator('#tela-receber .disparo');
  await d.waitFor();
  assert.ok((await d.boundingBox()).y + 60 < 592 - 78, 'o botão de fotografar ficou embaixo da barra');
  await T.fotografar(p, { ...b.ia, rastreio: 'ANTES12345' });
  await p.locator('#tela-receber .alerta', { hasText: 'A etiqueta parece ser de' }).waitFor();
  const cod = await T.confirmar(p),
    g = await T.ate(async () => {
      const x = await T.uma(
        `select morador_id, codigo_rastreio, foto_url from encomendas where codigo_retirada='${cod}' and status<>'retirada'`,
      );
      return x.foto_url && x;
    });
  assert.deepEqual([g.morador_id, g.codigo_rastreio], [a.morador.id, 'ANTES12345']);
});
test('confirmou antes de a leitura terminar: espera por ela e grava com transportadora e rastreio', async () => {
  const [c] = L.filter((x) => x.tipo === 'completa').slice(-1),
    antes = await T.naFaixa(p);
  await T.fotografar(
    p,
    { dados: { ...c.ia, transportadora: 'Correios', rastreio: 'ESPERA1234' }, ms: 2000 },
    { esperar: false },
  );
  await p.locator('#tela-receber .leitura').waitFor();
  await p.fill('#tela-receber .busca input', c.morador.nome);
  await p.locator('#tela-receber .busca .resultado', { hasText: c.morador.nome }).first().click();
  await p.locator('#tela-receber .barra .acao.grande').click();
  await p.locator('#tela-receber .barra', { hasText: 'Terminando a leitura' }).waitFor();
  const cod = await T.registrada(p, antes);
  assert.deepEqual(
    await T.uma(
      `select transportadora t, codigo_rastreio r from encomendas where codigo_retirada='${cod}' and status<>'retirada'`,
    ),
    { t: 'Correios', r: 'ESPERA1234' },
  );
});
test('confirmou antes da leitura e a etiqueta é de outra pessoa: para e mostra, sem gravar', async () => {
  const [a, b] = L.filter((x) => x.tipo === 'completa').slice(-3),
    n = await T.numero('select count(*) from encomendas');
  await T.fotografar(p, { dados: { ...a.ia, rastreio: 'PARA123456' }, ms: 2000 }, { esperar: false });
  await p.locator('#tela-receber .leitura').waitFor();
  await p.fill('#tela-receber .busca input', b.morador.nome);
  await p.locator('#tela-receber .busca .resultado', { hasText: b.morador.nome }).first().click();
  await p.locator('#tela-receber .barra .acao.grande').click();
  await p
    .locator('#tela-receber .alerta', { hasText: 'A etiqueta parece ser de' })
    .getByRole('button', { name: 'Trocar' })
    .click();
  assert.equal(await T.numero('select count(*) from encomendas'), n);
  const cod = await T.confirmar(p);
  assert.equal(
    await T.valor(`select morador_id from encomendas where codigo_retirada='${cod}' and status<>'retirada'`),
    a.morador.id,
  );
});
test('a foto lida e guardada é a parte que aparece no visor, sem a caixa ao lado', async () => {
  const visor = await p.locator('#tela-receber .visor').boundingBox();
  await T.fotografar(p, { ...L.filter((x) => x.tipo === 'completa').at(-1).ia, rastreio: 'VISOR12345' });
  const foto = await p.locator('#tela-receber .leitura img').evaluate((i) => i.naturalWidth / i.naturalHeight);
  assert.ok(Math.abs(foto - visor.width / visor.height) < 0.05, `visor ${visor.width}x${visor.height}, foto ${foto}`);
  await p.getByRole('button', { name: 'Ver a foto da etiqueta' }).click(); // para ler um nome difícil
  await p.locator('dialog.janela .foto img').waitFor();
  await p.getByLabel('Fechar', { exact: true }).click();
  await p.locator('dialog.janela').waitFor({ state: 'detached' });
  await p.getByRole('button', { name: 'Outra foto' }).click();
});
test('cupom que não saiu: continua à vista na próxima caixa, dizendo de qual apartamento é', async () => {
  const [a, b] = L.filter((x) => x.tipo === 'completa').slice(-2);
  await T.fotografar(p, { ...a.ia, rastreio: 'CUPOM12345' });
  // o Android só abre a impressora até uns 5 segundos depois do toque; aqui, como se esse tempo já tivesse passado
  await p.evaluate(() =>
    Object.defineProperty(navigator, 'userActivation', { configurable: true, value: { isActive: false } }),
  );
  await T.confirmar(p);
  await p.evaluate(() => delete navigator.userActivation);
  const f = p.locator('#tela-receber .faixa.pendente');
  await f.waitFor();
  await T.fotografar(p, { ...b.ia, rastreio: 'CUPOM54321' });
  assert.match(
    await f.innerText(),
    new RegExp(
      `Cupom anterior[\\s\\S]*${a.morador.apartamento}\\sBl\\s${a.morador.bloco}[\\s\\S]*Falta imprimir o cupom`,
    ),
  );
  const n = p.impressoes.length;
  await f.getByRole('button', { name: 'Imprimir' }).click();
  await T.ate(() => p.impressoes.length > n);
  await p.getByRole('button', { name: 'Outra foto' }).click();
});
test('etiqueta que não combina com ninguém: diz isso e manda buscar', async () => {
  await T.fotografar(p, { nome: 'NINGUEM CONHECIDO', apartamento: '', bloco: '', transportadora: '', rastreio: '' });
  await p.locator('#tela-receber', { hasText: 'Não achei ninguém do cadastro com esta etiqueta' }).waitFor();
  await p.getByRole('button', { name: 'Outra foto' }).click();
});
test('no computador: escolher a foto da etiqueta e apertar Enter', async () => {
  const c = caixa('completa', 10),
    pc = await T.aparelho({ perfil: PC, tela: 'receber' });
  sim.cfg.ia.push({ dados: c.ia });
  const [f] = await Promise.all([
    pc.waitForEvent('filechooser'),
    pc.getByRole('button', { name: 'Escolher foto da etiqueta' }).click(),
  ]);
  await f.setFiles({ name: 'etiqueta.jpg', mimeType: 'image/jpeg', buffer: await T.fotoDaEtiqueta() });
  await pc.locator('#tela-receber .escolhido', { hasText: c.morador.nome }).waitFor();
  await T.ate(() => pc.evaluate(() => /Confirmar/.test(document.activeElement.textContent)));
  await pc.keyboard.press('Enter');
  assert.equal((await gravada(await T.registrada(pc))).morador_id, c.morador.id);
  semErros(assert, pc);
});
test('no computador, só com o teclado: buscar, Enter, Enter', async () => {
  const pc = await T.aparelho({ perfil: PC, tela: 'receber' }),
    m = caixa('completa', 3).morador,
    naBusca = () => pc.evaluate(() => !!document.activeElement.closest('.busca'));
  await T.ate(naBusca);
  await pc.keyboard.type(`${m.apartamento} ${m.bloco} ${m.nome.split(' ')[0]}`);
  await pc.keyboard.press('Enter');
  await pc.locator('#tela-receber .escolhido').waitFor();
  await pc.keyboard.press('Enter');
  const g = await gravada(await T.registrada(pc));
  assert.equal(g.morador_id, m.id);
  assert.ok(g.impresso === 'f' || g.impresso === false);
  assert.match(await pc.locator('#tela-receber .faixa').innerText(), /Imprima no PDA/);
  await T.ate(naBusca);
  semErros(assert, pc);
});
test('morador recém-cadastrado aparece na busca sem recarregar a página', async () => {
  await T.limpo(p);
  await sim.espera(4100);
  await sim.sql(
    `insert into moradores(nome, apartamento, bloco, nome_normalizado) values ('Zulmira Recente Teste', '101', '01', 'zulmira recente teste'); select 1`,
  );
  await p.fill('#tela-receber .busca input', 'zulmira');
  await p.locator('#tela-receber .busca .resultado', { hasText: 'Zulmira Recente Teste' }).waitFor();
  await p.fill('#tela-receber .busca input', '');
});
test('morador recém-cadastrado pela Gestão é reconhecido na próxima etiqueta', async () => {
  await sim.sql(
    `insert into moradores(nome,apartamento,bloco,telefone,nome_normalizado,ativo) values ('Novo Morador Ficticio','808','04','11 90000-0000','novo morador ficticio',true); select 1`,
  );
  await T.fotografar(p, {
    nome: 'NOVO MORADOR FICTICIO',
    apartamento: '808',
    bloco: '04',
    transportadora: '',
    rastreio: '',
  });
  await p.locator('#tela-receber .escolhido', { hasText: 'Novo Morador Ficticio' }).waitFor();
  await outra();
});
test('nenhum erro na página nem no console', () => semErros(assert, p));
test.after(T.fechar);
