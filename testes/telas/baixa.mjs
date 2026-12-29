// Dar baixa, pela tela, com tudo funcionando. Uso: node --test testes/telas/baixa.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { montar, semErros, PC } from './apoio.mjs';
const T = await montar('baixa'),
  { sim } = T,
  p = await T.aparelho({ tela: 'baixa' }),
  E = await T.pendentes(
    12,
    `and (select count(*) from encomendas x where x.morador_id=e.morador_id and x.status<>'retirada')=1`,
  ),
  F = await T.fotosDosCupons(E.map((e) => e.id));
const ver = (id) =>
    T.uma(
      `select status, retirada_por, foto_retirada_url foto, codigo_retirada codigo from encomendas where id='${id}'`,
    ),
  saiu = (id) =>
    T.ate(async () => {
      const x = await ver(id);
      return x.status === 'retirada' && x.foto && x;
    }),
  eu = () => p.getByRole('button', { name: 'O próprio morador' }),
  cartao = () => p.locator('#tela-baixa .entrega'),
  recente = () => p.locator('#tela-baixa .recente').first(),
  mostrar = (u) => T.mostrarFoto(p, u);

test('mostrar o QR, tocar em "O próprio morador": baixa gravada, com a foto do cupom', async () => {
  await mostrar(F[0]);
  await cartao().waitFor();
  assert.match(
    await cartao().innerText(),
    new RegExp(`${E[0].apartamento}[\\s\\S]*Bl ${E[0].bloco}[\\s\\S]*${E[0].nome}[\\s\\S]*${E[0].codigo}`),
  );
  await eu().click();
  await recente().locator('.selo.verde').waitFor();
  const x = await saiu(E[0].id);
  assert.match(x.retirada_por, /próprio morador/i);
  assert.match(x.foto, /^retirada\//);
  assert.ok(sim.arquivos.get(x.foto).length > 15000);
  assert.equal(await cartao().count(), 0);
});
test('três cupons seguidos sem fechar a câmera, cada um uma vez', async () => {
  const ligou = await p.evaluate(() => __camera.pedidos.length);
  for (const i of [1, 2, 3]) {
    await mostrar(F[i]);
    await p.locator('#tela-baixa .entrega', { hasText: E[i].codigo }).waitFor();
    await eu().click();
  }
  for (const i of [1, 2, 3]) await saiu(E[i].id);
  assert.equal(await p.evaluate(() => __camera.pedidos.length), ligou);
  assert.equal(
    await T.numero(
      `select count(*) from operacoes where tipo='baixa' and encomenda_id in ('${E.slice(1, 4)
        .map((e) => e.id)
        .join("','")}')`,
    ),
    3,
  );
});
test('o cupom que acabou de sair passa de novo na câmera: só um recado, sem alarme', async () => {
  await mostrar(F[1]);
  await p.locator('.dica', { hasText: 'Esta baixa acabou de ser registrada' }).waitFor();
  assert.equal(await p.locator('.ja-retirada').count(), 0);
});
test('cupom que já saiu: mostra quem e quando, e não grava nada', async () => {
  const [velha] = await sim.sql(
      `select e.id, e.retirada_por quem from encomendas e join moradores m on m.id=e.morador_id where e.status='retirada' and e.retirada_por<>'Não informado' and e.retirada_em < now() - interval '1 day' and not exists (select 1 from encomendas x where x.codigo_retirada=e.codigo_retirada and x.id<>e.id) order by e.retirada_em desc limit 1`,
    ),
    [f] = await T.fotosDosCupons([velha.id]);
  await mostrar(f);
  await p.locator('.ja-retirada').waitFor();
  const t = await p.locator('.ja-retirada').innerText();
  assert.match(t, /JÁ FOI RETIRADA/);
  assert.match(t, new RegExp(`Retirada em .+ por ${velha.quem}`));
  assert.equal(await eu().count(), 0);
  await p.getByRole('button', { name: 'Fechar' }).click();
});
test('outra pessoa: só confirma com nome', async () => {
  await mostrar(F[4]);
  await p.getByRole('button', { name: 'Outra pessoa' }).click();
  const ok = p.getByRole('button', { name: 'Confirmar' });
  assert.ok(await ok.isDisabled());
  await p.getByLabel('Nome de quem retirou').fill('   ');
  assert.ok(await ok.isDisabled());
  await p.getByLabel('Nome de quem retirou').fill('  Vizinha Fictícia ');
  await ok.click();
  assert.equal((await saiu(E[4].id)).retirada_por, 'Vizinha Fictícia');
});
test('QR da transportadora não atrapalha: avisa e continua lendo', async () => {
  await mostrar(await T.fotoDeQr('https://exemplo.test/rastreio/BR123'));
  await p.locator('.dica', { hasText: 'não é de um cupom' }).waitFor();
  assert.equal(await cartao().count(), 0);
  await mostrar(F[5]);
  await cartao().waitFor();
  await p.getByRole('button', { name: 'Cancelar' }).click();
  assert.equal((await ver(E[5].id)).status !== 'retirada', true);
});
test('cupom que passa na câmera enquanto o porteiro procura à mão não troca o que está na tela', async () => {
  const [e] = await T.pendentes(1),
    [f] = await T.fotosDosCupons([e.id]);
  await p.fill('#tela-baixa .busca input', '10');
  await mostrar(f);
  await p.locator('.dica', { hasText: 'Apague a busca para ler o cupom' }).waitFor();
  assert.equal(await p.inputValue('#tela-baixa .busca input'), '10');
  assert.equal(await cartao().count(), 0);
  await p.getByLabel('Limpar busca').click();
  await p.locator('#tela-baixa .entrega', { hasText: e.codigo }).waitFor();
  await p.getByRole('button', { name: 'Cancelar' }).click();
  await mostrar(null);
});
test('código que não existe: diz com clareza', async () => {
  const [u] = await T.fotosDosCupons([E[6].id], { codigo: '9999' });
  await mostrar(u);
  await p.locator('.cartao.erro', { hasText: 'Código 9999 não encontrado' }).waitFor();
  await mostrar(null);
  await p.getByRole('button', { name: 'Fechar' }).click();
});
test('várias caixas no mesmo apartamento: baixa só a do cupom e mostra as que ficaram', async () => {
  const u = await T.uma(
      `select m.apartamento, m.bloco from encomendas e join moradores m on m.id=e.morador_id where e.status<>'retirada' and m.ativo group by 1,2 having count(*) between 3 and 6 order by count(*) desc limit 1`,
    ),
    L = await T.pendentes(9, `and m.apartamento='${u.apartamento}' and m.bloco='${u.bloco}'`),
    [f] = await T.fotosDosCupons([L[1].id]);
  await mostrar(f);
  await p.locator('#tela-baixa .entrega', { hasText: L[1].codigo }).waitFor();
  await eu().click();
  await saiu(L[1].id);
  await T.ate(async () => new RegExp(`ainda tem ${L.length - 1}:`).test(await recente().innerText()));
  assert.equal(
    await T.numero(
      `select count(*) from encomendas where status<>'retirada' and id in ('${L.map((x) => x.id).join("','")}')`,
    ),
    L.length - 1,
  );
  await mostrar(null);
  await recente().locator('.info').click();
  assert.equal(await p.locator('#tela-baixa .busca .resultado').count(), L.length - 1);
  await p.getByLabel('Limpar busca').first().click();
});
test('busca à mão: sem foto não confirma; cupom de outra caixa é barrado; "usar a do cupom" acerta', async () => {
  const [a, b] = [E[7], E[8]];
  await mostrar(null);
  await p.fill('#tela-baixa .busca input', a.codigo);
  await p.locator('#tela-baixa .busca .resultado', { hasText: a.codigo }).click();
  assert.ok(await eu().isDisabled());
  await mostrar(F[8]);
  await p.locator('.dica', { hasText: 'outro cupom' }).waitFor();
  assert.ok(await eu().isDisabled());
  await p.getByRole('button', { name: 'Fotografar o cupom' }).click();
  await p.locator('.alerta.forte', { hasText: 'Este cupom é de outra encomenda' }).waitFor();
  await p.getByRole('button', { name: 'Usar a do cupom' }).click();
  await p.locator('#tela-baixa .entrega', { hasText: b.codigo }).waitFor();
  await eu().click();
  await saiu(b.id);
  assert.notEqual((await ver(a.id)).status, 'retirada');
});
test('encomenda antiga, já avisada pela página atual, sai normalmente', async () => {
  const [v] = await sim.sql(
      `select e.id, e.codigo_retirada codigo from encomendas e join moradores m on m.id=e.morador_id where e.status='notificada' order by e.recebida_em limit 1`,
    ),
    [f] = await T.fotosDosCupons([v.id]);
  await mostrar(f);
  await p.locator('#tela-baixa .entrega', { hasText: v.codigo }).waitFor();
  await eu().click();
  await saiu(v.id);
});
test('desfazer: volta para as pendentes e o histórico guarda as duas ações', async () => {
  await mostrar(F[9]);
  await cartao().waitFor();
  await eu().click();
  await saiu(E[9].id);
  await recente().getByRole('button', { name: 'Desfazer' }).click();
  await p.getByRole('button', { name: 'Desfazer baixa' }).click();
  await T.ate(async () => (await ver(E[9].id)).status === 'notificada');
  await p.locator('#tela-baixa .recente', { hasText: 'Baixa desfeita' }).first().waitFor();
  assert.deepEqual(
    (await sim.sql(`select tipo from operacoes where encomenda_id='${E[9].id}' order by feita_em`)).map((x) => x.tipo),
    ['baixa', 'baixa_desfeita'],
  );
});
test('tirar outra foto: cupom de outra encomenda é recusado; o certo troca o comprovante', async () => {
  const [a, b] = await T.pendentes(2),
    [fa, fb] = await T.fotosDosCupons([a.id, b.id]);
  await T.mostrarFoto(p, fa);
  await p.getByRole('button', { name: 'O próprio morador' }).click();
  await T.ate(async () => (await T.valor(`select foto_retirada_url from encomendas where id='${a.id}'`)) != null);
  const primeira = await T.valor(`select foto_retirada_url from encomendas where id='${a.id}'`);
  await T.mostrarFoto(p, fb);
  await p.locator('#tela-baixa .recente').first().getByRole('button', { name: 'Ver foto do cupom' }).click();
  await p.getByRole('button', { name: 'Tirar outra foto' }).click();
  await p.locator('#tela-baixa .disparo').click();
  await p.locator('.mensagem', { hasText: `Este cupom é de outra encomenda (${b.codigo})` }).waitFor();
  assert.equal(await T.valor(`select foto_retirada_url from encomendas where id='${a.id}'`), primeira);
  await T.mostrarFoto(p, fa);
  await p.waitForTimeout(400);
  await p.locator('#tela-baixa .disparo').click();
  await T.ate(async () => (await T.valor(`select foto_retirada_url from encomendas where id='${a.id}'`)) !== primeira);
  assert.equal(await T.valor(`select status<>'retirada' from encomendas where id='${b.id}'`), 't');
  await T.mostrarFoto(p, null);
});
test('no computador: escolher a foto do cupom, Enter', async () => {
  const pc = await T.aparelho({ perfil: PC, tela: 'baixa' }),
    [esc] = await Promise.all([
      pc.waitForEvent('filechooser'),
      pc.getByRole('button', { name: 'Escolher foto do cupom' }).click(),
    ]);
  await esc.setFiles(T.arquivoDe(F[10]));
  await pc.locator('#tela-baixa .entrega', { hasText: E[10].codigo }).waitFor();
  await pc.waitForFunction(() => /próprio morador/.test(document.activeElement.textContent));
  await pc.keyboard.press('Enter');
  await saiu(E[10].id);
  semErros(assert, pc);
});
test('nenhum erro na página nem no console', () => semErros(assert, p));
test.after(T.fechar);
