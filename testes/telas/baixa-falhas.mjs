// Dar baixa com internet ruim, dois aparelhos e página fechada no meio. Uso: node --test testes/telas/baixa-falhas.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { montar, semErros } from './apoio.mjs';
const T = await montar('baixa_falhas'),
  { sim } = T,
  p = await T.aparelho({ tela: 'baixa' }),
  E = await T.pendentes(
    12,
    `and (select count(*) from encomendas x where x.morador_id=e.morador_id and x.status<>'retirada')=1`,
  ),
  F = await T.fotosDosCupons(E.map((e) => e.id));
const ver = (id) => T.uma(`select status, retirada_por, foto_retirada_url foto from encomendas where id='${id}'`),
  saiu = (id, ms) =>
    T.ate(async () => {
      const x = await ver(id);
      return x.status === 'retirada' && x.foto && x;
    }, ms),
  linha = (pag, cod) => pag.locator('#tela-baixa .recente', { hasText: cod }),
  baixas = (id) => T.numero(`select count(*) from operacoes where tipo='baixa' and encomenda_id='${id}'`);
const passar = async (i, pag = p) => {
  await T.mostrarFoto(pag, F[i]);
  await pag.locator('#tela-baixa .entrega', { hasText: E[i].codigo }).waitFor();
  await pag.getByRole('button', { name: 'O próprio morador' }).click();
};

test('resposta perdida depois de gravar: repete sozinho, uma baixa só', async () => {
  sim.cfg.falhas = [{ rota: 'POST .*v2_dar_baixa', modo: 'perder-resposta', vezes: 1 }];
  await passar(0);
  await linha(p, E[0].codigo).locator('.selo.verde').waitFor();
  await saiu(E[0].id);
  assert.equal(await baixas(E[0].id), 1);
});
test('sem internet: nunca diz "registrada", a fila segue e tudo entra quando a internet volta', async () => {
  sim.cfg.falhas = [{ rota: 'POST .*v2_dar_baixa', modo: 'nao-chega' }];
  await passar(1);
  await linha(p, E[1].codigo).locator('.selo.amarelo', { hasText: 'Ainda não confirmada' }).waitFor({ timeout: 15000 });
  await passar(2);
  await linha(p, E[2].codigo).waitFor();
  assert.equal(await p.locator('#tela-baixa .recente .selo.verde').count(), 1);
  assert.notEqual((await ver(E[1].id)).status, 'retirada');
  sim.cfg.falhas = [];
  await p.evaluate(() => dispatchEvent(new Event('online')));
  await saiu(E[1].id, 15000);
  await saiu(E[2].id, 15000);
  await T.ate(async () => (await p.locator('#tela-baixa .recente .selo.verde').count()) === 3);
  assert.deepEqual([await baixas(E[1].id), await baixas(E[2].id)], [1, 1]);
});
test('dois aparelhos na mesma encomenda ao mesmo tempo: um registra, o outro vê quem e quando', async () => {
  const q = await T.aparelho({ tela: 'baixa' });
  for (const x of [p, q]) {
    await T.mostrarFoto(x, F[3]);
    await x.locator('#tela-baixa .entrega', { hasText: E[3].codigo }).waitFor();
  }
  await Promise.all([p, q].map((x) => x.getByRole('button', { name: 'O próprio morador' }).click()));
  const t = await Promise.all(
    [p, q].map(async (x) => {
      const l = linha(x, E[3].codigo);
      await l.locator('.selo.verde, .selo.vermelho').waitFor();
      return l.innerText();
    }),
  );
  assert.equal(t.filter((x) => /Baixa registrada/.test(x)).length, 1);
  assert.equal(t.filter((x) => /Já tinha sido retirada[\s\S]+próprio morador · /.test(x)).length, 1);
  assert.equal(await baixas(E[3].id), 1);
  semErros(assert, q);
});
test('a página atual deu baixa enquanto a nova estava com a encomenda aberta', async () => {
  await T.mostrarFoto(p, F[4]);
  await p.locator('#tela-baixa .entrega', { hasText: E[4].codigo }).waitFor();
  await sim.sql(
    `update encomendas set status='retirada', retirada_por='Pessoa Fictícia', retirada_em=now() where id='${E[4].id}'; select 1`,
  );
  await p.getByRole('button', { name: 'O próprio morador' }).click();
  await linha(p, E[4].codigo).locator('.selo.vermelho', { hasText: 'Já tinha sido retirada' }).waitFor();
  assert.match(await linha(p, E[4].codigo).innerText(), /Pessoa Fictícia/);
  assert.equal((await ver(E[4].id)).retirada_por, 'Pessoa Fictícia');
});
test('página fechada antes da resposta: ao reabrir manda de novo, com a foto, sem duplicar', async () => {
  sim.cfg.falhas = [{ rota: 'POST .*v2_dar_baixa', modo: 'nao-chega' }];
  await passar(5);
  await sim.espera(700);
  await p.reload();
  sim.cfg.falhas = [];
  await T.pronta(p);
  const x = await saiu(E[5].id, 15000);
  assert.ok(sim.arquivos.get(x.foto).length > 15000);
  assert.equal(await baixas(E[5].id), 1);
  await T.ir(p, 'baixa');
});
test('foto que não sobe: a baixa vale na hora, a tela avisa, e a foto sobe quando der', async () => {
  sim.cfg.falhas = [{ rota: 'POST /storage', modo: 'nao-chega' }];
  await passar(6);
  await linha(p, E[6].codigo).locator('.selo.verde').waitFor();
  const x = await ver(E[6].id);
  assert.deepEqual([x.status, x.foto || null], ['retirada', null]);
  await p.locator('#fotos-na-fila', { hasText: '1 foto aguardando envio' }).waitFor();
  sim.cfg.falhas = [];
  await p.evaluate(() => dispatchEvent(new Event('online')));
  await saiu(E[6].id, 20000);
  await p.locator('#fotos-na-fila').waitFor({ state: 'hidden' });
});
test('sessão encerrada: pede para entrar, não diz que registrou, e grava depois do login', async () => {
  await T.mostrarFoto(p, F[7]);
  await p.locator('#tela-baixa .entrega', { hasText: E[7].codigo }).waitFor();
  await sim.controle('encerrar-sessoes', {});
  await p.evaluate(() => {
    const k = Object.keys(localStorage).find((x) => x.endsWith('-auth-token')),
      s = JSON.parse(localStorage.getItem(k));
    s.expires_at = 1;
    localStorage.setItem(k, JSON.stringify(s));
  });
  await p.getByRole('button', { name: 'O próprio morador' }).click();
  await p.locator('#entrada').waitFor();
  assert.equal(await linha(p, E[7].codigo).locator('.selo.verde').count(), 0);
  assert.notEqual((await ver(E[7].id)).status, 'retirada');
  await T.entrar(p, 'portaria');
  await saiu(E[7].id, 20000);
  assert.equal(await baixas(E[7].id), 1);
});
test('nenhum erro na página nem no console', () => semErros(assert, p));
test.after(T.fechar);
