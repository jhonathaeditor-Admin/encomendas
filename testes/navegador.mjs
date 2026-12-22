// Abre as páginas num Chromium isolado: todo endereço da internet é desviado para o simulador local.
import http from 'node:http';
import net from 'node:net';
import { createRequire } from 'node:module';
import { iniciar, SITE } from './servidor/servidor.mjs';
const { chromium } = createRequire(import.meta.url)('playwright');
export { SITE };

// Perfis de aparelho. O PDA real é Android 11, tela pequena e processador lento; a CPU 6x mais lenta é uma aproximação.
export const PDA = {
  viewport: { width: 360, height: 592 },
  isMobile: true,
  hasTouch: true,
  cpu: 6,
  userAgent:
    'Mozilla/5.0 (Linux; Android 11; Q2I) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/101.0.0.0 Mobile Safari/537.36',
};
export const PC = { viewport: { width: 1366, height: 700 }, isMobile: false, hasTouch: false, cpu: 1 };
// Redes: ida e volta (ms) e velocidade (kbit/s)
export const REDES = { normal: { latency: 60, down: 10000, up: 4000 }, lenta: { latency: 400, down: 700, up: 300 } };

export async function abrirNavegador(sim, { visivel = false } = {}) {
  // Túnel local: qualquer endereço que a página peça cai no simulador; nada sai para a internet.
  const tunel = http.createServer((q, r) => {
    r.statusCode = 502;
    r.end();
  });
  tunel.on('connect', (q, s, cab) => {
    const d = net.connect(sim.porta, '127.0.0.1', () => {
      s.write('HTTP/1.1 200 OK\r\n\r\n');
      if (cab.length) d.write(cab);
      d.pipe(s);
      s.pipe(d);
    });
    d.setNoDelay(true);
    s.setNoDelay(true);
    const fim = () => {
      d.destroy();
      s.destroy();
    };
    d.on('error', fim);
    s.on('error', fim);
  });
  await new Promise((r) => tunel.listen(0, '127.0.0.1', r));
  const nav = await chromium.launch({
    headless: !visivel,
    proxy: { server: `http://127.0.0.1:${tunel.address().port}`, bypass: '<-loopback>' },
    args: [
      '--ignore-certificate-errors',
      '--use-fake-ui-for-media-stream',
      '--use-fake-device-for-media-stream',
      '--autoplay-policy=no-user-gesture-required',
    ],
  });
  nav.on('disconnected', () => tunel.close());
  return nav;
}
export async function novaPagina(nav, { aparelho = PDA, rede = REDES.normal, escala = 1, contexto, estado } = {}) {
  // estado = sessão guardada (abre já com login e sem nada em cache)
  const ctx =
    contexto ||
    (await nav.newContext({
      viewport: aparelho.viewport,
      isMobile: aparelho.isMobile,
      hasTouch: aparelho.hasTouch,
      userAgent: aparelho.userAgent,
      deviceScaleFactor: escala,
      ignoreHTTPSErrors: true,
      locale: 'pt-BR',
      timezoneId: 'America/Sao_Paulo',
      permissions: ['camera'],
      storageState: estado,
    }));
  const pag = await ctx.newPage(),
    cdp = await ctx.newCDPSession(pag);
  await cdp.send('Network.enable');
  if (rede)
    await cdp.send('Network.emulateNetworkConditions', {
      offline: false,
      latency: rede.latency,
      downloadThroughput: rede.down * 125,
      uploadThroughput: rede.up * 125,
    });
  if (aparelho.cpu > 1) await cdp.send('Emulation.setCPUThrottlingRate', { rate: aparelho.cpu });
  await cdp.send('Page.enable');
  pag.impressoes = [];
  const anotar = (url) => {
    // o navegador avisa duas vezes de cada impressão (agendada e pedida): conta uma
    const ultima = pag.impressoes.at(-1);
    if (url.startsWith('intent:') && !(ultima?.url === url && Date.now() - ultima.em < 250))
      pag.impressoes.push({ url, em: Date.now() });
  };
  cdp.on('Page.frameRequestedNavigation', (e) => anotar(e.url));
  cdp.on('Page.frameScheduledNavigation', (e) => anotar(e.url));
  pag.erros = [];
  pag.on('pageerror', (e) => pag.erros.push(e.message));
  pag.cdp = cdp;
  pag.dialogos = [];
  return pag;
}
export { iniciar };
