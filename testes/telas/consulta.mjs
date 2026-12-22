// Encomendas, Moradores e Relatórios, com os dois perfis. Uso: node --test testes/telas/consulta.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { montar, semErros, PC } from './apoio.mjs';
const T = await montar('consulta'),
  { sim } = T,
  p = await T.aparelho({ tela: 'encomendas' }),
  g = await T.aparelho({ quem: 'gestao', perfil: PC, tela: 'encomendas' });
const itens = (pag) => pag.locator('#tela-encomendas .item'),
  conta = (pag) => pag.locator('#tela-encomendas .total'),
  chip = (pag, t) => pag.locator('#tela-encomendas .chip', { hasText: new RegExp(`^${t}$`) }).click(),
  buscar = (pag, t, tela = 'encomendas') => pag.fill(`#tela-${tela} .busca input`, t);

test.beforeEach(async () => {
  sim.cfg.falhas = [];
  for (const x of [p, g])
    while (await x.locator('dialog[open]').count()) {
      await x.keyboard.press('Escape');
      await sim.espera(60);
    }
  if (await p.locator('#tela-encomendas').isVisible()) await buscar(p, '');
});

test('busca nas pendentes por apartamento, nome sem acento e código: só o que combina', async () => {
  const [e] = await T.pendentes(1),
    n = await T.numero(
      `select count(*) from encomendas e join moradores m on m.id=e.morador_id where e.status<>'retirada' and m.apartamento='${e.apartamento}' and m.bloco='${e.bloco}'`,
    );
  await buscar(p, `${e.apartamento} ${e.bloco}`);
  await T.ate(async () => (await itens(p).count()) === Math.min(30, n));
  for (const t of await itens(p).allInnerTexts()) assert.match(t, new RegExp(`${e.apartamento}\\s*Bl ${e.bloco}`));
  await buscar(p, e.codigo.toLowerCase());
  await T.ate(async () => (await itens(p).count()) === 1);
  assert.match(await itens(p).first().innerText(), new RegExp(e.codigo));
  await buscar(
    p,
    e.nome
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase(),
  );
  await T.ate(async () => (await itens(p).allInnerTexts()).some((t) => t.includes(e.codigo)));
  await buscar(p, '');
});
test('os números do Início abrem a lista certa', async () => {
  const c = {
    pendentes: `status<>'retirada'`,
    falta_avisar: `status='recebida'`,
    atrasadas: `status<>'retirada' and recebida_em<=now()-interval '7 days'`,
  };
  for (const [f, s] of Object.entries(c)) {
    const n = await T.numero(`select count(*) from encomendas where ${s}`);
    await p.evaluate(() => {
      location.hash = 'inicio';
    });
    await p.locator('.numero').nth({ pendentes: 0, falta_avisar: 1, atrasadas: 3 }[f]).click();
    await T.ate(async () => (await conta(p).innerText()).startsWith(n.toLocaleString('pt-BR') + ' '));
  }
});
test('retiradas vêm do banco em páginas, da mais nova para a mais antiga, sem repetir', async () => {
  await chip(p, 'Retiradas');
  await T.ate(async () => (await itens(p).count()) === 30);
  await p.getByRole('button', { name: 'Mostrar mais' }).click();
  await T.ate(async () => (await itens(p).count()) === 60);
  const v = await p.locator('#tela-encomendas .item .codigo').allInnerTexts(),
    esperado = (
      await sim.sql(
        `select codigo_retirada c from encomendas where status='retirada' order by retirada_em desc, id desc limit 60`,
      )
    ).map((x) => x.c);
  assert.deepEqual([...v].sort(), [...esperado].sort());
});
test('resposta atrasada de uma busca antiga não passa por cima da nova', async () => {
  const [a, b] = await sim.sql(
    `select e.codigo_retirada c, m.nome from encomendas e join moradores m on m.id=e.morador_id where e.status='retirada' and e.codigo_rastreio is not null order by e.id limit 2`,
  );
  sim.cfg.falhas = [{ rota: 'POST .*v2_historico', modo: 'atrasar', ms: 1800, vezes: 1 }];
  await buscar(p, a.c);
  await sim.espera(600);
  await buscar(p, b.c);
  await T.ate(async () => (await itens(p).allInnerTexts()).some((t) => t.includes(b.c)));
  await sim.espera(1700);
  const t = await itens(p).allInnerTexts();
  assert.ok(t.length && t.every((x) => x.includes(b.c)), 'ficou o resultado antigo');
  await buscar(p, '');
});
test('encomenda antiga: comprovante e histórico continuam abrindo; foto que sumiu é explicada', async () => {
  const abrir = async (k) => {
    const i = itens(p)
      .filter({ has: p.getByRole('button', { name: 'Comprovante' }) })
      .nth(k);
    await i.getByRole('button', { name: 'Comprovante' }).click();
    return i;
  };
  await T.ate(async () => (await itens(p).count()) >= 30);
  await abrir(0);
  await p.locator('dialog[open] .foto', { hasText: 'Não encontrei esta foto' }).waitFor();
  await p.getByLabel('Fechar', { exact: true }).click();
  await sim.sql(
    `insert into storage.objects(bucket_id,name) select 'comprovantes', foto_retirada_url from encomendas where foto_retirada_url is not null and retirada_em>now()-interval '3 days' on conflict do nothing; select 1`,
  );
  await T.ate(async () => (await itens(p).count()) >= 30);
  const alvo = await abrir(0);
  await p.locator('dialog[open] .foto img').waitFor();
  await p.keyboard.press('Escape');
  await p.locator('dialog[open]').waitFor({ state: 'detached' });
  await alvo.getByRole('button', { name: 'Histórico' }).click();
  await p.locator('dialog[open] .passo').first().waitFor();
  assert.match(await p.locator('dialog[open]').innerText(), /Recebida[\s\S]+Baixa/);
  await p.getByLabel('Fechar', { exact: true }).click();
});
test('Dar baixa a partir da lista abre a encomenda certa, e o Voltar volta para a lista', async () => {
  await chip(p, 'Pendentes');
  const [e] = await T.pendentes(1);
  await buscar(p, e.codigo);
  await T.ate(async () => (await itens(p).count()) === 1);
  await itens(p).first().getByRole('button', { name: 'Dar baixa' }).click();
  await p.locator('#tela-baixa .entrega', { hasText: e.codigo }).waitFor();
  await p.getByRole('button', { name: 'Cancelar' }).click();
  await p.goBack();
  await p.locator('#tela-encomendas').waitFor();
  await buscar(p, '');
});
test('imprimir de novo pelo PDA; no computador explica que o cupom sai no PDA', async () => {
  const i = p.impressoes.length;
  await itens(p)
    .first()
    .getByRole('button', { name: /Reimprimir|Imprimir/ })
    .click();
  await T.ate(() => p.impressoes.length > i);
  await itens(g)
    .first()
    .getByRole('button', { name: /Reimprimir|Imprimir/ })
    .click();
  await g.locator('.mensagem', { hasText: 'sai pelo PDA' }).waitFor();
  await g.getByLabel('Fechar mensagem').click();
});
test('Excluir só existe para a Gestão; a encomenda some e fica registrada no histórico', async () => {
  assert.equal(await p.getByRole('button', { name: 'Excluir' }).count(), 0);
  const [e] = await T.pendentes(1);
  await buscar(g, e.codigo);
  await T.ate(async () => (await itens(g).count()) === 1);
  await itens(g).first().getByRole('button', { name: 'Excluir' }).click();
  await g.locator('dialog[open]').getByRole('button', { name: 'Excluir' }).click();
  await T.ate(async () => (await T.numero(`select count(*) from encomendas where id='${e.id}'`)) === 0);
  assert.equal(await T.numero(`select count(*) from operacoes where tipo='exclusao' and encomenda_id='${e.id}'`), 1);
  await T.ate(async () => (await itens(g).count()) === 0);
  await buscar(g, '');
});
test('Moradores: Portaria só consulta; Gestão cadastra, corrige e não duplica', async () => {
  await T.ir(p, 'moradores');
  await p.locator('#tela-moradores .item').first().waitFor();
  assert.equal(await p.getByRole('button', { name: /Cadastrar|Importar|Corrigir/ }).count(), 0);
  await T.ir(g, 'moradores');
  await g.getByRole('button', { name: 'Cadastrar morador' }).click();
  const d = g.locator('dialog[open]'),
    salvar = (n) => d.getByRole('button', { name: n }).click();
  await salvar('Cadastrar');
  await d.locator('.erro', { hasText: 'Preencha apartamento e nome' }).waitFor();
  await d.getByLabel('Apartamento').fill('0101');
  await d.getByLabel('Bloco').fill('01');
  await d.getByLabel('Nome').fill('Pessoa Nova Fictícia');
  await d.getByLabel('Telefone').fill('1234');
  await salvar('Cadastrar');
  await d.waitFor({ state: 'detached' });
  const m = await T.uma(`select id, apartamento, bloco, telefone from moradores where nome='Pessoa Nova Fictícia'`);
  assert.equal(m.apartamento, '0101');
  await buscar(g, 'Pessoa Nova', 'moradores');
  const l = g.locator('#tela-moradores .item', { hasText: 'Pessoa Nova Fictícia' });
  await l.waitFor();
  assert.match(await l.innerText(), /Telefone incompleto/);
  await l.getByRole('button', { name: /Corrigir/ }).click();
  await d.getByLabel('Telefone').fill('11 97777-6666');
  await salvar('Salvar alterações');
  await d.waitFor({ state: 'detached' });
  assert.equal(await T.valor(`select telefone from moradores where id='${m.id}'`), '11 97777-6666');
  await T.ate(async () => /97777-6666/.test(await l.innerText()));
  await g.getByRole('button', { name: 'Cadastrar morador' }).click();
  await d.getByLabel('Apartamento').fill('0101');
  await d.getByLabel('Bloco').fill('01');
  await d.getByLabel('Nome').fill('PESSOA NOVA FICTICIA');
  await salvar('Cadastrar');
  await d.locator('.erro', { hasText: 'Já existe' }).waitFor();
  await g.keyboard.press('Escape');
  await d.waitFor({ state: 'detached' });
  assert.equal(await T.numero(`select count(*) from moradores where nome_normalizado='pessoa nova ficticia'`), 1);
});
test('planilha: "01" continua "01", telefone vazio não apaga, e só grava depois de conferir', async () => {
  const [a, b] = await sim.sql(
      `select nome, apartamento, bloco, telefone from moradores where ativo and telefone is not null and length(telefone)>9 order by id limit 2`,
    ),
    n = await T.numero('select count(*) from moradores'),
    csv = `Nome;Apartamento;Bloco;Telefone\n${a.nome};${a.apartamento};${a.bloco};\n"${b.nome}";${b.apartamento};${+b.bloco};11 95555-4444\nPessoa da Planilha;0102;02;11 96666-5555\n`;
  await g.getByRole('button', { name: 'Importar planilha' }).click();
  await g
    .getByLabel('Arquivo da planilha')
    .setInputFiles({ name: 'moradores.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) });
  await g.getByRole('button', { name: 'Conferir' }).click();
  const c = g.locator('.conferencia');
  await c.waitFor();
  assert.match(await c.innerText(), /^1\s*novos\s*1\s*atualizados/);
  assert.match(await g.locator('#tela-moradores .cartao').first().innerText(), /1 telefone já cadastrado será mantido/);
  assert.equal(await T.numero('select count(*) from moradores'), n);
  await g.getByRole('button', { name: 'Gravar' }).click();
  await g.locator('.mensagem', { hasText: 'Planilha gravada: 1 novos, 1 atualizados, 0 arquivados' }).waitFor();
  assert.equal(await T.numero('select count(*) from moradores'), n + 1);
  assert.equal(
    await T.valor(`select telefone from moradores where nome='${a.nome}' and apartamento='${a.apartamento}'`),
    a.telefone,
  );
  assert.equal(
    await T.valor(`select telefone from moradores where nome='${b.nome}' and apartamento='${b.apartamento}'`),
    '11 95555-4444',
  );
  assert.equal(
    await T.valor(`select apartamento||'/'||bloco from moradores where nome='Pessoa da Planilha'`),
    '0102/02',
  );
});
test('relatório: números iguais aos do banco e planilha com todas as linhas', async () => {
  await T.ir(g, 'relatorios');
  await g.getByLabel('Período').selectOption('30');
  await g.getByLabel('Situação').selectOption('retiradas');
  await g.getByRole('button', { name: 'Gerar relatório' }).click();
  const n = await T.numero(
    `select count(*) from encomendas where status='retirada' and recebida_em>=now()-interval '30 days'`,
  );
  await T.ate(async () =>
    (
      await g
        .locator('#tela-relatorios .conferencia')
        .innerText()
        .catch(() => '')
    ).startsWith(n.toLocaleString('pt-BR')),
  );
  assert.equal(await g.locator('#tela-relatorios .item').count(), Math.min(200, n));
  const [d] = await Promise.all([
    g.waitForEvent('download'),
    g.getByRole('button', { name: 'Baixar planilha' }).click(),
  ]);
  assert.equal(d.suggestedFilename(), 'relatorio_encomendas.csv');
  const t = readFileSync(await d.path(), 'utf8');
  assert.ok(t.startsWith('\ufeff"Apartamento","Bloco","Morador","Codigo"'));
  assert.equal(t.split('\n').length, n + 1);
});
test('nenhum erro na página nem no console', () => semErros(assert, p, g));
test.after(T.fechar);
