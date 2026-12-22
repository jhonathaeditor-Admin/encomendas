// Se a versão nova for publicada antes da migração do banco: avisa e leva para a página atual. Uso: node --test testes/telas/sem-banco-novo.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { montar, semErros } from './apoio.mjs';
const T = await montar('sem_banco', { modelo: 'antes' }),
  p = await T.aparelho({ quem: null });
test('sem a migração, explica e oferece a versão antiga; não mostra números errados', async () => {
  await p.fill('#email', 'portaria@teste.local');
  await p.fill('#senha', 'teste123');
  await p.press('#senha', 'Enter');
  await p.locator('main', { hasText: 'A versão nova ainda não foi ligada no banco.' }).waitFor();
  const a = p.getByRole('link', { name: 'Usar a versão antiga' });
  assert.equal(await a.evaluate((x) => x.pathname), '/encomendas/');
  semErros(assert, p);
});
test.after(T.fechar);
