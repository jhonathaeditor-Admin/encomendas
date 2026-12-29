// A versão 2 como aplicativo: ícones, manifesto e caminhos que funcionam em qualquer endereço. Uso: node --test testes/unidade/aplicativo.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
const V2 = new URL('../../v2/', import.meta.url),
  ler = (f) => readFileSync(new URL(f, V2), 'utf8'),
  m = JSON.parse(ler('manifest.webmanifest')),
  pagina = ler('index.html'),
  tamanho = (f) => {
    const b = readFileSync(new URL(f, V2));
    assert.equal(b.toString('latin1', 1, 4), 'PNG', f);
    return `${b.readUInt32BE(16)}x${b.readUInt32BE(20)}`;
  };
test('o manifesto abre a própria pasta, sem barra de endereço, com as cores da página', () => {
  assert.deepEqual([m.start_url, m.scope, m.display], ['./', './', 'standalone']);
  assert.match(pagina, new RegExp(`name="theme-color" content="${m.theme_color}"`));
  assert.match(pagina, /<link rel="manifest" href="manifest\.webmanifest">/);
  assert.match(pagina, /manifest-src 'self'/);
});
test('os ícones existem no tamanho anunciado, e um deles preenche o quadro todo', () => {
  for (const i of m.icons) assert.equal(tamanho(i.src), i.sizes, i.src);
  assert.ok(m.icons.some((i) => i.purpose === 'maskable'));
  assert.equal(tamanho(pagina.match(/rel="apple-touch-icon" href="([^"]+)"/)[1]), '180x180');
});
test('nada na versão 2 depende da pasta onde ela foi publicada', () => {
  for (const f of readdirSync(V2).filter((x) => /\.(js|html|css)$/.test(x)))
    assert.doesNotMatch(ler(f), /['"(](?:\.\.\/|\/(?:encomendas|v2)\b)/, f);
});
