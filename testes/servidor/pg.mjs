// Cliente mínimo de Postgres (protocolo 3, consulta simples), só para o ambiente de teste local.
// Evita depender de pacotes externos. Não use em produção.
import net from 'node:net';

export const lit = (v) =>
  v === null || v === undefined
    ? 'null'
    : typeof v === 'number' || typeof v === 'boolean'
      ? `'${v}'`
      : `'${String(typeof v === 'object' ? JSON.stringify(v) : v).replace(/'/g, "''")}'`;
export const id = (n) => `"${String(n).replace(/"/g, '""')}"`;

class Conexao {
  constructor(o) {
    this.o = o;
    this.fila = [];
    this.buf = Buffer.alloc(0);
    this.pronta = this.abrir();
  }
  abrir() {
    return new Promise((ok, erro) => {
      this.s = net.connect({ host: this.o.host, port: this.o.porta, noDelay: true });
      this.s.on('error', (e) => {
        erro(e);
        this.atual?.erro(e);
      });
      this.s.on('connect', () => {
        const p = Buffer.from(`user\0${this.o.usuario}\0database\0${this.o.banco}\0\0`);
        const h = Buffer.alloc(8);
        h.writeInt32BE(p.length + 8, 0);
        h.writeInt32BE(196608, 4);
        this.s.write(Buffer.concat([h, p]));
      });
      this.atual = { ok, erro, resultados: [] };
      this.s.on('data', (d) => this.ler(d));
    });
  }
  ler(d) {
    this.buf = this.buf.length ? Buffer.concat([this.buf, d]) : d;
    while (this.buf.length >= 5) {
      const n = this.buf.readInt32BE(1) + 1;
      if (this.buf.length < n) return;
      const t = String.fromCharCode(this.buf[0]),
        m = this.buf.subarray(5, n);
      this.buf = this.buf.subarray(n);
      this.msg(t, m);
    }
  }
  msg(t, m) {
    const a = this.atual;
    if (!a) return;
    if (t === 'T') {
      const nomes = [];
      let p = 2;
      for (let i = m.readInt16BE(0); i > 0; i--) {
        const f = m.indexOf(0, p);
        nomes.push(m.toString('utf8', p, f));
        p = f + 19;
      }
      a.linhas = [];
      a.nomes = nomes;
    } else if (t === 'D') {
      const l = {};
      let p = 2;
      for (const nome of a.nomes) {
        const n = m.readInt32BE(p);
        p += 4;
        l[nome] = n < 0 ? null : m.toString('utf8', p, p + n);
        if (n > 0) p += n;
      }
      a.linhas.push(l);
    } else if (t === 'C') {
      const c = m.toString('utf8', 0, m.length - 1);
      a.resultados.push({ comando: c, total: +(c.match(/(\d+)$/)?.[1] ?? 0), linhas: a.linhas || [] });
      a.linhas = null;
    } else if (t === 'E') {
      const e = {};
      let p = 0;
      while (m[p]) {
        const f = m.indexOf(0, p + 1);
        e[String.fromCharCode(m[p])] = m.toString('utf8', p + 1, f);
        p = f + 1;
      }
      a.falha = Object.assign(new Error(e.M), { code: e.C, details: e.D ?? null, hint: e.H ?? null });
    } else if (t === 'Z') {
      this.estado = String.fromCharCode(m[0]);
      this.atual = null;
      if (a.falha) a.erro(a.falha);
      else a.ok(a.resultados);
    }
  }
  mandar(sql) {
    return new Promise((ok, erro) => {
      this.atual = { ok, erro, resultados: [] };
      const p = Buffer.from(sql + '\0');
      const h = Buffer.alloc(5);
      h[0] = 81;
      h.writeInt32BE(p.length + 4, 1);
      this.s.write(Buffer.concat([h, p]));
    });
  }
}

export class Banco {
  constructor({
    host = '127.0.0.1',
    porta = +(process.env.PG_PORTA || 54329),
    usuario = 'postgres',
    banco = 'central',
    conexoes = 8,
  } = {}) {
    this.livres = [];
    this.espera = [];
    this.todas = Array.from({ length: conexoes }, () => new Conexao({ host, porta, usuario, banco }));
    this.pronto = Promise.all(this.todas.map((c) => c.pronta.then(() => this.livres.push(c))));
  }
  async usar(fn) {
    const c = this.livres.pop() || (await new Promise((r) => this.espera.push(r)));
    try {
      return await fn(c);
    } finally {
      const p = this.espera.shift();
      if (p) p(c);
      else this.livres.push(c);
    }
  }
  sql(texto) {
    return this.usar((c) => c.mandar(texto));
  }
  /** Roda os comandos numa transação, com o papel e a identidade do usuário (as regras de acesso valem de verdade). */
  comoUsuario({ papel, claims }, comandos) {
    return this.usar(async (c) => {
      const cab = `begin; select set_config('request.jwt.claims', ${lit(JSON.stringify(claims || {}))}, true); set local role ${papel};`;
      try {
        const r = await c.mandar(`${cab} ${comandos}; commit`);
        return r.slice(3, -1);
      } catch (e) {
        if (c.estado !== 'I') await c.mandar('rollback');
        throw e;
      }
    });
  }
  fechar() {
    for (const c of this.todas) c.s.destroy();
  }
}
