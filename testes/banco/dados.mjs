// Gera dados 100% FICTÍCIOS no formato antigo, com o tamanho e o ritmo da operação real:
// 4 blocos x 8 andares x 8 apartamentos, ~1.200 encomendas por mês, baixas em lote no fim da tarde.
// Uso: node testes/banco/dados.mjs [encomendas] [pendentes] > dados.sql
import { createHash } from 'node:crypto';

export function sorteador(semente) {
  // gerador com semente: os mesmos dados em toda execução
  let a = semente >>> 0;
  const f = () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  f.int = (min, max) => Math.floor(min + f() * (max - min + 1));
  f.um = (lista) => lista[Math.floor(f() * lista.length)];
  f.uuid = () => {
    const h = createHash('md5')
      .update(String(f()) + String(f()))
      .digest('hex');
    return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
  };
  return f;
}
export const semAcento = (s) =>
  (s || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
export const ALFABETO = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const codigo = (r) => Array.from({ length: 4 }, () => ALFABETO[Math.floor(r() * 32)]).join('');

const NOMES = [
  'Alba',
  'Breno',
  'Cátia',
  'Dário',
  'Elza',
  'Fausto',
  'Gilda',
  'Heitor',
  'Íris',
  'Joaquim',
  'Kátia',
  'Lauro',
  'Mirna',
  'Nilo',
  'Odete',
  'Plínio',
  'Quitéria',
  'Raul',
  'Selma',
  'Tadeu',
  'Úrsula',
  'Valter',
  'Wanda',
  'Xênia',
  'Yara',
  'Zeca',
  'Adélia',
  'Bento',
  'Clotilde',
  'Damião',
];
const MEIOS = ['de Exemplo', 'Modelo', 'Fictício', 'da Prova', 'dos Testes', 'Amostra', 'Ensaio', 'do Cenário'];
const FINAIS = [
  'Alvorada',
  'Bandeira',
  'Cascata',
  'Dourado',
  'Estrela',
  'Floresta',
  'Girassol',
  'Horizonte',
  'Ipê',
  'Jatobá',
  'Laranjeira',
  'Montanha',
  'Nascente',
  'Oliveira',
  'Palmeira',
  'Riacho',
  'Serrano',
  'Tijuca',
  'Vale',
  'Xingu',
];
const TRANSP = [
  ['Shopee', 30],
  [null, 23],
  ['J&T Express', 11],
  ['Mercado Livre', 8],
  ['Shein', 5],
  ['Amazon', 5],
  ['Correios', 4],
  ['iMile', 3],
  ['Jadlog', 2],
  ['TikTok Shop', 1],
  ['Total Express', 1],
  ['Loggi', 1],
];

export function gerarMoradores(r) {
  const lista = [];
  for (let b = 1; b <= 4; b++)
    for (let andar = 1; andar <= 8; andar++)
      for (let u = 1; u <= 8; u++) {
        if (r() < 0.02) continue; // algumas unidades vazias
        const n = [1, 1, 2, 2, 2, 2, 3, 3, 4, 5][r.int(0, 9)];
        const familia = r.um(FINAIS);
        for (let k = 0; k < n; k++) {
          const nome = `${r.um(NOMES)} ${r.um(MEIOS)} ${r() < 0.8 ? familia : r.um(FINAIS)}`;
          const apartamento = `${andar}0${u}`,
            bloco = `0${b}`;
          if (
            lista.some(
              (m) => m.apartamento === apartamento && m.bloco === bloco && semAcento(m.nome) === semAcento(nome),
            )
          )
            continue;
          lista.push({
            id: r.uuid(),
            nome: r() < 0.11 ? nome.toUpperCase() : nome,
            apartamento,
            bloco,
            telefone: r() < 0.05 ? null : `+55119000${String(r.int(0, 99999)).padStart(5, '0')}`,
            ativo: r() > 0.04,
          });
        }
      }
  // casos difíceis, sempre presentes
  lista.push({
    id: r.uuid(),
    nome: 'Maximiliana Aparecida de Exemplo Comprido Laranjeira',
    apartamento: '808',
    bloco: '04',
    telefone: '+5511900012345',
    ativo: true,
  });
  lista.push({
    id: r.uuid(),
    nome: "Joana D'Ávila Modelo Ipê",
    apartamento: '707',
    bloco: '03',
    telefone: '+5511900012346',
    ativo: true,
  });
  lista.push({
    id: r.uuid(),
    nome: 'Marina Souto Exemplar',
    apartamento: '305',
    bloco: '01',
    telefone: '+5511900012347',
    ativo: true,
  });
  lista.push({
    id: r.uuid(),
    nome: 'Mariana Souto Exemplar',
    apartamento: '305',
    bloco: '02',
    telefone: '+5511900012348',
    ativo: true,
  });
  lista.push({
    id: r.uuid(),
    nome: 'Zeferino Teste da Silva',
    apartamento: '101',
    bloco: '01',
    telefone: '011 90001-2349 / 90001-2350',
    ativo: true,
  });
  return lista;
}
export function rastreio(r) {
  const d = (n) => Array.from({ length: n }, () => r.int(0, 9)).join('');
  return r.um([() => `BR${d(12)}T`, () => d(15), () => `TB${d(13)}`, () => `SPX${d(9)}`, () => `AA${d(9)}BR`])();
}
export function transportadora(r) {
  let x = r() * TRANSP.reduce((s, t) => s + t[1], 0);
  for (const [n, p] of TRANSP) {
    x -= p;
    if (x <= 0) return n;
  }
  return null;
}

export function gerarTudo({ encomendas = 14400, pendentes = 484, semente = 2026, agora = Date.now() } = {}) {
  const r = sorteador(semente),
    DIA = 864e5;
  const moradores = gerarMoradores(r),
    ativos = moradores.filter((m) => m.ativo);
  const usados = new Set(),
    lista = [],
    historico = [],
    avisos = [];
  const inicio = agora - 360 * DIA,
    passo = (360 * DIA) / encomendas;
  for (let i = 0; i < encomendas; i++) {
    const recebida = new Date(inicio + i * passo + r() * passo * 0.8);
    const falta = encomendas - i; // as mais novas são as que ficam pendentes; algumas antigas também
    const pendente = falta <= pendentes * 0.66 ? r() < 0.8 : r() < (pendentes * 0.42) / encomendas;
    let c;
    do c = codigo(r);
    while (pendente && usados.has(c));
    if (pendente) usados.add(c);
    const m = r() < 0.008 ? null : r.um(ativos),
      t = transportadora(r),
      id = r.uuid();
    const status = !pendente ? 'retirada' : falta <= 16 ? 'recebida' : 'notificada';
    const retirada = pendente ? null : new Date(Math.min(agora - 6e4, recebida.getTime() + r.int(1, 46) * 36e5));
    const foto = `${recebida.getTime()}_${r.int(1e5, 9e5).toString(36)}.jpg`;
    lista.push({
      id,
      morador_id: m && m.id,
      transportadora: t,
      codigo_rastreio: r() < 0.66 ? rastreio(r) : null,
      codigo_retirada: c,
      status,
      recebida,
      retirada,
      retirada_por: pendente ? null : r() < 0.99 ? 'Não informado' : `${r.um(NOMES)} ${r.um(FINAIS)}`,
      foto:
        i < 3
          ? `https://chxrxujvahnjwpzzmxdg.supabase.co/storage/v1/object/public/comprovantes/recebimento/${foto}`
          : r() < 0.985
            ? `recebimento/${foto}`
            : null,
      fotoRet: pendente ? null : `retirada/${retirada.getTime()}_${r.int(1e5, 9e5).toString(36)}.jpg`,
      obs: r() < 0.01 ? 'Caixa grande (fictício)' : null,
      impresso: r() < 0.998,
    });
    historico.push([id, null, 'recebida', recebida]);
    if (status !== 'recebida') {
      const av = new Date(recebida.getTime() + 22 * 6e4);
      historico.push([id, 'recebida', 'notificada', av]);
      avisos.push([id, m && m.id, m && m.telefone, av]);
    }
    if (retirada) historico.push([id, 'notificada', 'retirada', retirada]);
  }
  return { r, moradores, encomendas: lista, historico, avisos };
}

const c = (v) =>
  v === null || v === undefined
    ? '\\N'
    : v instanceof Date
      ? v.toISOString()
      : String(v).replace(/\\/g, '\\\\').replace(/\t/g, ' ').replace(/\n/g, ' ');
export function paraSql(d) {
  const p = [];
  p.push(`set session_replication_role = replica;`);
  p.push(`insert into auth.users (id,email,encrypted_password,email_confirmed_at) values
 ('11111111-1111-4111-a111-111111111111','gestao@teste.local',extensions.crypt('teste123',extensions.gen_salt('bf',4)),now()),
 ('22222222-2222-4222-a222-222222222222','portaria@teste.local',extensions.crypt('teste123',extensions.gen_salt('bf',4)),now());
insert into public.perfis (id,papel,nome) values
 ('11111111-1111-4111-a111-111111111111','gestao','Gestão Teste'),('22222222-2222-4222-a222-222222222222','portaria','Portaria Teste');`);
  p.push(
    `copy public.moradores (id,nome,apartamento,bloco,telefone,nome_normalizado,ativo) from stdin;\n${d.moradores.map((m) => [m.id, m.nome, m.apartamento, m.bloco, m.telefone, semAcento(m.nome), m.ativo].map(c).join('\t')).join('\n')}\n\\.`,
  );
  p.push(
    `copy public.encomendas (id,morador_id,transportadora,codigo_rastreio,codigo_retirada,status,recebida_em,created_at,updated_at,retirada_em,retirada_por,foto_url,foto_retirada_url,assinatura_url,observacoes,impresso,impresso_em) from stdin;\n${d.encomendas.map((e) => [e.id, e.morador_id, e.transportadora, e.codigo_rastreio, e.codigo_retirada, e.status, e.recebida, e.recebida, e.retirada || e.recebida, e.retirada, e.retirada_por, e.foto, e.fotoRet, e.fotoRet, e.obs, e.impresso, e.impresso ? e.recebida : null].map(c).join('\t')).join('\n')}\n\\.`,
  );
  p.push(
    `copy public.historico_status (encomenda_id,status_anterior,status_novo,alterado_em) from stdin;\n${d.historico.map((l) => l.map(c).join('\t')).join('\n')}\n\\.`,
  );
  p.push(
    `copy public.notificacoes (encomenda_id,morador_id,telefone_destino,enviada_em,created_at,status_envio) from stdin;\n${d.avisos.map((l) => [...l, l[3], 'enviada'].map(c).join('\t')).join('\n')}\n\\.`,
  );
  // cadastro feito há tempos: logo depois de criar o banco, a página não pode achar que os moradores acabaram de mudar
  p.push(
    `update public.moradores set created_at = now() - interval '120 days', updated_at = now() - interval '30 days';`,
  );
  p.push(`set session_replication_role = origin;\nanalyze;`);
  return p.join('\n') + '\n';
}
if (import.meta.url === `file://${process.argv[1]}`)
  process.stdout.write(
    paraSql(gerarTudo({ encomendas: +process.argv[2] || 14400, pendentes: +process.argv[3] || 484 })),
  );
