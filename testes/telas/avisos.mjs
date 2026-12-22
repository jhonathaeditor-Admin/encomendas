// Avisos no WhatsApp, pela tela. Nenhuma mensagem de verdade: tudo cai numa lista do simulador. Uso: node --test testes/telas/avisos.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { montar, semErros } from './apoio.mjs';
const T = await montar('avisos'),
  { sim } = T,
  porAvisar = () =>
    T.numero(
      `select count(*) from encomendas e join moradores m on m.id=e.morador_id where e.status='recebida' and central.telefone_wa(m.telefone) is not null`,
    ),
  rapido = () => sim.sql(`update avisos_ritmo set minimo=0, maximo=0, pausa=0, proximo_em=now(); select 1`);
await sim.sql(
  `update encomendas set status='notificada' where status='recebida' and id not in (select e.id from encomendas e join moradores m on m.id=e.morador_id where e.status='recebida' and central.telefone_wa(m.telefone) is not null order by e.id limit 5); select 1`,
);
const p = await T.aparelho(),
  cartao = () => p.locator('#tela-inicio .avisar'),
  nova = async () => {
    const m = await T.uma(
        `select id, nome from moradores where ativo and central.telefone_wa(telefone) is not null order by random() limit 1`,
      ),
      e = await T.uma(
        `insert into encomendas(morador_id, codigo_retirada, status, transportadora, recebida_em) values ('${m.id}', upper(substr(md5(random()::text),1,4)), 'recebida', 'Shopee', now()) returning id, codigo_retirada codigo`,
      );
    return { ...e, nome: m.nome };
  };
/** Faz a tela buscar o que mudou. Se já havia um pedido no caminho, ela pega carona nele: repete até sair um novo. */
const ver = async () => {
  const t = performance.now();
  await T.ate(async () => {
    await p.evaluate(() => dispatchEvent(new Event('online')));
    await sim.espera(80);
    return sim.registro.some((r) => /v2_(atualizar|abrir)/.test(r.rota) && r.inicio > t);
  });
};

test('um toque avisa todos; a tela pode ser fechada e o servidor termina sozinho', async () => {
  const n = await porAvisar();
  assert.equal(n, 5);
  await cartao()
    .getByRole('button', { name: `Avisar moradores (${n})` })
    .click();
  await cartao().locator('.enviando').waitFor();
  await rapido();
  await p.goto('about:blank');
  await T.ate(() => sim.mensagens.length === n, 20000);
  await T.ate(async () => (await porAvisar()) === 0);
  assert.equal(new Set(sim.mensagens.map((m) => m.texto)).size, n);
  await p.goto('https://jhonathaeditor-admin.github.io/encomendas/v2/');
  await T.pronta(p);
  assert.equal(await cartao().isVisible(), false);
});
test('Parar: o que falta volta para "Falta avisar"', async () => {
  for (let i = 0; i < 3; i++) await nova();
  await ver();
  sim.mensagens.length = 0;
  await cartao().getByRole('button', { name: 'Avisar moradores (3)' }).click();
  await cartao().getByRole('button', { name: 'Parar' }).click();
  await cartao()
    .getByRole('button', { name: /Avisar moradores \([23]\)/ })
    .waitFor();
  assert.ok(sim.mensagens.length <= 1);
  await sim.sql(`update encomendas set status='notificada' where status='recebida'; select 1`);
});
test('Parar logo depois de avisar, com a rede lenta: uma resposta antiga não traz o envio de volta à tela', async () => {
  await p.evaluate(() => document.querySelector('#mensagens').replaceChildren()); // a do teste anterior
  for (let i = 0; i < 3; i++) await nova();
  await ver();
  sim.cfg.falhas = [{ rota: 'POST .*v2_abrir', modo: 'atrasar', ms: 1500, vezes: 1 }];
  await cartao().getByRole('button', { name: 'Avisar moradores (3)' }).click();
  await sim.espera(300);
  await cartao().getByRole('button', { name: 'Parar' }).click();
  await p.locator('.mensagem', { hasText: 'Parado.' }).waitFor();
  for (let i = 0; i < 25; i++) {
    assert.equal(await cartao().locator('.enviando').count(), 0, 'voltou a dizer que está enviando');
    await sim.espera(100);
  }
  sim.cfg.falhas = [];
  await cartao()
    .getByRole('button', { name: /Avisar moradores \([23]\)/ })
    .waitFor();
  await sim.sql(`update encomendas set status='notificada' where status='recebida'; select 1`);
});
test('uma encomenda só, pelo sistema', async () => {
  const e = await nova();
  await ver();
  await T.ir(p, 'encomendas');
  await p.fill('#tela-encomendas .busca input', e.codigo);
  const l = p.locator('#tela-encomendas .item', { hasText: e.codigo });
  await l.waitFor();
  sim.mensagens.length = 0;
  await l.getByRole('button', { name: 'Avisar' }).click();
  await p.getByRole('button', { name: 'Enviar pelo sistema' }).click();
  await rapido();
  await T.ate(() => sim.mensagens.some((m) => m.texto.includes(e.codigo)), 15000);
  await T.ate(async () => (await T.valor(`select status from encomendas where id='${e.id}'`)) === 'notificada');
});
test('pelo WhatsApp do aparelho: só marca como avisada se a pessoa disser que enviou', async () => {
  const e = await nova();
  await ver();
  await p.fill('#tela-encomendas .busca input', e.codigo);
  const l = p.locator('#tela-encomendas .item', { hasText: e.codigo }),
    abrir = async () => {
      await l.getByRole('button', { name: 'Avisar' }).click();
      const [w] = await Promise.all([
        p.context().waitForEvent('page'),
        p.getByRole('button', { name: 'Abrir no WhatsApp deste aparelho' }).click(),
      ]);
      const u =
        w.url() === 'about:blank'
          ? await w.waitForURL(/wa\.me/, { waitUntil: 'commit' }).then(
              () => w.url(),
              () => w.url(),
            )
          : w.url();
      await w.close();
      return u;
    };
  await l.waitFor();
  await abrir();
  await p.getByRole('button', { name: 'Não enviei' }).click();
  assert.equal(await T.valor(`select status from encomendas where id='${e.id}'`), 'recebida');
  await abrir();
  await p.getByRole('button', { name: 'Enviei', exact: true }).click();
  await T.ate(async () => (await T.valor(`select status from encomendas where id='${e.id}'`)) === 'notificada');
});
test('função ainda não ligada no servidor: explica e não deixa nada preso na fila', async () => {
  sim.cfg.semFuncoes = true;
  await nova();
  await ver();
  await T.ir(p, 'inicio');
  await cartao()
    .getByRole('button', { name: /Avisar moradores/ })
    .click();
  await p.locator('.mensagem', { hasText: 'ainda não foi ligado no servidor' }).waitFor();
  assert.equal(await T.numero(`select count(*) from avisos_fila where situacao='na_fila'`), 0);
  await cartao()
    .getByRole('button', { name: /Avisar moradores/ })
    .waitFor();
  sim.cfg.semFuncoes = false;
  await sim.sql(`update encomendas set status='notificada' where status='recebida'; select 1`);
});
test('função que recusa a conta: explica, não prende a fila e não pede para entrar de novo', async () => {
  await nova();
  await ver();
  await p.evaluate(() => document.querySelector('#mensagens').replaceChildren()); // a do teste anterior
  sim.cfg.falhas = [{ rota: 'POST .*enviar-avisos', modo: 'erro', status: 401 }];
  await cartao()
    .getByRole('button', { name: /Avisar moradores/ })
    .click();
  await p.locator('.mensagem', { hasText: 'ainda não foi ligado no servidor' }).waitFor();
  assert.equal(await p.locator('#entrada').isVisible(), false);
  assert.equal(await T.numero(`select count(*) from avisos_fila where situacao='na_fila'`), 0);
  sim.cfg.falhas = [];
  await sim.sql(`update encomendas set status='notificada' where status='recebida'; select 1`);
});
test('resposta perdida ao avisar todos: o envio começa do mesmo jeito', async () => {
  const e = await nova();
  await ver();
  await p.evaluate(() => document.querySelector('#mensagens').replaceChildren());
  sim.mensagens.length = 0;
  sim.cfg.falhas = [{ rota: 'POST .*v2_avisar', modo: 'perder-resposta', vezes: 1 }];
  await cartao()
    .getByRole('button', { name: /Avisar moradores/ })
    .click();
  await rapido();
  await T.ate(() => sim.mensagens.some((m) => m.texto.includes(e.codigo)), 15000);
  assert.equal(await p.locator('.mensagem', { hasText: 'Não há ninguém' }).count(), 0);
  await T.ate(async () => (await T.valor(`select status from encomendas where id='${e.id}'`)) === 'notificada');
  sim.cfg.falhas = [];
});
test('envio que parou no servidor: a tela diz que parou e deixa continuar', async () => {
  const e = await nova();
  await ver();
  sim.cfg.falhas = [{ rota: 'POST .*enviar-avisos', modo: 'erro', status: 503 }];
  await cartao()
    .getByRole('button', { name: /Avisar moradores/ })
    .click();
  await cartao().locator('.enviando').waitFor();
  await sim.sql(`update avisos_ritmo set proximo_em=now() - interval '2 minutes', trabalhador_ate=null; select 1`);
  await T.ate(async () => {
    await ver(); // a primeira pode pegar carona num pedido que já tinha saído
    await sim.espera(250);
    return cartao().locator('.parado', { hasText: 'O envio parou: falta 1 aviso' }).count();
  });
  sim.cfg.falhas = [];
  sim.mensagens.length = 0;
  await rapido();
  await sim.sql(`update avisos_ritmo set proximo_em=now() - interval '2 minutes'; select 1`);
  await cartao().getByRole('button', { name: 'Continuar' }).click();
  await T.ate(() => sim.mensagens.some((m) => m.texto.includes(e.codigo)), 15000);
  await T.ate(async () => (await T.valor(`select status from encomendas where id='${e.id}'`)) === 'notificada');
});
test('fora do horário: pergunta antes', async () => {
  await sim.sql(
    `create or replace function central.hora() returns int language sql stable as $$ select 22 $$; select 1`,
  );
  await nova();
  await ver();
  sim.mensagens.length = 0;
  await cartao()
    .getByRole('button', { name: /Avisar moradores/ })
    .click();
  await p.getByRole('button', { name: 'Deixar para depois' }).click();
  await sim.espera(300);
  assert.equal(sim.mensagens.length, 0);
  await cartao()
    .getByRole('button', { name: /Avisar moradores/ })
    .click();
  await p.getByRole('button', { name: 'Enviar agora' }).click();
  await rapido();
  await T.ate(() => sim.mensagens.length === 1, 15000);
  await sim.sql(
    `create or replace function central.hora() returns int language sql stable as $$ select 10 $$; select 1`,
  );
});
test('falha e "sem confirmação" aparecem em Avisos e podem ser resolvidas', async () => {
  const a = await nova(),
    b = await nova();
  await ver();
  sim.cfg.zap = [{ status: 400, corpo: { response: { message: [{ exists: false }] } } }, { modo: 'sem-resposta' }];
  await cartao().getByRole('button', { name: 'Avisar moradores (2)' }).click();
  await rapido();
  await T.ate(
    async () => (await T.numero(`select count(*) from avisos_fila where situacao in ('falhou','incerto')`)) === 2,
    15000,
  );
  await T.ir(p, 'avisos');
  await ver();
  const l = (t) => p.locator('#tela-avisos .item', { hasText: t });
  await l('Não enviado: este número não tem WhatsApp').waitFor();
  await l('pode ter chegado').waitFor();
  sim.mensagens.length = 0;
  await l('pode ter chegado').getByRole('button', { name: 'Já foi avisado' }).click();
  await l('pode ter chegado').waitFor({ state: 'detached' });
  await l('não tem WhatsApp').getByRole('button', { name: 'Enviar de novo' }).click();
  await rapido();
  await T.ate(() => sim.mensagens.length === 1, 15000);
  assert.equal(
    await T.numero(`select count(*) from encomendas where id in ('${a.id}','${b.id}') and status='notificada'`),
    2,
  );
});
test('lembrete das paradas diz quem fica de fora por falta de telefone', async () => {
  const n = await T.numero(
    `select count(*) from encomendas e join moradores m on m.id=e.morador_id where e.status<>'retirada' and e.recebida_em<=now()-interval '7 days' and central.telefone_wa(m.telefone) is null`,
  );
  assert.ok(n > 0);
  await T.ir(p, 'avisos');
  await p
    .locator('#tela-avisos', { hasText: new RegExp(`e (1 fica|${n} ficam) de fora por falta de telefone`) })
    .waitFor();
  const d = p.locator('#tela-avisos details', { hasText: /encomendas? paradas? sem telefone/ });
  await d.locator('summary').click();
  assert.equal(await d.locator('p b').count(), n);
});
test('lembrete das paradas diz quantas mensagens e quanto tempo antes de enviar', async () => {
  const n = await T.numero(
    `select count(*) from encomendas e join moradores m on m.id=e.morador_id where e.status<>'retirada' and e.recebida_em<=now()-interval '7 days' and central.telefone_wa(m.telefone) is not null`,
  );
  await ver();
  await p.getByRole('button', { name: 'Enviar lembretes' }).click();
  const d = p.locator('dialog[open]');
  assert.match(await d.innerText(), new RegExp(`${n} mensagens .+ em cerca de \\d+ (h|minutos)`));
  sim.mensagens.length = 0;
  await d.getByRole('button', { name: 'Cancelar' }).click();
  await sim.espera(300);
  assert.equal(sim.mensagens.length, 0);
  assert.equal(await T.numero(`select count(*) from avisos_fila where situacao='na_fila'`), 0);
});
test('a atualização de fundo não fecha a lista aberta nem tira o foco de onde está', async () => {
  await sim.sql(
    `insert into encomendas(morador_id, codigo_retirada, status, recebida_em) select id, 'ZZ22', 'recebida', now() from moradores where ativo and central.telefone_wa(telefone) is null limit 1; select 1`,
  );
  const atualizou = async () => {
    const quantas = () => sim.registro.filter((r) => /v2_(atualizar|abrir)/.test(r.rota) && r.status === 200).length,
      n = quantas();
    await ver();
    await T.ate(() => quantas() > n);
    await p.waitForTimeout(150);
  };
  await atualizou();
  await T.ir(p, 'avisos');
  const lista = p.locator('#tela-avisos details', { hasText: 'encomenda nova sem telefone no cadastro' });
  await lista.locator('summary').click();
  await lista.locator('p', { hasText: 'ZZ22' }).waitFor();
  await atualizou();
  assert.equal(await lista.evaluate((d) => d.open), true, 'a lista aberta fechou sozinha');
  await T.ir(p, 'inicio');
  const b = p.locator('#tela-inicio .numero').nth(2);
  await b.focus();
  await atualizou();
  assert.equal(await b.evaluate((x) => x === document.activeElement), true, 'o foco se perdeu na atualização');
  await sim.sql(`delete from encomendas where codigo_retirada='ZZ22'; select 1`);
  await T.ir(p, 'avisos');
});
test('mensagem de teste', async () => {
  await p.locator('summary', { hasText: 'Mensagem de teste' }).click();
  await p.getByLabel('Número com DDD').fill('11 98888-7777');
  await p.getByRole('button', { name: 'Enviar teste' }).click();
  await p.locator('#tela-avisos', { hasText: 'Enviado! Confira no WhatsApp.' }).waitFor();
  assert.match(sim.mensagens.at(-1).numero, /^5511988887777$/);
});
test('nenhum erro na página nem no console', () => semErros(assert, p));
test.after(T.fechar);
