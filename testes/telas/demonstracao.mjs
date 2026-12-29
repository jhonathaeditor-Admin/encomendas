// A demonstração (../../demonstracao/) usa os arquivos da versão 2 com servidor, câmera e impressora de mentira.
// Confere os dois fluxos e que ela não encosta no login nem nas fotos da Central de verdade. Uso: node --test testes/telas/demonstracao.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { montar, SITE } from './apoio.mjs';
const T = await montar('demonstracao'),
  ENDERECO = `https://${SITE}/encomendas/demonstracao/`;
async function abrir(viewport) {
  const ctx = await T.nav.newContext({ viewport, ignoreHTTPSErrors: true, locale: 'pt-BR' }),
    p = await ctx.newPage();
  p.setDefaultTimeout(9000);
  p.erros = [];
  p.on('pageerror', (e) => p.erros.push(e.message));
  p.on('console', (m) => m.type() === 'error' && p.erros.push(m.text()));
  p.pda = p.frameLocator('#aparelho');
  p.ir = (t) => p.pda.locator('nav a', { hasText: t }).click();
  p.tocar = async (nome) => {
    const b = p.pda.getByRole('button', { name: nome });
    await b.waitFor();
    await p.waitForTimeout(450); // um toque logo depois de a tela mudar sozinha não vale: ninguém confere tão rápido
    await b.click();
  };
  p.marcar = (id) => p.locator('#' + id).check({ force: true });
  p.fotografar = async () => {
    await p.ir('Receber');
    await p.pda.locator('#tela-receber .disparo').waitFor();
    await p.waitForTimeout(400);
    await p.pda.locator('#tela-receber .disparo').click();
  };
  return p;
}
const pendentes = (p) =>
  p.evaluate(
    async () => (await (await DEMO.pedir(DEMO.ENDERECO + '/v2_abrir', { body: '{}' })).json()).pendentes.length,
  );

test('recebe, imprime na tela e dá baixa, sem encostar no que é da Central de verdade', async () => {
  const p = await abrir({ width: 1280, height: 800 });
  await p.goto(ENDERECO + 'config.js'); // mesmo endereço, sem abrir a demonstração ainda
  await p.evaluate(
    () =>
      new Promise((ok) => {
        localStorage.setItem('sb-real-auth-token', 'sessão de verdade');
        const r = indexedDB.open('central-v2', 1);
        r.onupgradeneeded = () => {
          r.result.createObjectStore('fotos', { keyPath: 'chave' });
          r.result.createObjectStore('operacoes', { keyPath: 'id' });
        };
        r.onsuccess = () => {
          const t = r.result.transaction('fotos', 'readwrite');
          t.objectStore('fotos').put({
            chave: 'x-1',
            operacao: 'x',
            tipo: 'baixa',
            versao: 1,
            pronta: true,
            criada: 1,
          });
          t.oncomplete = () => ok(r.result.close());
        };
      }),
  );
  const antes = T.sim.registro.length;
  await p.goto(ENDERECO);
  await p.fotografar();
  await p.tocar('Confirmar e imprimir');
  await p.pda.locator('#tela-receber .faixa', { hasText: 'Registrada' }).waitFor();
  await p.locator('#saida').getByRole('button', { name: 'Ver o cupom inteiro' }).click();
  await p.locator('#cupom img').waitFor();
  await p.locator('#fechar').click();
  await p.ir('Dar baixa');
  await p.tocar('O próprio morador');
  await p.pda.locator('#tela-baixa', { hasText: 'Baixa registrada' }).waitFor();
  assert.equal(await pendentes(p), 24);
  const guardado = await p.evaluate(
    () =>
      new Promise((ok) => {
        const r = indexedDB.open('central-v2', 1);
        r.onsuccess = () => {
          const q = r.result.transaction('fotos').objectStore('fotos').getAllKeys();
          q.onsuccess = () => ok({ fotos: q.result, sessao: localStorage.getItem('sb-real-auth-token') });
        };
      }),
  );
  assert.deepEqual(guardado, { fotos: ['x-1'], sessao: 'sessão de verdade' });
  assert.deepEqual(
    T.sim.registro.slice(antes).filter((r) => /rest\/v1|storage|functions|auth\/v1/.test(r.rota)),
    [],
    'a demonstração falou com o banco',
  );
  assert.deepEqual(p.erros, []);
});
test('casos difíceis: resposta perdida não duplica, sem cadastro pergunta quem é, cupom já entregue avisa', async () => {
  const p = await abrir({ width: 360, height: 640 });
  await p.goto(ENDERECO);
  const controle = async (id) => {
    await p.locator('#abrir').click();
    await p.marcar(id);
    await p.locator('#abrir').click();
  };
  await p.pda.locator('.tarefa.azul').waitFor();
  await controle('internet-cai');
  await p.fotografar();
  await p.tocar('Confirmar e imprimir');
  await p.pda.locator('#tela-receber .faixa', { hasText: 'Registrada' }).waitFor();
  assert.equal(await pendentes(p), 25);
  await controle('internet-normal');
  await controle('etiqueta-desconhecido');
  await p.fotografar();
  await p.pda.locator('#tela-receber', { hasText: 'Este nome não está no cadastro do apartamento' }).waitFor();
  await controle('cupom-entregue');
  await p.ir('Dar baixa');
  await p.pda.locator('#tela-baixa', { hasText: /já foi retirada/i }).waitFor();
  assert.deepEqual(p.erros, []);
});
test('Gestão no computador vê o que é dela; Recomeçar volta ao início', async () => {
  const p = await abrir({ width: 1280, height: 800 });
  await p.goto(ENDERECO);
  await p.marcar('papel-gestao');
  await p.marcar('aparelho-pc');
  await p.pda.locator('#papel', { hasText: 'Gestão' }).waitFor();
  await p.ir('Moradores');
  await p.pda.getByRole('button', { name: 'Cadastrar morador' }).waitFor();
  await p.locator('#recomecar').click();
  await p.pda.locator('#papel', { hasText: 'Portaria' }).waitFor();
  assert.deepEqual(p.erros, []);
});
test.after(T.fechar);
