// Entrada, permissões, navegação, tela pequena e dados guardados no aparelho. Uso: node --test testes/telas/geral.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { montar, semErros, PC, PDA, SITE } from './apoio.mjs';
const T = await montar('geral'),
  { sim } = T,
  V2 = `https://${SITE}/encomendas/v2/`,
  p = await T.aparelho({ quem: null }),
  numeros = (x) => x.locator('.numero b').allInnerTexts();

test('senha errada: explica em português e não guarda a senha na tela depois de entrar', async () => {
  await p.fill('#email', 'portaria@teste.local');
  await p.fill('#senha', 'errada');
  await p.press('#senha', 'Enter');
  await p.locator('#entrada-aviso', { hasText: 'E-mail ou senha inválidos.' }).waitFor();
  await T.entrar(p, 'portaria');
  assert.equal(await p.inputValue('#senha'), '');
});
test('primeira carga sem internet: não mostra zeros, avisa, e carrega sozinha quando volta', async () => {
  sim.cfg.falhas = [{ rota: 'POST .*v2_abrir', modo: 'nao-chega' }];
  await p.reload();
  await p.locator('#conexao', { hasText: 'Não consegui carregar os dados' }).waitFor();
  assert.ok((await numeros(p)).every((x) => x === '…'));
  assert.equal(await p.locator('#entrada').isVisible(), false, 'pediu login por falta de internet');
  await T.ir(p, 'encomendas');
  assert.doesNotMatch(await p.locator('#tela-encomendas').innerText(), /Nenhuma encomenda|0 encomendas/);
  await T.ir(p, 'moradores');
  await p.locator('#tela-moradores').waitFor();
  assert.doesNotMatch(await p.locator('#tela-moradores').innerText(), /Nenhum morador|0 moradores/);
  sim.cfg.falhas = [];
  await T.pronta(p);
  await T.ir(p, 'inicio');
  assert.match((await numeros(p))[0], /\d/);
  await p.locator('#conexao').waitFor({ state: 'hidden' });
});
test('recarregar mantém a pessoa dentro e na mesma tela', async () => {
  await T.ir(p, 'moradores');
  await p.reload();
  await T.pronta(p);
  assert.equal(await p.evaluate(() => document.body.dataset.tela), 'moradores');
  assert.equal(await p.locator('#tela-inicio').isVisible(), false, 'o Início ficou aparecendo por cima');
});
test('aberta por um atalho: "Início" leva ao Início mesmo depois de abrir outra tela por cima', async () => {
  const x = await T.aparelho();
  await x.goto('about:blank');
  await x.goto(V2 + '#encomendas');
  await T.pronta(x);
  await x.locator('#tela-encomendas .item').first().getByRole('button', { name: 'Dar baixa' }).click();
  await T.ate(() => x.evaluate(() => document.body.dataset.tela === 'baixa'));
  await x.locator('nav a', { hasText: 'Início' }).click();
  await T.ate(() => x.evaluate(() => document.body.dataset.tela === 'inicio'));
  await x.context().close();
});
test('atualização publicada com a página aberta: as outras telas continuam abrindo', async () => {
  const x = await T.aparelho({ quem: 'gestao', perfil: PC });
  await T.ate(() =>
    x.evaluate(() => performance.getEntriesByType('resource').some((r) => /importar\.js$/.test(r.name))),
  );
  await x.waitForTimeout(200);
  sim.cfg.falhas = [{ rota: 'GET .*/v2/.*\\.js', modo: 'erro' }];
  assert.equal(await x.evaluate(() => fetch('moradores.js', { cache: 'reload' }).then((r) => r.status)), 404); // pedidas agora, não viriam
  for (const [t, titulo] of [
    ['moradores', 'Moradores'],
    ['avisos', 'Avisos'],
    ['relatorios', 'Relatórios'],
  ]) {
    await T.ir(x, t);
    await x.locator(`#tela-${t} h2`, { hasText: titulo }).waitFor();
  }
  sim.cfg.falhas = [];
  await x.context().close();
});
test('sessão termina com uma janela aberta: a entrada fica por cima e o que foi digitado continua lá', async () => {
  const x = await T.aparelho({ quem: 'gestao', perfil: PC, tela: 'moradores' });
  await x.getByRole('button', { name: 'Cadastrar morador' }).click();
  await x.getByLabel('Nome', { exact: true }).fill('Digitado Antes');
  await x.evaluate(() => {
    const k = Object.keys(localStorage).find((y) => y.endsWith('-auth-token'));
    localStorage.setItem(
      k,
      JSON.stringify({ ...JSON.parse(localStorage.getItem(k)), refresh_token: 'x', expires_at: 1 }),
    );
    dispatchEvent(new Event('online'));
  });
  await x.locator('#entrada').waitFor();
  await x.keyboard.press('Escape');
  await x.keyboard.press('Escape');
  await x.locator('#email').click();
  await T.entrar(x, 'gestao');
  assert.equal(await x.getByLabel('Nome', { exact: true }).inputValue(), 'Digitado Antes');
  await x.context().close();
});
test('Voltar do Android: fecha a janela aberta, depois volta ao Início', async () => {
  await T.ir(p, 'inicio');
  await p.goto(V2);
  await T.pronta(p);
  await p.locator('nav a', { hasText: 'Encomendas' }).click();
  await p.locator('#tela-encomendas .item').first().getByRole('button', { name: 'Histórico' }).click();
  await p.locator('dialog[open]').waitFor();
  await p.goBack();
  await p.locator('dialog[open]').waitFor({ state: 'detached' });
  assert.equal(await p.evaluate(() => document.body.dataset.tela), 'encomendas');
  await p.goBack();
  await T.ate(() => p.evaluate(() => document.body.dataset.tela === 'inicio'));
});
test('endereço com sessão de outra pessoa não troca a conta', async () => {
  const quem = await p.evaluate(
    () => JSON.parse(localStorage.getItem(Object.keys(localStorage).find((k) => k.endsWith('-auth-token')))).user.email,
  );
  await p.goto(V2 + '#access_token=abc.def.ghi&refresh_token=xyz&type=magiclink&expires_in=3600&token_type=bearer');
  await p.reload();
  await T.pronta(p);
  assert.equal(
    await p.evaluate(
      () =>
        JSON.parse(localStorage.getItem(Object.keys(localStorage).find((k) => k.endsWith('-auth-token')))).user.email,
    ),
    quem,
  );
});
test('entrou outra conta no mesmo aparelho: a tela passa a ser a dela, mesmo sem nada ter mudado no banco', async () => {
  const x = await T.aparelho({ quem: 'gestao', perfil: PC, tela: 'encomendas' });
  await x.getByRole('button', { name: 'Excluir' }).first().waitFor();
  await sim.controle('encerrar-sessoes', {});
  await x.evaluate(() => {
    const k = Object.keys(localStorage).find((y) => y.endsWith('-auth-token')),
      s = JSON.parse(localStorage.getItem(k));
    s.expires_at = Math.floor(Date.now() / 1000) - 60;
    localStorage.setItem(k, JSON.stringify(s));
    dispatchEvent(new Event('online'));
  });
  await x.locator('#entrada').waitFor();
  await T.entrar(x, 'portaria');
  await x.locator('#papel', { hasText: 'Portaria' }).waitFor();
  await T.ate(async () => (await x.getByRole('button', { name: 'Excluir' }).count()) === 0);
  await x.context().close();
  await T.entrar(p, 'portaria').catch(() => {}); // a sessão deste aparelho também foi encerrada
});
test('janela com formulário no computador: abre pronta para digitar e não fecha ao selecionar texto', async () => {
  const x = await T.aparelho({ quem: 'gestao', perfil: PC, tela: 'moradores' });
  await x.getByRole('button', { name: 'Cadastrar morador' }).click();
  await x.keyboard.type('301');
  const apto = x.locator('dialog[open]').getByLabel('Apartamento');
  assert.equal(await apto.inputValue(), '301');
  const b = await apto.boundingBox();
  await x.mouse.move(b.x + 30, b.y + b.height / 2);
  await x.mouse.down();
  await x.mouse.move(b.x - 60, b.y + b.height / 2, { steps: 4 });
  await x.mouse.up();
  assert.equal(await x.locator('dialog.janela[open]').count(), 1, 'a janela fechou sozinha');
  await x.mouse.click(10, 10);
  await x.locator('dialog.janela').waitFor({ state: 'detached' });
  await x.context().close();
});
test('sem Wi-Fi: o topo e a faixa dizem a mesma coisa', async () => {
  const x = await T.aparelho();
  await x.context().setOffline(true);
  await x.locator('#conexao', { hasText: 'Sem internet neste aparelho.' }).waitFor();
  assert.equal(await x.locator('#situacao').innerText(), 'Sem conexão');
  await x.context().setOffline(false);
  await x.locator('#conexao').waitFor({ state: 'hidden' });
  assert.equal(await x.locator('#situacao').innerText(), 'Conectado');
  await x.context().close();
});
test('se um arquivo da página não chega, ela avisa em vez de parecer pronta', async () => {
  assert.equal(await p.locator('#demora').count(), 0);
  sim.cfg.falhas = [{ rota: 'GET .*/v2/baixa\\.js', modo: 'erro' }];
  const ctx = await T.nav.newContext({ ignoreHTTPSErrors: true, viewport: { width: 360, height: 592 } }), // sem nada guardado
    x = await ctx.newPage();
  await x.goto(V2);
  assert.equal(await x.locator('#demora').isVisible(), false); // só depois de 10 segundos
  await x.evaluate(() => document.getAnimations().forEach((a) => a.finish()));
  await x.locator('#demora', { hasText: 'A página não terminou de abrir' }).waitFor();
  sim.cfg.falhas = [];
  await x.getByRole('link', { name: 'Recarregar' }).click();
  await x.locator('#entrada').waitFor();
  await ctx.close();
});
test('aparelho deitado ou com zoom: o menu e a câmera continuam na tela', async () => {
  const x = await T.aparelho({ tela: 'receber' });
  await x.locator('#tela-receber .disparo').waitFor();
  await x.setViewportSize({ width: 672, height: 280 });
  assert.equal(await x.evaluate(() => getComputedStyle(document.documentElement).overscrollBehaviorY), 'contain'); // puxar a tela não recarrega
  assert.equal(await x.locator('nav').isVisible(), true);
  assert.equal(await x.locator('#tela-receber .disparo').isVisible(), true);
  await x.context().close();
});
test('conta sem perfil: não vê nada e recebe explicação', async () => {
  const [u] = await sim.sql(`select id, papel from perfis where papel='gestao' limit 1`);
  await sim.sql(`delete from perfis where id='${u.id}'; select 1`);
  const x = await T.aparelho({ quem: null });
  await x.fill('#email', 'gestao@teste.local');
  await x.fill('#senha', 'teste123');
  await x.press('#senha', 'Enter');
  await x.getByRole('button', { name: 'Entrar com outra conta' }).waitFor();
  assert.doesNotMatch(await x.locator('main').innerText(), /\d{3,}|permission|42501/i);
  assert.equal(await x.locator('#situacao').innerText(), 'Sem acesso');
  assert.equal(await x.locator('#conexao').isVisible(), false, 'diz que é a internet');
  await sim.sql(`insert into perfis(id, papel) values ('${u.id}', 'gestao'); select 1`);
});
test('Portaria não alcança pela internet o que é da Gestão, mesmo sem usar a tela', async () => {
  const r = await p.evaluate(async () => {
    const s = await import('./servidor.js'),
      v = {};
    for (const [f, a] of [
      ['v2_excluir', { p_id: crypto.randomUUID(), p_encomenda_id: crypto.randomUUID() }],
      ['v2_salvar_morador', { p_id: null, p_nome: 'X', p_apartamento: '1' }],
      ['v2_importar_moradores', { p_linhas: [] }],
      ['v2_proximo_aviso', { p_trabalhador: crypto.randomUUID() }],
    ])
      v[f] = await s.rpc(f, a).then(
        () => 'passou',
        (e) => e.tipo,
      );
    return v;
  });
  assert.deepEqual(r, {
    v2_excluir: 'acesso',
    v2_salvar_morador: 'acesso',
    v2_importar_moradores: 'acesso',
    v2_proximo_aviso: 'acesso',
  });
});
test('nada passa da largura da tela, nem com nomes enormes; botões grandes o bastante para o dedo', async () => {
  const [e] = await T.pendentes(1);
  await sim.sql(
    `update moradores set nome='Maria Aparecida das Dores Fictícia de Albuquerque Montenegro Cavalcanti Vasconcelos Junior Neta' where id='${e.morador_id}'; update encomendas set transportadora='Transportadora Fictícia com Nome Muito Comprido Mesmo', codigo_rastreio='RASTREIOENORMESEMESPACOS1234567890ABCDEFGHIJKLMNOP', observacoes='observação comprida sem fim '||repeat('x',90) where id='${e.id}'; select 1`,
  );
  const [f] = await T.fotosDosCupons([e.id]);
  for (const [w, alt] of [
    [320, 480],
    [360, 592],
    [412, 780],
    [768, 900],
    [1366, 700],
  ]) {
    const x = await T.aparelho({ perfil: { ...(w < 700 ? PDA : PC), viewport: { width: w, height: alt } } }),
      conferir = async (onde) => {
        const r = await x.evaluate(() => {
          const l = document.documentElement.clientWidth,
            fora = [...document.querySelectorAll('body *')]
              .filter((n) => {
                const b = n.getBoundingClientRect();
                return b.width && b.right > l + 1 && !n.closest('.rolar, svg, .visor, [hidden]');
              })
              .slice(0, 3)
              .map((n) => n.className || n.tagName),
            pequenos = [...document.querySelectorAll('.acao, .disparo, nav a, .resultado, .tarefa, .numero')]
              .filter((n) => {
                const b = n.getBoundingClientRect();
                return b.width && b.height < 40;
              })
              .map((n) => n.textContent.trim().slice(0, 20));
          return { rola: document.documentElement.scrollWidth - l, fora, pequenos };
        });
        assert.deepEqual(r, { rola: 0, fora: [], pequenos: [] }, `${onde} em ${w}px`);
      };
    await conferir('início');
    for (const t of ['encomendas', 'avisos', 'moradores', 'relatorios', 'mais', 'receber', 'baixa']) {
      await T.ir(x, t);
      await x.locator(t === 'mais' ? '.opcao >> nth=0' : '#tela-' + t).waitFor();
      if (t === 'encomendas') {
        await x.fill('#tela-encomendas .busca input', e.codigo);
        await x.locator('#tela-encomendas .item', { hasText: e.codigo }).waitFor();
      }
      await conferir(t);
    }
    if (w < 700) {
      await T.mostrarFoto(x, f);
      await x.locator('.entrega').waitFor();
      await conferir('baixa aberta');
    }
    semErros(assert, x);
    await x.context().close();
  }
});
test('com o teclado do PDA aberto, a busca e os resultados continuam visíveis', async () => {
  const x = await T.aparelho({ tela: 'receber' }),
    [e] = await T.pendentes(1);
  await x.setViewportSize({ width: 360, height: 300 });
  await x.locator('#tela-receber .busca input').click();
  await x.fill('#tela-receber .busca input', e.apartamento);
  const r = x.locator('#tela-receber .resultado').first();
  await r.waitFor();
  const [a, b] = await Promise.all([x.locator('#tela-receber .busca input').boundingBox(), r.boundingBox()]);
  assert.ok(a.y >= 0 && a.y + a.height <= 300, `campo em ${Math.round(a.y)}`);
  assert.ok(b.y + b.height <= 300, `primeiro resultado em ${Math.round(b.y)}`);
  await x.context().close();
});
test('teclado do PDA aberto: o campo em uso não fica atrás da barra, e o erro de senha aparece', async () => {
  const x = await T.aparelho({ tela: 'receber' }),
    teclado = (sim) => x.setViewportSize({ width: 360, height: sim ? 330 : 592 });
  await x.locator('#tela-receber .disparo').waitFor();
  await x.fill('#tela-receber .busca input', '101');
  await x.locator('#tela-receber .resultado').first().click();
  await x.getByRole('button', { name: 'Preencher' }).click();
  for (const c of ['Código de rastreio', 'Peso', 'Observações']) {
    await teclado(false);
    await x.getByLabel(c).focus();
    await teclado(true);
    let onde; // a página traz o campo para a vista em menos de 0,3 s, mesmo num aparelho lento
    await T.ate(async () => {
      const b = await x.getByLabel(c).boundingBox(),
        barra = await x.locator('#tela-receber .barra').boundingBox();
      onde = `${c}: ${b.y} a ${b.y + b.height}, barra em ${barra.y}`;
      return b.y >= 0 && b.y + b.height <= barra.y;
    }, 1500).catch(() => assert.fail('atrás da barra: ' + onde));
  }
  await x.context().close();
  const y = await T.aparelho({ quem: null });
  await y.fill('#email', 'portaria@teste.local');
  await y.fill('#senha', 'errada');
  await y.setViewportSize({ width: 360, height: 330 });
  await y.press('#senha', 'Enter');
  await y.locator('#entrada-aviso', { hasText: 'inválidos' }).waitFor();
  const a = await y.locator('#entrada-aviso').boundingBox();
  assert.ok(a.y >= 0 && a.y + a.height <= 330, 'o erro ficou fora da tela');
  await y.context().close();
});
test('só com o teclado: foco sempre visível e tudo alcançável', async () => {
  const x = await T.aparelho({ perfil: PC, tela: 'encomendas' });
  await x.locator('#tela-encomendas .item').first().waitFor();
  const vistos = new Set();
  for (let i = 0; i < 24; i++) {
    await x.keyboard.press('Tab');
    const v = await x.evaluate(() => {
      const e = document.activeElement,
        s = getComputedStyle(e),
        c = e.closest('.busca-campo');
      return {
        nome: (e.getAttribute('aria-label') || e.textContent).trim(),
        foco: s.outlineStyle !== 'none' || (c && getComputedStyle(c).boxShadow !== 'none') || s.boxShadow !== 'none',
      };
    });
    assert.ok(v.nome, 'elemento sem nome');
    assert.ok(v.foco, `sem foco visível: ${v.nome}`);
    vistos.add(v.nome);
  }
  assert.ok(vistos.has('Dar baixa'));
  await x.context().close();
});
test('todo botão, campo e imagem tem nome para o leitor de tela', async () => {
  for (const t of ['inicio', 'receber', 'baixa', 'encomendas', 'avisos', 'moradores', 'relatorios']) {
    await T.ir(p, t);
    await sim.espera(250);
    const sem = await p.evaluate(() =>
      [...document.querySelectorAll('button, a, input, select, img')]
        .filter(
          (e) =>
            e.offsetParent &&
            !(
              e.getAttribute('aria-label') ||
              e.textContent.trim() ||
              (e.alt != null && e.tagName === 'IMG') ||
              e.labels?.length ||
              e.title
            ),
        )
        .map((e) => e.outerHTML.slice(0, 120)),
    );
    assert.deepEqual(sem, [], t);
  }
});
test('Sair funciona sem internet, só neste aparelho, e não deixa dados de moradores guardados', async () => {
  const outro = await T.aparelho();
  await T.ir(p, 'encomendas');
  sim.cfg.falhas = [{ rota: '/auth/v1/logout', modo: 'nao-chega' }];
  await p.locator('#sair').click();
  await p.locator('dialog[open]').getByRole('button', { name: 'Sair' }).click();
  await p.locator('#entrada').waitFor();
  await p.waitForFunction(() => document.readyState === 'complete');
  sim.cfg.falhas = [];
  const g = await p.evaluate(async () => {
    const v = { ...localStorage, ...sessionStorage },
      b = await new Promise((ok) => {
        const r = indexedDB.open('central-v2');
        r.onsuccess = () => ok(r.result);
      });
    for (const l of b.objectStoreNames)
      v[l] = await new Promise((ok) => {
        const r = b.transaction(l).objectStore(l).getAll();
        r.onsuccess = () => ok(r.result.length);
      });
    v.caches = (await caches.keys()).length;
    return v;
  });
  assert.deepEqual({ fotos: g.fotos, operacoes: g.operacoes, caches: g.caches }, { fotos: 0, operacoes: 0, caches: 0 });
  assert.ok(!Object.keys(g).some((k) => /auth/.test(k)));
  assert.doesNotMatch(JSON.stringify(g), /@teste|apartamento|nome/);
  await outro.reload();
  await T.pronta(outro);
  semErros(assert, outro);
});
test('pelo ícone, como aplicativo: manifesto aceito pelo navegador, e Mais ganha o Atualizar que some com a barra', async () => {
  const x = await T.aparelho(),
    c = await x.context().newCDPSession(x),
    m = await c.send('Page.getAppManifest'),
    { installabilityErrors: e } = await c.send('Page.getInstallabilityErrors');
  assert.match(m.url, /\/v2\/manifest\.webmanifest$/);
  assert.deepEqual(m.errors, []);
  assert.deepEqual(
    e.map((i) => i.errorId).filter((i) => !/service-worker|incognito/.test(i)),
    [],
  );
  await T.ir(x, 'mais');
  await x.getByRole('link', { name: /Versão antiga/ }).waitFor();
  assert.equal(await x.getByRole('button', { name: /Atualizar/ }).count(), 0, 'no navegador já existe o recarregar');
  await x.addInitScript(() => {
    const perguntar = matchMedia.bind(window); // o navegador do teste não sabe imitar a abertura pelo ícone
    window.matchMedia = (q) => (q === '(display-mode: standalone)' ? { matches: true } : perguntar(q));
  });
  await x.reload();
  await T.pronta(x);
  await x.evaluate(() => (window.antesDeAtualizar = true));
  await x.getByRole('button', { name: /Atualizar/ }).click();
  await x.waitForFunction(() => !window.antesDeAtualizar && document.readyState === 'complete');
  await T.pronta(x); // continua dentro, sem pedir a senha de novo
  semErros(assert, x);
  await x.context().close();
});
test('nenhum erro na página nem no console', () => semErros(assert, p));
test.after(T.fechar);
