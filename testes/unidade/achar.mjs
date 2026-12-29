// node testes/unidade/achar.mjs — nomes e unidades fictícios
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  preparar,
  identificar,
  buscarMoradores,
  buscarEncomendas,
  unidadeDe,
  codigoDoCupom,
  paraHistorico,
} from '../../v2/achar.js';
const M = [
  ['Maria Aparecida Lima Souza', '104', '02'],
  ['Mario Souza', '104', '02'],
  ['José Carlos Silva', '104', '01'],
  ['José Carlos Silva Junior', '104', '01'],
  ['Joséfa Silva', '104', '01'],
  ['João Batista dos Santos', '201', '04'],
  ['Ana Souza Santos', '201', '04'],
  ['Mariana Prado', '201', '03'],
  ['Letícia D’Ávila', '301', '01'],
  ['Pedro Prado', '101', '01'],
  ['Pedro Lima', '101', '02'],
  ['Única Pessoa', '808', '03'],
  ['Carlos Eduardo Nogueira', '505', '02'],
  ['Carlos Nogueira', '505', '02'],
].map(([nome, apartamento, bloco], i) => preparar({ id: 'm' + i, nome, apartamento, bloco }));
const certo = (nome, apartamento, bloco) => identificar({ nome, apartamento, bloco }, M).certo?.nome ?? null,
  lista = (nome, a, b) => identificar({ nome, apartamento: a, bloco: b }, M).lista.map((m) => m.nome);

test('nome + apto + bloco com um só cadastro: pré-seleciona', () => {
  assert.equal(certo('MARIA A L SOUZA', '104', 'BLOCO 2'), 'Maria Aparecida Lima Souza');
  assert.equal(certo('MARIA SOUZA', 'APTO 104 BL 02', ''), 'Maria Aparecida Lima Souza');
  assert.equal(certo('JOAO BATISTA SANTOS', '201', '4'), 'João Batista dos Santos');
  assert.equal(certo('LETICIA DAVILA', '301', '1'), 'Letícia D’Ávila');
  assert.equal(certo('J. SANTOS', '201', '04'), 'João Batista dos Santos');
  assert.equal(certo('PEDRO', '101', '2'), 'Pedro Lima');
  assert.equal(certo('LETICIA DAVLIA', '301', '1'), null);
  assert.equal(certo('LETICA DAVILA', '301', '1'), 'Letícia D’Ávila');
  assert.equal(certo('JOSE CARLOS SILVA JUNIOR', '104', '01'), 'José Carlos Silva Junior');
  assert.equal(certo('CARLOS EDUARDO NOGUEIRA', '505', '2'), 'Carlos Eduardo Nogueira');
  assert.equal(certo('JOAO BATISTA DOS SANTOS FILHO', '201', '4'), 'João Batista dos Santos');
});
test('diz ao porteiro o quanto o nome bate', () => {
  const como = (n, a, b) => identificar({ nome: n, apartamento: a, bloco: b }, M).como;
  assert.equal(como('Joao Batista dos Santos', '201', '4'), 'igual');
  assert.equal(como('SRA. LETICIA DAVILA', '301', '1'), 'igual');
  assert.equal(como('MARIA A L SOUZA', '104', '2'), 'abreviado');
  assert.equal(como('MARIA SOUZA', '104', '2'), 'abreviado');
  assert.equal(como('LETICA DAVILA', '301', '1'), 'parecido');
  assert.equal(como('JOAO BATISTA DOS SANTOS FILHO', '201', '4'), 'parecido');
});
test('primeiro nome que só muda ou ganha a vogal final é de outra pessoa', () => {
  const um = (cadastro, lido) =>
    identificar({ nome: lido, apartamento: '700', bloco: '1' }, [
      preparar({ id: 'x', nome: cadastro, apartamento: '700', bloco: '01' }),
    ]).certo?.nome ?? null;
  for (const [cadastro, lido] of [
    ['Gabriela Souza Modelo', 'GABRIEL SOUZA MODELO'],
    ['Daniela Prado', 'DANIEL PRADO'],
    ['Andréa Lima', 'ANDRE LIMA'],
    ['Cristiane Rocha', 'CRISTIANO ROCHA'],
    ['Maria Souza', 'ANA MARIA SOUZA'],
  ])
    assert.equal(um(cadastro, lido), null, `${lido} virou ${cadastro}`);
  assert.equal(um('Letícia Nogueira', 'LETICIA NOGUEIR'), 'Letícia Nogueira'); // sobrenome cortado pela transportadora
});
test('na dúvida não escolhe', () => {
  for (const [n, a, b] of [
    ['JOSE CARLOS SILVA', '104', '1'],
    ['JOSE SILVA', '104', '1'],
    ['SOUZA', '104', '2'],
    ['MARIA SOUZA', '104', ''],
    ['MARIA SOUZA', '105', '2'],
    ['MARIO SOUZA LIMA', '104', '1'],
    ['', '104', '2'],
    ['VISITANTE FICTICIO', '104', '2'],
    ['CARLOS NOGUEIRA', '505', '2'],
    ['PEDRO PRADO', '101', '02'],
    ['JOSE ROBERTO SILVA', '104', '01'],
  ])
    assert.equal(certo(n, a, b), null, `${n} ${a} ${b}`);
  assert.equal(certo('MARIO SOUZA', '104', '2'), 'Mario Souza');
  assert.notEqual(certo('MARIO SILVA', '104', '2'), 'Maria Aparecida Lima Souza');
});
test('sugestões: primeiro a unidade da etiqueta, sem confundir Ana com Mariana nem "dos" com nome', () => {
  assert.deepEqual(lista('JOAO SILVA SANTOS', '201', '4').slice(0, 2).sort(), [
    'Ana Souza Santos',
    'João Batista dos Santos',
  ]);
  assert.ok(!lista('ANA', '', '').includes('Mariana Prado'));
  assert.deepEqual(lista('PEDRO DOS ANJOS', '', ''), []);
  assert.deepEqual(lista('NINGUEM CONHECIDO', '104', '2').sort(), ['Maria Aparecida Lima Souza', 'Mario Souza']);
  assert.equal(identificar({ nome: 'NINGUEM CONHECIDO', apartamento: '104', bloco: '2' }, M).nomeNaUnidade, false);
  assert.equal(lista('MARIA SOUZA', '104', '')[0], 'Maria Aparecida Lima Souza');
  assert.equal(lista('UNICA PESSOA', '999', '9')[0], 'Única Pessoa');
});
test('sem o bloco na etiqueta, aparecem todos os moradores daquele número', () => {
  const muitos = Array.from({ length: 16 }, (_, i) =>
    preparar({ id: 'n' + i, nome: `Pessoa ${i}`, apartamento: '804', bloco: '0' + (1 + (i % 4)) }),
  );
  assert.equal(identificar({ nome: 'VISITANTE', apartamento: '804', bloco: '' }, muitos).lista.length, 16);
  assert.equal(identificar({ nome: 'VISITANTE', apartamento: '804', bloco: '2' }, muitos).lista.length, 4);
});
test('apto e bloco em qualquer formato', () => {
  for (const [a, b, r] of [
    ['104', '2', '104/2'],
    ['104 BL 2', '', '104/2'],
    ['Apto 104 Bloco 02', '', '104/2'],
    ['10402', '', '104/2'],
    ['1042', '', '104/2'],
    ['2-104', '', '104/2'],
    ['BL2 AP104', '', '104/2'],
    ['104', 'TORRE 02', '104/2'],
    ['104', 'XYZ', '104/null'],
    ['999', '1', 'null/1'],
    [104, 2, '104/2'],
    [null, undefined, 'null/null'],
    ['LJ(1', '', 'null/1'],
  ]) {
    const u = unidadeDe(a, b, M);
    assert.equal(`${u.a}/${u.b}`, r, `${a} | ${b}`);
  }
});
test('busca com poucas teclas', () => {
  const b = (t) => buscarMoradores(t, M).map((m) => `${m.nome.split(' ')[0]} ${m.apartamento}/${+m.bloco}`);
  for (const t of ['201 4', '201 04', '2014', '20104', '201-4', '201 bl 4', 'apto 201 bloco 4', 'bl4 201', '4 201'])
    assert.deepEqual(b(t), ['Ana 201/4', 'João 201/4'], t);
  assert.equal(b('20').length, 3);
  assert.equal(b('201').length, 3);
  assert.deepEqual(b('maria 104'), ['Maria 104/2']);
  assert.deepEqual(b('davila'), ['Letícia 301/1']);
  assert.deepEqual(b('jose'), ['José 104/1', 'José 104/1', 'Joséfa 104/1']);
  assert.deepEqual(b('bloco 3').length, 2);
  assert.deepEqual(b('   '), []);
  assert.deepEqual(b('201 9'), []);
});
test('a busca do histórico entende o que a das pendentes entende', () => {
  for (const [t, r] of [
    ['20104', '201 4'],
    ['2014', '201 4'],
    ['201 bl4', '201 4'],
    ['ap201', '201'],
    ['apto 0201 / 04', '201 4'],
    ['torre 4 201', '201 4'],
    ['maria 104', '104 maria'],
    ['joão batista dos santos', 'joao batista santos'],
    ['ENC:K7PX', 'K7PX'],
    ['k7px', 'k7px'],
    ['BR123456789', 'br123456789'],
    ['bloco 2', '2'],
  ])
    assert.equal(paraHistorico(t, M), r, t);
});
test('nome completo, com "da" e "dos", como está na etiqueta', () => {
  const b = (t) => buscarMoradores(t, M).map((m) => m.nome);
  assert.deepEqual(b('joão batista dos santos'), ['João Batista dos Santos']);
  assert.deepEqual(b('maria aparecida de lima souza'), ['Maria Aparecida Lima Souza']);
  assert.deepEqual(b('joao dos'), ['João Batista dos Santos']);
  assert.ok(b('do').every((n) => /\bdo/i.test(n)));
});
test('parte do rastreio só entra quando nada bate por unidade, nome ou código', () => {
  const E = [
    { codigo: 'AAAA', rastreio: 'XX2014999', ...M[0] },
    { codigo: 'BBBB', rastreio: null, ...M[6] },
  ];
  assert.deepEqual(
    buscarEncomendas('201 04', E).map((e) => e.codigo),
    ['BBBB'],
  );
  assert.deepEqual(
    buscarEncomendas('14999', E).map((e) => e.codigo),
    ['AAAA'],
  );
});
test('busca em encomendas: código, rastreio, unidade e nome; código do cupom', () => {
  const E = [
      { codigo: 'K7PX', rastreio: 'BR 1234-5678 9BR', ...M[0] },
      { codigo: 'ANA7', rastreio: null, ...M[6] },
      { codigo: '2342', ...M[5] },
    ],
    c = (t) => buscarEncomendas(t, E).map((e) => e.codigo);
  assert.deepEqual(c('k7px'), ['K7PX']);
  assert.deepEqual(c('enc:k7px'), ['K7PX']);
  assert.deepEqual(c('123456789'), ['K7PX']);
  assert.deepEqual(c('ana'), ['ANA7']);
  assert.deepEqual(c('201 4'), ['ANA7', '2342']);
  assert.deepEqual(c(''), ['K7PX', 'ANA7', '2342']);
  assert.deepEqual(c('2342'), ['2342']);
  assert.equal(codigoDoCupom('ENC:K7PX'), 'K7PX');
  assert.equal(codigoDoCupom(' k7px '), 'K7PX');
  assert.equal(codigoDoCupom('https://exemplo.com'), null);
  assert.equal(codigoDoCupom('ENC:K0PX'), null);
  assert.equal(codigoDoCupom(''), null);
});
