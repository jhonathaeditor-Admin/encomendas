// Receber encomenda com internet ruim, resposta perdida e página fechada no meio. Uso: node --test testes/telas/receber-falhas.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { montar, semErros } from './apoio.mjs';
const T = await montar('receber_falhas'),
  { sim } = T,
  L = (await T.lote()).filter((c) => c.tipo === 'completa'),
  p = await T.aparelho({ tela: 'receber' });
const total = () => T.numero('select count(*) from encomendas'),
  gravada = (cod) =>
    T.uma(
      `select e.id, e.morador_id, e.foto_url from encomendas e where e.codigo_retirada='${cod}' and e.status<>'retirada'`,
    ),
  ultimoCodigo = () => T.valor('select codigo_retirada from encomendas order by created_at desc limit 1');
test.beforeEach(() => T.limpo(p));

test('resposta perdida depois de gravar: tenta de novo sozinho e não duplica', async () => {
  const c = L[0],
    n = await total();
  await T.fotografar(p, c.ia);
  sim.cfg.falhas = [{ rota: 'POST .*v2_registrar', modo: 'perder-resposta', vezes: 1 }];
  assert.equal((await gravada(await T.confirmar(p))).morador_id, c.morador.id);
  assert.equal(await total(), n + 1);
});
test('servidor ocupado (erro 503) duas vezes: tenta de novo e grava uma', async () => {
  const c = L[1],
    n = await total();
  await T.fotografar(p, c.ia);
  sim.cfg.falhas = [{ rota: 'POST .*v2_registrar', modo: 'erro', status: 503, vezes: 2 }];
  await T.confirmar(p);
  assert.equal(await total(), n + 1);
});
test('internet caiu ao confirmar: diz que não sabe, nunca diz que gravou; ao voltar, resolve sem duplicar', async () => {
  const c = L[2],
    n = await total();
  await T.fotografar(p, c.ia);
  sim.cfg.falhas = [{ rota: 'POST .*v2_registrar', modo: 'perder-resposta' }];
  await p.locator('#tela-receber .barra .acao.grande').click();
  await p
    .locator('#tela-receber .barra-aviso', { hasText: 'Não consegui confirmar se gravou' })
    .waitFor({ timeout: 15000 });
  assert.equal(await T.naFaixa(p), ''); // nem a caixa anterior, que confundiria
  assert.equal(await p.getByRole('button', { name: 'Outra foto' }).count(), 0);
  sim.cfg.falhas = [];
  assert.equal((await gravada(await T.confirmar(p))).morador_id, c.morador.id);
  assert.equal(await total(), n + 1);
});
test('deixar para depois: a próxima caixa segue, e a duvidosa é resolvida sem duplicar', async () => {
  const [a, b] = [L[3], L[4]],
    n = await total();
  await T.fotografar(p, a.ia);
  sim.cfg.falhas = [{ rota: 'POST .*v2_registrar', modo: 'nao-chega' }];
  await p.locator('#tela-receber .barra .acao.grande').click();
  await p.getByRole('button', { name: 'Deixar para depois' }).click({ timeout: 15000 });
  sim.cfg.falhas = [];
  await T.fotografar(p, b.ia);
  await T.confirmar(p);
  assert.equal(await total(), n + 1);
  const antes = await T.naFaixa(p);
  await p
    .locator('#tela-receber .alerta.forte', { hasText: 'sem confirmação' })
    .getByRole('button', { name: 'Tentar de novo' })
    .click();
  assert.equal((await gravada(await T.registrada(p, antes))).morador_id, a.morador.id);
  assert.equal(await total(), n + 2);
  assert.equal(await p.locator('#tela-receber .alerta.forte').count(), 0);
  assert.equal(await p.locator('#tela-receber .escolhido').count(), 0, 'a caixa já gravada voltou para a tela');
  assert.equal(await p.locator('#tela-receber .disparo').isVisible(), true);
});
test('página fechada depois de gravar e antes da resposta: ao reabrir, mostra o código e recupera a foto', async () => {
  const c = L[5],
    n = await total();
  await T.fotografar(p, c.ia);
  sim.cfg.falhas = [{ rota: 'POST .*v2_registrar', modo: 'perder-resposta' }];
  await p.locator('#tela-receber .barra .acao.grande').click();
  await T.ate(async () => (await total()) === n + 1);
  await p.reload();
  sim.cfg.falhas = [];
  const cod = await ultimoCodigo();
  await p.locator('.mensagem', { hasText: cod }).waitFor();
  assert.equal(await total(), n + 1);
  await T.ate(async () => (await gravada(cod)).foto_url);
});
test('página fechada antes de gravar: ao reabrir, pergunta; tentar de novo grava uma vez, com a foto', async () => {
  const c = L[6],
    n = await total();
  await T.fotografar(p, c.ia);
  sim.cfg.falhas = [{ rota: 'POST .*v2_registrar', modo: 'nao-chega' }];
  await p.locator('#tela-receber .barra .acao.grande').click();
  await sim.espera(700);
  await p.reload();
  sim.cfg.falhas = [];
  await T.pronta(p);
  await T.ir(p, 'receber');
  assert.equal(await total(), n);
  await p
    .locator('#tela-receber .alerta.forte', { hasText: c.morador.apartamento })
    .getByRole('button', { name: 'Tentar de novo' })
    .click();
  const g = await T.ate(async () => {
    const x = await gravada(await T.naFaixa(p));
    return x?.foto_url && x;
  });
  assert.equal(g.morador_id, c.morador.id);
  assert.equal(await total(), n + 1);
});
let feitas = 0;
const nova = (i) => ({ ...L[i].ia, rastreio: `TST${1000000 + feitas++}` }); // etiqueta ainda não usada por outro teste
const duvidosas = () => p.locator('#tela-receber .alerta.forte', { hasText: /sem confirmação|não foi gravada/ }),
  deixar = async (ia, falha) => {
    await T.fotografar(p, ia);
    sim.cfg.falhas = [{ rota: 'POST .*v2_registrar', modo: falha }];
    await p.locator('#tela-receber .barra .acao.grande').click();
    await p.getByRole('button', { name: 'Deixar para depois' }).click({ timeout: 15000 });
    sim.cfg.falhas = [];
  };
test('"Descartar" confere antes: se a caixa tinha entrado, mostra o código e guarda a foto', async () => {
  const n = await total();
  await deixar(nova(7), 'perder-resposta');
  assert.equal(await total(), n + 1);
  sim.cfg.falhas = [{ rota: 'POST .*v2_consultar_operacao', modo: 'nao-chega' }];
  await duvidosas().getByRole('button', { name: 'Descartar' }).click();
  await p.locator('.mensagem', { hasText: 'depois de conferir se ela foi gravada' }).waitFor();
  assert.equal(await duvidosas().count(), 1);
  sim.cfg.falhas = [];
  await duvidosas().getByRole('button', { name: 'Descartar' }).click();
  await p.locator('.mensagem', { hasText: 'tinha sido gravada' }).waitFor();
  const cod = await ultimoCodigo();
  assert.equal(await T.naFaixa(p), cod);
  await T.ate(async () => (await gravada(cod)).foto_url);
  assert.equal(await duvidosas().count(), 0);
});
test('"Descartar" uma caixa que não entrou: some e nada é gravado', async () => {
  const n = await total();
  await deixar(nova(8), 'nao-chega');
  await duvidosas().getByRole('button', { name: 'Descartar' }).click();
  await T.ate(async () => (await duvidosas().count()) === 0);
  assert.equal(await total(), n);
});
test('caixa recuperada com rastreio repetido: "é outra caixa" grava com todos os dados e a foto', async () => {
  const c = { ...L[9], ia: nova(9) },
    [outro] = await sim.sql(`select id from moradores where ativo and id<>'${c.morador.id}' limit 1`);
  await T.fotografar(p, c.ia);
  sim.cfg.falhas = [{ rota: 'POST .*v2_registrar', modo: 'nao-chega' }];
  await p.locator('#tela-receber .barra .acao.grande').click();
  await sim.espera(700);
  await sim.sql(
    `insert into encomendas(morador_id, codigo_retirada, status, codigo_rastreio) values ('${outro.id}', 'QQ77', 'notificada', '${c.ia.rastreio}'); select 1`,
  );
  await p.reload();
  sim.cfg.falhas = [];
  await T.pronta(p);
  await T.ir(p, 'receber');
  await duvidosas().getByRole('button', { name: 'Tentar de novo' }).click();
  await p.locator('#tela-receber .alerta.forte', { hasText: 'Este rastreio já foi registrado' }).waitFor();
  await p.getByRole('button', { name: 'É outra caixa' }).click();
  const cod = await T.ate(async () => {
    const x = await T.naFaixa(p);
    return x && x !== 'QQ77' && x;
  });
  const g = await T.ate(async () => {
    const x = await T.uma(
      `select morador_id, transportadora, codigo_rastreio, foto_url from encomendas where codigo_retirada='${cod}'`,
    );
    return x?.foto_url && x;
  });
  assert.deepEqual([g.morador_id, g.codigo_rastreio], [c.morador.id, c.ia.rastreio]);
  assert.ok(g.transportadora);
});
test('resposta de uma caixa guardada não tira da tela a que está em andamento', async () => {
  const [a, b] = [
      { ...L[10], ia: nova(10) },
      { ...L[0], ia: nova(0) },
    ],
    [outro] = await sim.sql(`select id from moradores where ativo and id<>'${a.morador.id}' limit 1`);
  await deixar(a.ia, 'nao-chega');
  await sim.sql(
    `insert into encomendas(morador_id, codigo_retirada, status, codigo_rastreio) values ('${outro.id}', 'QQ78', 'notificada', '${a.ia.rastreio}'); select 1`,
  );
  sim.cfg.falhas = [{ rota: 'POST .*v2_registrar', modo: 'atrasar', ms: 2500, vezes: 1 }];
  await duvidosas().getByRole('button', { name: 'Tentar de novo' }).click();
  await T.fotografar(p, b.ia);
  await sim.espera(2800);
  assert.match(await p.locator('#tela-receber .escolhido').innerText(), new RegExp(b.morador.nome));
  assert.equal((await gravada(await T.confirmar(p))).morador_id, b.morador.id);
  await duvidosas().getByRole('button', { name: 'Resolver' }).click();
  await p.getByRole('button', { name: 'É a mesma caixa' }).click();
  assert.equal(await duvidosas().count(), 0);
});
test('leitura que termina durante o "Salvando…" avisa a diferença, mas não deixa trocar o que já está sendo gravado', async () => {
  const [lida, escolhida] = [{ ...L[7], ia: nova(7) }, L[8]];
  await T.fotografar(p, { dados: lida.ia, ms: 5000 }, { esperar: false }); // mais do que a tela espera por ela
  await p.locator('#tela-receber .leitura').waitFor();
  await p.fill('#tela-receber .busca input', escolhida.morador.nome);
  await p.locator('#tela-receber .busca .resultado', { hasText: escolhida.morador.nome }).first().click();
  sim.cfg.falhas = [{ rota: 'POST .*v2_registrar', modo: 'atrasar', ms: 4000 }];
  const antes = await T.naFaixa(p);
  await p.locator('#tela-receber .barra .acao.grande').click();
  await p.locator('#tela-receber .alerta', { hasText: 'A etiqueta parece ser de' }).waitFor();
  assert.equal(await p.locator('#tela-receber').getByRole('button', { name: 'Trocar' }).count(), 0);
  assert.match(await p.locator('#tela-receber .escolhido').innerText(), new RegExp(escolhida.morador.nome));
  assert.equal((await gravada(await T.registrada(p, antes))).morador_id, escolhida.morador.id);
});
test('sessão vencida e servidor de entrada mudo: avisa em segundos e, quando ele volta, grava uma vez', async () => {
  const c = { ...L[9], ia: nova(9) },
    n = await total();
  await T.fotografar(p, c.ia);
  await p.evaluate(() => {
    const k = Object.keys(localStorage).find((x) => x.endsWith('-auth-token')),
      s = JSON.parse(localStorage.getItem(k));
    s.expires_at = Math.floor(Date.now() / 1000) - 60;
    localStorage.setItem(k, JSON.stringify(s));
  });
  sim.cfg.falhas = [{ rota: 'POST /auth/v1/token', modo: 'atrasar', ms: 600_000 }];
  const antes = await T.naFaixa(p);
  await p.locator('#tela-receber .barra .acao.grande').click();
  await p.locator('#tela-receber .barra-aviso', { hasText: 'Internet lenta' }).waitFor({ timeout: 12000 });
  sim.cfg.falhas = [];
  assert.equal((await gravada(await T.registrada(p, antes))).morador_id, c.morador.id);
  assert.equal(await total(), n + 1);
});
test('saiu de Receber com a gravação sem resposta: avisa na outra tela, insiste sozinho e guarda a hora certa', async () => {
  const n = await total();
  await T.fotografar(p, nova(1));
  sim.cfg.falhas = [{ rota: 'POST .*rpc', modo: 'nao-chega' }];
  await p.locator('#tela-receber .barra .acao.grande').click();
  await T.ir(p, 'encomendas');
  await p.locator('.mensagem', { hasText: 'ainda não foi confirmada pelo servidor' }).waitFor({ timeout: 15000 });
  await sim.espera(4000);
  sim.cfg.falhas = [];
  await T.ate(async () => (await total()) === n + 1, 40000);
  const cod = await ultimoCodigo(),
    atraso = await T.numero(
      `select extract(epoch from created_at - recebida_em) from encomendas where codigo_retirada='${cod}'`,
    );
  assert.ok(atraso > 3 && atraso < 60, `a hora do recebimento ficou ${atraso} s antes da gravação`);
  await T.ate(async () => (await p.locator('.mensagem', { hasText: 'ainda não foi confirmada' }).count()) === 0);
  await T.ir(p, 'receber');
});
test('caixa que já saiu impressa por outro caminho não imprime de novo sozinha', async () => {
  await deixar(nova(2), 'perder-resposta');
  const cod = await ultimoCodigo();
  await sim.sql(`update encomendas set impresso=true where codigo_retirada='${cod}'; select 1`);
  const antes = p.impressoes.length;
  await duvidosas().getByRole('button', { name: 'Tentar de novo' }).click();
  await T.ate(async () => (await T.naFaixa(p)) === cod);
  await sim.espera(600);
  assert.equal(p.impressoes.length, antes);
  await p.locator('#tela-receber .faixa').getByRole('button', { name: 'Reimprimir' }).waitFor();
});
test('Sair com registro sem confirmação avisa antes', async () => {
  await deixar(nova(3), 'nao-chega');
  await p.locator('#sair').evaluate((b) => b.click());
  const d = p.locator('dialog.janela[open]');
  await d.locator('p', { hasText: 'Há 1 registro sem confirmação do servidor' }).waitFor();
  await d.getByRole('button', { name: 'Cancelar' }).click();
  await duvidosas().getByRole('button', { name: 'Descartar' }).click();
  await T.ate(async () => (await duvidosas().count()) === 0);
});
test('foto que não subiu não impede a gravação e sobe depois sozinha', async () => {
  const c = L[7];
  await T.fotografar(p, c.ia);
  sim.cfg.falhas = [{ rota: 'POST /storage', modo: 'nao-chega', vezes: 2 }];
  const cod = await T.confirmar(p);
  assert.ok(!(await gravada(cod)).foto_url);
  await T.ate(async () => (await gravada(cod)).foto_url, 20000);
});
test('sessão encerrada no meio: pede para entrar, não perde a caixa e não duplica', async () => {
  const c = L[8],
    n = await total();
  await T.fotografar(p, c.ia);
  await sim.controle('encerrar-sessoes', {});
  await p.evaluate(() => {
    const k = Object.keys(localStorage).find((x) => x.endsWith('-auth-token')),
      s = JSON.parse(localStorage.getItem(k));
    s.expires_at = 1;
    localStorage.setItem(k, JSON.stringify(s));
  });
  await p.locator('#tela-receber .barra .acao.grande').click();
  await p.locator('#entrada').waitFor();
  assert.equal(await total(), n);
  await T.entrar(p, 'portaria');
  await T.ir(p, 'receber');
  await T.ate(async () => (await total()) === n + 1);
  const x = await T.uma('select morador_id, codigo_retirada codigo from encomendas order by created_at desc limit 1');
  assert.equal(x.morador_id, c.morador.id);
  await T.ate(async () => (await T.naFaixa(p)) === x.codigo); // confirmada antes do login: grava sozinha depois dele
});
test('nenhum erro na página nem no console', () => semErros(assert, p));
test.after(T.fechar);
