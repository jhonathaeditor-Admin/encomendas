// O PDA tem Android 11 com Chrome 101: nada mais novo que isso pode entrar no código. Uso: node --test testes/unidade/compat.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
const V2 = new URL('../../v2/', import.meta.url),
  ler = (f) => readFileSync(new URL(f, V2), 'utf8'),
  arquivos = readdirSync(V2),
  js = arquivos.filter((f) => f.endsWith('.js')),
  semComentario = (t) => t.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '$1');
// [o que procurar, desde qual Chrome existe]
const CSS = [
  [/:has\(/, 105],
  [/@container|container-type/, 105],
  [/color-mix\(|oklch\(|light-dark\(/, 111],
  [/\b\d*\.?\d+(?:dvh|svh|lvh|dvw|svw)\b/, 108],
  [/@media[^{]*[<>]=?/, 104],
  [/(?:^|[;{\s])(?:rotate|scale|translate)\s*:/, 104],
  [/:modal|:popover-open/, 105],
  [/text-wrap\s*:/, 114],
  [/@scope|@starting-style/, 117],
  [/(?:^|\s)&[\s.:#[]/, 112],
  [/inset-area|anchor-name/, 125],
  [/:is\([^)]*::/, 0],
];
const JS = [
  [/AbortSignal\.(?:timeout|any)/, 103],
  [/\.(?:toSorted|toReversed|toSpliced)\(/, 110],
  [/Object\.groupBy|Map\.groupBy/, 117],
  [/Promise\.(?:withResolvers|try)/, 119],
  [/URL\.(?:canParse|parse)\(/, 120],
  [/\.checkVisibility\(/, 105],
  [/\.inert\b|\binert\b/, 102],
  [/Array\.fromAsync/, 121],
  [/\.showPopover|popover:/, 114],
  [/startViewTransition/, 111],
  [/new Set\([^)]*\)\.(?:union|intersection|difference)\(/, 122],
  [/\/[a-z]*v[a-z]*(?=[\s,;).])(?<=\/[dgimsuy]*v[dgimsuy]*)/, 112],
  [/import\s[^;]*\swith\s*\{/, 123],
  [/DecompressionStream\(['"]deflate-raw/, 103],
  [/\.isWellFormed\(|\.toWellFormed\(/, 111],
  [/navigator\.preferences|scheduler\.yield/, 129],
  [/setHTMLUnsafe|getHTML\(/, 124],
  [/\bIterator\.|\.values\(\)\.(?:map|filter|take)\(/, 122],
];
test('estilo só usa o que o Chrome 101 entende', () => {
  const t = semComentario(ler('estilo.css'));
  for (const [r, v] of CSS) if (v) assert.doesNotMatch(t, r, `precisa do Chrome ${v}`);
});
for (const f of js)
  test(`${f} só usa o que o Chrome 101 entende`, () => {
    const t = semComentario(ler(f));
    for (const [r, v] of JS) assert.doesNotMatch(t, r, `precisa do Chrome ${v}`);
  });
test('a demonstração também abre no PDA', () => {
  const pasta = new URL('../../demonstracao/', import.meta.url),
    abre = (f) => semComentario(readFileSync(new URL(f, pasta), 'utf8'));
  for (const f of readdirSync(pasta))
    for (const [r, v] of JS) assert.doesNotMatch(abre(f), r, `${f} precisa do Chrome ${v}`);
  for (const [r, v] of CSS)
    if (v) assert.doesNotMatch(abre('index.html').split('</style>')[0], r, `precisa do Chrome ${v}`);
});
test('nenhum texto do banco ou da etiqueta vira HTML', () => {
  for (const f of js)
    assert.doesNotMatch(
      semComentario(ler(f)),
      /innerHTML|outerHTML|insertAdjacentHTML|document\.write|\beval\(|new Function/,
      f,
    );
});
test('nada carregado de outro site; política de conteúdo fechada', () => {
  const h = ler('index.html');
  assert.match(h, /default-src 'none'/);
  assert.doesNotMatch(h, /unsafe-inline|unsafe-eval|<script(?![^>]*src=)|\son\w+=|\sstyle=/);
  for (const m of h.matchAll(/(?:src|href)="(https?:[^"]+)"/g)) assert.match(m[1], /\.supabase\.co$/);
  for (const f of js)
    for (const m of semComentario(ler(f)).matchAll(/https?:\/\/[^\s'"`)]+/g))
      // só links: o banco, o WhatsApp e a versão antiga da própria Central
      assert.match(
        m[0],
        /\.supabase\.co|wa\.me|w3\.org|^https:\/\/jhonathaeditor-admin\.github\.io\/encomendas\/$/,
        `${f}: ${m[0]}`,
      );
});
test('nenhum segredo no código da página', () => {
  for (const f of [...js, 'index.html'])
    assert.doesNotMatch(ler(f), /service_role|sb_secret_|eyJhbGciOi|EVOLUTION_|GEMINI|AIza/, f);
});
