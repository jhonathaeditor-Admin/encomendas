// Acha o morador: pelo que a IA leu na etiqueta ou pelo que o porteiro digitou. Só lógica, sem tela (testes/unidade/achar.mjs).

const PARTICULAS = new Set(['de', 'da', 'do', 'das', 'dos', 'e', 'di', 'del']);
const DIZ_BLOCO = new Set(['bl', 'blc', 'bloco', 'torre', 'tr', 'edificio', 'edif', 'ed', 'predio']);
const TRATAMENTO = new Set(['sr', 'sra', 'dr', 'dra', 'dona', 'ac', 'aos', 'cuidados']);
const DIZ_APTO = new Set(['ap', 'apt', 'apto', 'aptos', 'apartamento', 'apart', 'unidade', 'un', 'casa']);

export const simples = (t) =>
  String(t ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/['’‘`´]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
export const semZeros = (t) =>
  simples(t)
    .replace(/ /g, '')
    .replace(/^0+(?=.)/, ''); // bloco "2" e "02" são o mesmo
export const rastreioLimpo = (t) =>
  String(t ?? '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
const palavrasDe = (nome) =>
  simples(nome)
    .split(' ')
    .filter((p) => p && !PARTICULAS.has(p));
const partes = (t) => simples(t).split(' ').filter(Boolean);

/** Guarda junto do morador as formas usadas na comparação, para não refazer a cada tecla. */
export const preparar = (m) => ({
  ...m,
  a: semZeros(m.apartamento),
  b: semZeros(m.bloco),
  nomes: palavrasDe(m.nome),
  texto: simples(m.nome),
});
export const porUnidade = (x, y) =>
  (x.a || '').localeCompare(y.a || '', 'pt', { numeric: true }) ||
  (x.b || '').localeCompare(y.b || '', 'pt', { numeric: true }) ||
  (x.texto || '').localeCompare(y.texto || '');

function distancia(a, b, max) {
  // letras trocadas, faltando ou sobrando
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let ant = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const l = [i];
    for (let j = 1; j <= b.length; j++)
      l[j] = Math.min(ant[j] + 1, l[j - 1] + 1, ant[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    ant = l;
  }
  return ant[b.length];
}

const semVogal = (t) => t.replace(/[aeo]$/, ''),
  soMudaVogal = (x, y) => semVogal(x) === semVogal(y) || x === semVogal(y) || y === semVogal(x);
/** Quanto uma palavra da etiqueta bate com uma do cadastro: 1 igual, 0.9 um erro de leitura, 0.4 inicial ou abreviação, 0.2 só começa igual, 0 diferente. */
function parecida(lida, certa, primeiroNome) {
  if (lida === certa) return 1;
  const menor = Math.min(lida.length, certa.length);
  if (menor >= 5 && lida.slice(0, -1) === certa.slice(0, -1) && /^[ao]{2}$/.test(lida.at(-1) + certa.at(-1))) return 0; // Mario não é Maria
  if (primeiroNome && menor >= 5 && soMudaVogal(lida, certa)) return 0; // nem Gabriel é Gabriela
  if (menor >= 5 && distancia(lida, certa, 1) <= 1) return 0.9;
  if (menor >= 9 && distancia(lida, certa, 2) <= 2) return 0.9;
  if (certa.startsWith(lida)) return lida.length <= 2 ? 0.4 : 0.2; // "J." pode ser João; "José" não é abreviação de "Josefa"
  return menor >= 4 && lida.startsWith(certa) ? 0.2 : 0;
}

function compararNome(lidas, m) {
  const livres = [...m.nomes];
  let pontos = 0,
    fortes = 0,
    sobraLida = 0,
    trocadas = 0,
    primeiro = 0;
  for (const p of lidas) {
    let melhor = 0,
      onde = -1;
    livres.forEach((c, i) => {
      const v = parecida(p, c, c === m.nomes[0]);
      if (v > melhor) {
        melhor = v;
        onde = i;
      }
    });
    if (onde < 0) {
      if (p === lidas[0]) sobraLida += 9; // "Ana Maria Souza" não é "Maria Souza"
      sobraLida++;
      continue;
    }
    if (livres[onde] === m.nomes[0]) primeiro = melhor;
    if (melhor === 0.9 || melhor === 0.2) trocadas++;
    pontos += melhor;
    if (melhor >= 0.9) fortes++;
    livres.splice(onde, 1);
  }
  // nome inteiro, ou inicial/abreviação do primeiro nome junto de um sobrenome igual
  const primeiroOk = primeiro >= 0.9 || (primeiro >= 0.4 && fortes >= 1);
  const contradiz = sobraLida > 0 && (livres.length > 0 || sobraLida > 9); // "José Roberto" não é "José Carlos"
  return {
    pontos,
    fortes,
    bate:
      primeiroOk &&
      !contradiz &&
      (fortes >= 2 || (fortes >= 1 && (lidas.length === 1 || m.nomes.length === 1 || primeiro < 0.9))),
    lembra: fortes >= 2 || (primeiro >= 0.9 && lidas.length === 1),
    // o que dizer ao porteiro: o nome é o mesmo, a etiqueta traz só parte dele, ou alguma coisa difere
    como: trocadas || sobraLida ? 'parecido' : livres.length || fortes < lidas.length ? 'abreviado' : 'igual',
  };
}

/** Lê apto e bloco de textos como "104 BL 2", "Bloco 02", "10402" ou "2-104", usando só unidades que existem. */
export function unidadeDe(textoApto, textoBloco, moradores) {
  const aptos = new Set(moradores.map((m) => m.a)),
    blocos = new Set(moradores.map((m) => m.b).filter(Boolean));
  let a = null,
    b = null;
  const separar = (t) =>
    partes(
      simples(t)
        .replace(/([a-z])(\d)/g, '$1 $2')
        .replace(/(\d)([a-z])/g, '$1 $2'),
    );
  const doBloco = (t) => {
    const inteiro = semZeros(
      partes(t)
        .filter((p) => !DIZ_BLOCO.has(p))
        .join(''),
    );
    if (blocos.has(inteiro)) return inteiro;
    return (
      separar(t)
        .map(semZeros)
        .find((p) => blocos.has(p)) || null
    );
  };
  if (textoBloco) b = doBloco(textoBloco);
  const inteiro = semZeros(
    partes(textoApto)
      .filter((p) => !DIZ_APTO.has(p))
      .join(''),
  );
  if (aptos.has(inteiro)) return { a: inteiro, b };
  const p = separar(textoApto);
  for (let i = 0; i < p.length; i++) {
    const v = semZeros(p[i]),
      ant = p[i - 1];
    if ((DIZ_BLOCO.has(ant) || ant === 'b' || ant === 't') && blocos.has(v)) {
      b ??= v;
      continue;
    }
    if (!a && aptos.has(v)) a = v;
    else if (/^\d+$/.test(v) && blocos.has(v)) b ??= v;
    else if (!a && /^\d{4,}$/.test(p[i]))
      for (let k = p[i].length - 1; k > 1; k--) {
        const x = semZeros(p[i].slice(0, k)),
          y = semZeros(p[i].slice(k));
        if (aptos.has(x) && blocos.has(y) && (!b || b === y)) {
          a = x;
          b = y;
          break;
        }
      }
  }
  return { a, b };
}

/**
 * Da leitura da etiqueta para o morador.
 * certo = nome, apartamento e bloco batem com um único cadastro (o porteiro ainda confirma); como = 'igual', 'abreviado' ou 'parecido';
 * lista = sugestões em ordem, primeiro quem mora na unidade da etiqueta.
 */
export function identificar(lido, moradores) {
  const { a, b } = unidadeDe(lido.apartamento, lido.bloco, moradores),
    L = palavrasDe(lido.nome).filter((p, i, v) => !TRATAMENTO.has(p) || v.length === 1),
    na = (m) => a && m.a === a && (!b || m.b === b);
  const v = moradores.map((m) => ({
    m,
    na: na(m),
    ...(L.length ? compararNome(L, m) : { pontos: 0, fortes: 0, bate: false, lembra: false }),
  }));
  const casa = v.filter((x) => x.na),
    batem = casa.filter((x) => x.bate).sort((x, y) => y.pontos - x.pontos);
  const certo =
    a && b && batem.length && (batem.length === 1 || batem[0].pontos - batem[1].pontos >= 0.9) ? batem[0] : null;
  const fora = v
    .filter((x) => !x.na && x.lembra)
    .sort((x, y) => (y.m.a === a) - (x.m.a === a) || y.pontos - x.pontos || porUnidade(x.m, y.m));
  casa.sort((x, y) => y.bate - x.bate || y.pontos - x.pontos || porUnidade(x.m, y.m));
  const nomeNaUnidade = casa.some((x) => x.bate || x.lembra),
    vagas = nomeNaUnidade ? 6 - Math.min(casa.length, 5) : casa.length ? 3 : 6,
    lugares = b ? 8 : 40; // sem o bloco, aparecem os moradores daquele número em todos os blocos
  return {
    unidade: a ? { a, b } : null,
    certo: certo?.m || null,
    como: certo?.como,
    lista: [...casa.slice(0, lugares), ...fora.slice(0, vagas)].map((x) => x.m),
    mais: Math.max(0, casa.length ? casa.length - lugares : fora.length - vagas), // quantos ficaram de fora da lista
    nomeNaUnidade,
    temNome: L.length > 0,
  };
}

/** Entende o que foi digitado: "201 4", "201 bl 4", "2014", "20104", "silva", "maria 201", "bloco 2". */
function entender(texto) {
  const p = partes(
    simples(texto).replace(/\b([a-z]{2,})(\d+)\b/g, (t, x, y) =>
      DIZ_BLOCO.has(x) || DIZ_APTO.has(x) ? `${x} ${y}` : t,
    ),
  );
  const q = { nums: [], nomes: [], bloco: null, inteiro: p.join('') };
  for (let i = 0; i < p.length; i++) {
    if (DIZ_APTO.has(p[i])) continue;
    if (DIZ_BLOCO.has(p[i])) {
      if (p[i + 1]) q.bloco = semZeros(p[++i]);
      continue;
    }
    (/^\d/.test(p[i]) ? q.nums : q.nomes).push(p[i]);
  }
  const fortes = q.nomes.filter((t) => !PARTICULAS.has(t));
  if (fortes.length || q.nums.length) q.nomes = fortes; // "maria de souza" acha "Maria Souza"
  return q;
}
function bateUnidade(m, q) {
  // 0 não bate; maior = mais exato
  const cru = simples(m.bloco),
    n = q.nums;
  if (q.bloco && m.b !== q.bloco) return 0;
  if (!n.length) return 1;
  const ehBloco = (t) => m.b && (m.b === semZeros(t) || cru.startsWith(t)),
    ehApto = (t) => (m.a === semZeros(t) ? 3 : m.a.startsWith(semZeros(t)) ? 2 : 0);
  if (n.length >= 2) return (ehBloco(n[1]) && ehApto(n[0])) || (ehBloco(n[0]) && ehApto(n[1])) || 0;
  const junto = n[0].startsWith(m.a) && n[0].length > m.a.length && ehBloco(n[0].slice(m.a.length));
  return junto ? 3 : ehApto(n[0]);
}
const bateNome = (m, nomes) =>
  nomes.every(
    (t) =>
      m.nomes.some((p) => p.startsWith(t)) || (t.length >= 3 && m.texto.includes(t)) || (t.length <= 2 && m.b === t),
  );

/** Busca de morador; devolve em ordem de unidade, com o apartamento exato na frente. */
export function buscarMoradores(texto, moradores) {
  const q = entender(texto);
  if (!q.nums.length && !q.nomes.length && !q.bloco) return [];
  return moradores
    .map((m) => [bateUnidade(m, q) && bateNome(m, q.nomes) ? bateUnidade(m, q) : 0, m])
    .filter(([n]) => n)
    .sort(([n, x], [k, y]) => k - n || porUnidade(x, y))
    .map(([, m]) => m);
}

/** Busca entre encomendas já carregadas: unidade, nome ou código do cupom; se nada bater, parte do rastreio. */
export function buscarEncomendas(texto, encomendas) {
  const q = entender(texto),
    cod = q.inteiro.toUpperCase().replace(/^ENC(?=.{4}$)/, '');
  if (!cod) return encomendas;
  const nota = (e) =>
    (cod.length === 4 && e.codigo === cod ? 9 : bateNome(e, q.nomes) ? bateUnidade(e, q) : 0) ||
    (cod.length === 3 && e.codigo?.startsWith(cod) ? 1 : 0);
  const achadas = encomendas
    .map((e) => [nota(e), e])
    .filter(([n]) => n)
    .sort(([n], [k]) => k - n)
    .map(([, e]) => e); // empate mantém a ordem da lista (mais recente primeiro)
  if (achadas.length || cod.length < 5 || !/\d/.test(cod)) return achadas;
  return encomendas.filter((e) => rastreioLimpo(e.rastreio).includes(cod));
}

/** A mesma busca escrita do jeito que o banco entende: "20802", "208 bl2" e "ap 0208/2" viram "208 2". */
export function paraHistorico(texto, moradores) {
  if (/^\s*enc\s*:/i.test(texto)) return codigoDoCupom(texto) || '';
  const q = entender(texto),
    [n] = q.nums,
    u = q.nums.length === 1 && !q.bloco && /^\d{4,6}$/.test(n) ? unidadeDe(n, '', moradores) : {},
    nums = u.a && u.b ? [u.a, u.b] : q.nums.map(semZeros);
  return [...nums, q.bloco, ...q.nomes].filter(Boolean).join(' ');
}

/** Aceita o conteúdo do QR do cupom, com ou sem "ENC:", ou o código digitado. */
export function codigoDoCupom(texto) {
  const c = String(texto ?? '')
    .trim()
    .toUpperCase()
    .replace(/^ENC:/, '')
    .replace(/[^A-Z0-9]/g, '');
  return /^[A-HJ-NP-Z2-9]{4}$/.test(c) ? c : null;
}
