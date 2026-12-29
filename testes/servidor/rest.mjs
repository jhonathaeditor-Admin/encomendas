// Imita a parte do PostgREST e do Storage do Supabase que a Central usa. Só para teste local.
import { id, lit } from './pg.mjs';

const OPS = { eq: '=', neq: '<>', gt: '>', gte: '>=', lt: '<', lte: '<=', like: 'like', ilike: 'ilike' };
const semAspas = (v) => (v.startsWith('"') && v.endsWith('"') ? v.slice(1, -1).replace(/\\(.)/g, '$1') : v);
function separar(txt) {
  const out = [];
  let n = 0,
    asp = false,
    atual = '';
  for (const ch of txt) {
    if (ch === '"') asp = !asp;
    if (!asp && ch === '(') n++;
    if (!asp && ch === ')') n--;
    if (ch === ',' && !asp && n === 0) {
      out.push(atual);
      atual = '';
    } else atual += ch;
  }
  if (atual) out.push(atual);
  return out;
}

function condicao(col, expr) {
  if (expr.startsWith('not.')) return `not (${condicao(col, expr.slice(4))})`;
  const i = expr.indexOf('.'),
    op = expr.slice(0, i),
    v = expr.slice(i + 1);
  if (op === 'is') return `${id(col)} is ${{ null: 'null', true: 'true', false: 'false' }[v]}`;
  if (op === 'in')
    return `${id(col)} in (${
      separar(v.slice(1, -1))
        .map((x) => lit(semAspas(x)))
        .join(',') || 'null'
    })`;
  if (!OPS[op]) throw Object.assign(new Error('operador não imitado: ' + op), { code: 'PGRST100' });
  return `${id(col)} ${OPS[op]} ${lit(op.endsWith('like') ? semAspas(v).replace(/\*/g, '%') : semAspas(v))}`;
}
function logica(txt, junta) {
  return (
    '(' +
    separar(txt.slice(1, -1))
      .map((p) => {
        if (p.startsWith('and(')) return logica(p.slice(3), ' and ');
        if (p.startsWith('or(')) return logica(p.slice(2), ' or ');
        const i = p.indexOf('.');
        return condicao(p.slice(0, i), p.slice(i + 1));
      })
      .join(junta) +
    ')'
  );
}
const RESERVADOS = new Set(['select', 'order', 'limit', 'offset', 'columns', 'on_conflict', 'or', 'and']);

export function montarSql(metodo, tabela, params, corpo) {
  const t = `public.${id(tabela)}`,
    onde = [];
  for (const [k, v] of params) {
    if (k === 'or') onde.push(logica(v, ' or '));
    else if (k === 'and') onde.push(logica(v, ' and '));
    else if (!RESERVADOS.has(k)) onde.push(condicao(k, v));
  }
  const w = onde.length ? ' where ' + onde.join(' and ') : '';
  const sel = params.get('select') || '*',
    cols =
      sel === '*'
        ? '*'
        : separar(sel)
            .map((c) => id(c.trim()))
            .join(',');
  if (metodo === 'GET' || metodo === 'HEAD') {
    const ord = (params.get('order') || '')
      .split(',')
      .filter(Boolean)
      .map((o) => {
        const [c, ...m] = o.split('.');
        return `${id(c)} ${m.includes('desc') ? 'desc' : 'asc'}${m.includes('nullslast') ? ' nulls last' : m.includes('nullsfirst') ? ' nulls first' : ''}`;
      })
      .join(',');
    const lim = Math.min(+(params.get('limit') ?? 1000), 1000); // o Supabase corta em 1.000 linhas
    return `select coalesce(json_agg(x),'[]')::text r, count(*) n from (select ${cols} from ${t}${w}${ord ? ' order by ' + ord : ''} limit ${lim} offset ${+(params.get('offset') || 0)}) x`;
  }
  if (metodo === 'POST') {
    const linhas = Array.isArray(corpo) ? corpo : [corpo],
      cs = [...new Set(linhas.flatMap(Object.keys))].map(id).join(',');
    return `with x as (insert into ${t} (${cs}) select ${cs} from json_populate_recordset(null::${t}, ${lit(JSON.stringify(linhas))}) returning ${cols}) select coalesce(json_agg(x),'[]')::text r, count(*) n from x`;
  }
  if (metodo === 'PATCH') {
    const cs = Object.keys(corpo)
      .map((c) => `${id(c)} = n.${id(c)}`)
      .join(', ');
    return `with x as (update ${t} set ${cs} from json_populate_record(null::${t}, ${lit(JSON.stringify(corpo))}) n${w.replace(/(\(|and |or |where |not \()"/g, `$1${t}."`)} returning ${
      cols === '*'
        ? t + '.*'
        : cols
            .split(',')
            .map((c) => t + '.' + c)
            .join(',')
    }) select coalesce(json_agg(x),'[]')::text r, count(*) n from x`;
  }
  if (metodo === 'DELETE')
    return `with x as (delete from ${t}${w} returning ${cols}) select coalesce(json_agg(x),'[]')::text r, count(*) n from x`;
}

const FUNCOES = new Map();
export async function montarRpc(banco, nome, args) {
  if (!FUNCOES.has(nome)) {
    const [r] = await banco.sql(
      `select p.proretset, t.typname, t.typtype, (select coalesce(string_agg(p.proargnames[x.o], ','), '') from unnest(p.proargtypes::oid[]) with ordinality x(tipo, o) where x.tipo in (114, 3802)) json from pg_proc p join pg_type t on t.oid=p.prorettype where p.pronamespace='public'::regnamespace and p.proname=${lit(nome)}`,
    );
    FUNCOES.set(nome, r.linhas[0] || null);
  }
  const f = FUNCOES.get(nome);
  if (!f) throw Object.assign(new Error(`Could not find the function public.${nome}`), { code: 'PGRST202' });
  const deJson = new Set(f.json.split(',')),
    a = Object.entries(args || {})
      .map(
        ([k, v]) =>
          `${id(k)} => ${deJson.has(k) ? lit(JSON.stringify(v)) : Array.isArray(v) ? lit('{' + v.map((x) => `"${String(x).replace(/(["\\])/g, '\\$1')}"`).join(',') + '}') : lit(v)}`,
      )
      .join(', ');
  if (f.typname === 'void') return `select null::text r from (select public.${id(nome)}(${a})) x`;
  if (f.proretset === 't') return `select coalesce(json_agg(x),'[]')::text r from public.${id(nome)}(${a}) x`;
  if (f.typtype === 'c') return `select row_to_json(x)::text r from public.${id(nome)}(${a}) x`;
  return `select to_json(public.${id(nome)}(${a}))::text r`;
}
export const esquecerFuncoes = () => FUNCOES.clear();

export function situacaoHttp(e, papel) {
  const c = e.code || '';
  return c === 'PGRST202'
    ? 404
    : c === '42501'
      ? papel === 'anon'
        ? 401
        : 403
      : c === '23505' || c === '23503'
        ? 409
        : c === '57014'
          ? 500
          : /^PT\d{3}$/.test(c)
            ? +c.slice(2)
            : 400;
}
