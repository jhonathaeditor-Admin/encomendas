// Cupom de 58 mm: o mesmo desenho da página atual, impresso como imagem pelo aplicativo RawBT.
import { dataHora, android } from './tela.js';
const L = 384,
  UTIL = L - 32; // 384 pontos = 58 mm
const semAcento = (t) =>
  String(t ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^\x20-\x7E]/g, '');

let qr;
const biblioteca = () =>
  (qr ??= import('./libs/qrcode.js')
    .then((m) => m.default)
    .catch((e) => {
      qr = null;
      throw e;
    }));
/** Desenha um cupom de mentira com a tela parada: o primeiro de verdade sai tão rápido quanto os outros. */
let quente = false;
export const aquecerCupom = () => {
  if (quente || !android) return;
  quente = true;
  const folga = window.requestIdleCallback || ((f) => setTimeout(f, 1200));
  folga(() =>
    desenharCupom({ apartamento: '101', bloco: '01', nome: 'Teste', codigo: 'TESTE', recebida_em: new Date() })
      .then(paraImpressora)
      .catch(() => {
        quente = false;
      }),
  );
};

function desenharQr(ctx, criar, texto, x, y, lado) {
  const q = criar(0, 'M');
  q.addData(texto);
  q.make();
  const n = q.getModuleCount(),
    c = lado / n;
  for (let l = 0; l < n; l++)
    for (let k = 0; k < n; k++)
      if (q.isDark(l, k)) ctx.fillRect(Math.floor(x + k * c), Math.floor(y + l * c), Math.ceil(c), Math.ceil(c));
}
/** Quebra em até duas linhas quando diminuir a letra não basta. */
function emLinhas(ctx, t, max) {
  if (ctx.measureText(t).width <= max || !t.includes(' ')) return [t];
  const p = t.split(' ');
  let i = p.length - 1;
  while (i > 1 && ctx.measureText(p.slice(0, i).join(' ')).width > max) i--;
  return [p.slice(0, i).join(' '), p.slice(i).join(' ')];
}

export async function desenharCupom(e) {
  const criar = await biblioteca(),
    c = document.createElement('canvas');
  c.width = L;
  c.height = 1100;
  const x = c.getContext('2d', { willReadFrequently: true });
  let y = 16;
  x.fillStyle = '#fff';
  x.fillRect(0, 0, L, c.height);
  x.fillStyle = '#000';
  x.textBaseline = 'top';
  const fonte = (n, forte) => {
    x.font = (forte ? 'bold ' : '') + n + 'px sans-serif';
  };
  const texto = (t, n, forte, passo, { centro = true, minimo = n } = {}) => {
    // texto comprido diminui em vez de sair cortado
    let k = n;
    fonte(k, forte);
    while (k > minimo && x.measureText(t).width > UTIL) fonte(--k, forte);
    x.textAlign = centro ? 'center' : 'left';
    const linhas = emLinhas(x, t, UTIL);
    linhas.forEach((l, i) => x.fillText(l, centro ? L / 2 : 16, y + (n - k) / 2 + i * (k + 4), UTIL));
    y += passo + (linhas.length - 1) * (k + 4);
  };
  const divisoria = () => {
    y += 6;
    x.fillRect(16, y, UTIL, 2);
    y += 16;
  };
  texto('SPAZIO MONTERO', 30, true, 36);
  texto('Portaria - Encomenda', 22, false, 30);
  divisoria();
  texto('APARTAMENTO', 22, false, 30);
  texto(semAcento(e.apartamento || '?'), 150, true, 158, { minimo: 60 });
  if (e.bloco) texto('BLOCO ' + semAcento(e.bloco), 50, true, 58, { minimo: 26 });
  y += 4;
  texto('Morador', 20, false, 26);
  texto(semAcento(e.nome), 26, true, 34, { minimo: 20 });
  divisoria();
  texto('CODIGO DE RETIRADA', 22, false, 30);
  texto(semAcento(e.codigo), 60, true, 70);
  desenharQr(x, criar, 'ENC:' + semAcento(e.codigo), (L - 150) / 2, y, 150);
  y += 160;
  divisoria();
  const linha = (t) => texto(t, 20, false, 26, { centro: false, minimo: 14 });
  if (e.transportadora) linha('Transportadora: ' + semAcento(e.transportadora));
  if (e.rastreio) linha('Rastreio: ' + semAcento(e.rastreio));
  linha('Recebido: ' + dataHora(e.recebida_em));
  divisoria();
  texto('Assinatura de quem retirou:', 20, false, 110, { centro: false });
  x.fillRect(16, y, UTIL, 2);
  y += 12;
  texto('(nome / apartamento)', 16, false, 40, { centro: false });
  const f = document.createElement('canvas');
  f.width = L;
  f.height = y + 8;
  f.getContext('2d', { willReadFrequently: true }).drawImage(c, 0, 0);
  return f;
}

/** Imagem em preto e branco no comando GS v 0: o RawBT imprime ponto a ponto, sem esticar. */
export function paraImpressora(tela) {
  const { width: w, height: a } = tela,
    passo = Math.ceil(w / 8),
    p = tela.getContext('2d').getImageData(0, 0, w, a).data,
    b = new Uint8Array(10 + passo * a + 3);
  b.set([0x1b, 0x40, 0x1d, 0x76, 0x30, 0, passo & 255, passo >> 8, a & 255, a >> 8]);
  b.fill(10, 10 + passo * a);
  for (let l = 0; l < a; l++)
    for (let c = 0; c < w; c++) {
      const i = (l * w + c) * 4;
      if (p[i + 3] > 128 && 0.299 * p[i] + 0.587 * p[i + 1] + 0.114 * p[i + 2] < 128)
        b[10 + l * passo + (c >> 3)] |= 0x80 >> (c & 7);
    }
  let s = '';
  for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode.apply(null, b.subarray(i, i + 8192));
  return btoa(s);
}

export const imprimeAqui = android; // só o PDA tem o RawBT; no computador o cupom não sai e por isso não é marcado como impresso
/** O Android só deixa a página abrir outro aplicativo por alguns segundos depois de um toque. */
export const aindaPodeAbrir = () => navigator.userActivation?.isActive ?? true;
export async function imprimir(e) {
  const dados = paraImpressora(await desenharCupom(e));
  location.href = `intent:base64,${dados}#Intent;scheme=rawbt;package=ru.a402d.rawbtprinter;end;`;
}
