// Apoio dos testes de tela: abre a versão 2 como o porteiro abriria, no simulador, e confere o que ficou gravado no banco.
// Cada arquivo de teste usa a própria cópia do banco (criada na hora a partir de MODELO), então podem rodar ao mesmo tempo.
import { execFileSync } from 'node:child_process';
import { iniciar, abrirNavegador, novaPagina, SITE, PDA, PC, REDES } from '../navegador.mjs';
import { instalarCamera, fotografarCupons } from '../medir/camera.mjs';
import { montarLote, fotoEtiqueta } from '../medir/cenario.mjs';
export { PDA, PC, REDES, SITE };
const psql = (...c) =>
  execFileSync(
    'psql',
    [
      '-h',
      '127.0.0.1',
      '-p',
      process.env.PG_PORTA || '54329',
      '-U',
      'postgres',
      '-d',
      'postgres',
      '-q',
      '-X',
      '-v',
      'ON_ERROR_STOP=1',
      ...c.flatMap((x) => ['-c', x]),
    ],
    { stdio: ['ignore', 'ignore', 'pipe'] },
  );

export async function montar(nome, { modelo = process.env.MODELO || 'depois' } = {}) {
  const banco = 't_' + nome + (process.env.SUFIXO || ''); // SUFIXO: rodar o mesmo arquivo duas vezes ao mesmo tempo
  psql(`drop database if exists ${banco} with (force)`, `create database ${banco} template ${modelo}`);
  const sim = await iniciar({ banco }),
    nav = await abrirNavegador(sim);
  sim.cfg.tempos = false;
  const contextos = [];
  await sim
    .sql(`create or replace function central.hora() returns int language sql stable as $$ select 10 $$; select 1`)
    .catch(() => {}); // os testes valem a qualquer hora do dia (sem a migração, a função não existe)
  /** Um aparelho novo, já dentro da Central. */
  async function aparelho({
    quem = 'portaria',
    perfil = PDA,
    rede = null,
    tela = 'inicio',
    cpu = 1,
    toqueDuplo = false,
    endereco = `https://${SITE}/encomendas/v2/`,
  } = {}) {
    const ctx = await nav.newContext({
      viewport: perfil.viewport,
      isMobile: perfil.isMobile,
      hasTouch: perfil.hasTouch,
      userAgent: perfil.userAgent,
      ignoreHTTPSErrors: true,
      locale: 'pt-BR',
      timezoneId: 'America/Sao_Paulo',
      permissions: ['camera'],
      acceptDownloads: true,
    });
    contextos.push(ctx);
    await instalarCamera(ctx);
    // o robô toca mais rápido que uma pessoa; sem isto, dois botões tocados em seguida no mesmo lugar contariam como toque duplo
    if (!toqueDuplo)
      await ctx.addInitScript(() => {
        const vistos = new WeakMap();
        let n = 0;
        Object.defineProperty(Event.prototype, 'timeStamp', {
          configurable: true,
          get() {
            if (!vistos.has(this)) vistos.set(this, performance.now() + ++n * 1000);
            return vistos.get(this);
          },
        });
      });
    const p = await novaPagina(nav, { contexto: ctx, rede, aparelho: { ...perfil, cpu } });
    p.setDefaultTimeout(9000);
    p.recados = [];
    p.on('console', (m) => {
      if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) p.recados.push(m.text());
    });
    await p.goto(endereco);
    if (quem) {
      await entrar(p, quem);
      if (tela !== 'inicio') await ir(p, tela);
    }
    return p;
  }
  async function entrar(p, quem) {
    await p.fill('#email', quem + '@teste.local');
    await p.fill('#senha', 'teste123');
    await p.press('#senha', 'Enter');
    await pronta(p);
  }
  const pronta = (p) =>
    p.waitForFunction(
      () =>
        document.querySelector('#situacao')?.textContent === 'Conectado' && document.querySelector('#entrada').hidden,
    );
  const ir = (p, tela) =>
    p.evaluate((t) => {
      location.hash = t;
    }, tela);
  let bytes;
  const fotoDaEtiqueta = async () => (bytes ??= await fotoEtiqueta(nav, 1080, 1440));
  let etiqueta;
  const segurarEtiqueta = async (p) => {
    etiqueta ??= 'data:image/jpeg;base64,' + (await fotoDaEtiqueta()).toString('base64');
    await p.evaluate((u) => __mostrar(u), etiqueta);
    await sim.espera(200); // a pessoa só fotografa depois de ver a etiqueta na tela
  };
  /** Fotografa uma etiqueta; `ia` é o que a leitura devolve. */
  async function fotografar(p, ia, { esperar = true } = {}) {
    sim.cfg.ia.push(ia.erro || ia.ms ? ia : { dados: ia });
    await segurarEtiqueta(p);
    await p.locator('#tela-receber .disparo').click();
    if (esperar)
      await p.waitForFunction(() => {
        const s = document.querySelector('#tela-receber .leitura .selo');
        return s && !/Lendo/.test(s.textContent);
      });
  }
  /** Confirma e devolve o código da encomenda que acabou de ser registrada (o que aparece na faixa verde). */
  const naFaixa = (p) =>
    p.evaluate(() => {
      const f = document.querySelector('#tela-receber .faixa');
      return f && !f.hidden ? f.querySelector('b').textContent.trim().slice(-4) : '';
    });
  const confirmar = async (p, botao = p.locator('#tela-receber .barra .acao.grande')) => {
    const antes = await naFaixa(p);
    await botao.click();
    return registrada(p, antes);
  };
  const registrada = async (p, antes = '') => {
    let c;
    await ate(async () => (c = await naFaixa(p)) && c !== antes, 20000);
    return c;
  };
  /** Volta a tela Receber para o começo, mesmo que o teste anterior tenha parado no meio. */
  const limpo = async (p) => {
    sim.cfg.falhas = [];
    sim.cfg.ia = [];
    if (
      !(await p.locator('#tela-receber .disparo').isVisible()) ||
      (await p.locator('#tela-receber .escolhido').count())
    ) {
      await p.reload();
      await pronta(p);
      await ir(p, 'receber');
      await p.locator('#tela-receber .disparo').waitFor();
    }
  };
  let cupons;
  const paginaAtual = async () => {
    if (!cupons) {
      cupons = await novaPagina(nav, { rede: null });
      await cupons.goto(`https://${SITE}/encomendas/`);
      await cupons.waitForFunction(() => typeof montarCupomImagem === 'function' && typeof qrcode !== 'undefined');
    }
    return cupons;
  };
  /** Fotos de cupons assinados, desenhados pela página atual. opcoes.codigo troca o código impresso. */
  const fotosDosCupons = async (ids, { codigo, ...opcoes } = {}) => {
    const L = await sim.sql(
      `select row_to_json(e)::text e, row_to_json(m)::text m from unnest('{${ids}}'::uuid[]) with ordinality u(id, o) join encomendas e on e.id=u.id join moradores m on m.id=e.morador_id order by o`,
    );
    return fotografarCupons(
      await paginaAtual(),
      L.map((x) => ({ e: { ...JSON.parse(x.e), ...(codigo ? { codigo_retirada: codigo } : {}) }, m: JSON.parse(x.m) })),
      opcoes,
    );
  };
  /** Foto de um QR qualquer, como o da etiqueta da transportadora. */
  const fotoDeQr = async (texto) =>
    (await paginaAtual()).evaluate((t) => {
      const q = qrcode(0, 'M');
      q.addData(t);
      q.make();
      const n = q.getModuleCount(),
        l = 12,
        c = document.createElement('canvas');
      c.width = c.height = n * l + 160;
      const x = c.getContext('2d');
      x.fillStyle = '#fff';
      x.fillRect(0, 0, c.width, c.height);
      x.fillStyle = '#000';
      for (let i = 0; i < n; i++)
        for (let k = 0; k < n; k++) if (q.isDark(i, k)) x.fillRect(80 + k * l, 80 + i * l, l, l);
      return c.toDataURL('image/jpeg', 0.9);
    }, texto);
  const arquivoDe = (url) => ({
    name: 'cupom.jpg',
    mimeType: 'image/jpeg',
    buffer: Buffer.from(url.split(',')[1], 'base64'),
  });
  const mostrarFoto = (p, u) => p.evaluate((x) => __mostrar(x), u);
  const pendentes = (n, extra = '') =>
      sim.sql(
        `select e.id, e.codigo_retirada codigo, m.nome, m.apartamento, m.bloco, e.morador_id from encomendas e join moradores m on m.id=e.morador_id where e.status<>'retirada' and m.ativo ${extra} order by md5(e.id::text) limit ${n}`,
      ),
    uma = async (s) => (await sim.sql(s))[0],
    valor = async (s) => Object.values((await uma(s)) || {})[0];
  const ate = async (f, limite = 9000) => {
    const t = Date.now();
    for (;;) {
      const v = await f();
      if (v) return v;
      if (Date.now() - t > limite) throw new Error('não aconteceu a tempo: ' + f);
      await sim.espera(60);
    }
  };
  const numero = async (q) => +(await valor(q));
  async function fechar() {
    for (const c of contextos) await c.close().catch(() => {});
    await nav.close();
    sim.fechar();
    await sim.espera(150);
    psql(`drop database if exists ${banco} with (force)`);
    setTimeout(() => process.exit(), 100);
  }
  return {
    sim,
    nav,
    aparelho,
    entrar,
    pronta,
    ir,
    fotografar,
    confirmar,
    registrada,
    naFaixa,
    limpo,
    segurarEtiqueta,
    fotoDaEtiqueta,
    paginaAtual,
    fotosDosCupons,
    fotoDeQr,
    arquivoDe,
    mostrarFoto,
    pendentes,
    uma,
    valor,
    numero,
    ate,
    lote: () => montarLote(sim),
    fechar,
  };
}
export const semErros = (assert, ...paginas) => {
  for (const p of paginas) {
    assert.deepEqual(p.erros, [], 'erro na página');
    assert.deepEqual(
      p.recados.filter((x) => !/net::ERR|Failed to fetch/.test(x)),
      [],
      'erro no console',
    );
  }
};
