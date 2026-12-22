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
    n = await total(),
    antes = await T.naFaixa(p);
  await T.fotografar(p, c.ia);
  sim.cfg.falhas = [{ rota: 'POST .*v2_registrar', modo: 'perder-resposta' }];
  await p.locator('#tela-receber .barra .acao.grande').click();
  await p
    .locator('#tela-receber .barra-aviso', { hasText: 'Não consegui confirmar se gravou' })
    .waitFor({ timeout: 15000 });
  assert.equal(await T.naFaixa(p), antes);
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
