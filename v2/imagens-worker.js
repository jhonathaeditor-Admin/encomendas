// Trabalho pesado com imagem (ler QR, reduzir e comprimir fotos) fora da tela principal, para a página não engasgar no PDA.
importScripts('libs/jsQR.js');
let guardado = null,
  guardadoDe = null,
  guardadoInteiro = false,
  recorte = null,
  vez = 0,
  nativo; // guardado = melhor quadro em que o QR do cupom apareceu: é dele que sai o comprovante
const tela = new OffscreenCanvas(1, 1),
  pincel = tela.getContext('2d', { willReadFrequently: true });

const ehCupom = (t) => /^\s*(ENC:)?[A-HJ-NP-Z2-9]{4}\s*$/i.test(t || '');
function comJsQr(img, x, y, w, h, saida) {
  const e = Math.min(1, saida / Math.max(w, h));
  tela.width = Math.round(w * e);
  tela.height = Math.round(h * e);
  pincel.drawImage(img, x, y, w, h, 0, 0, tela.width, tela.height);
  let estranho = null;
  for (let i = 0; i < 3; i++) {
    // o QR da etiqueta da transportadora pode estar do lado: apaga e procura o do cupom
    const r = jsQR(pincel.getImageData(0, 0, tela.width, tela.height).data, tela.width, tela.height, {
        inversionAttempts: 'dontInvert',
      }),
      l = r?.location;
    if (!l) return estranho;
    const q = [l.topLeftCorner, l.topRightCorner, l.bottomRightCorner, l.bottomLeftCorner];
    if (ehCupom(r.data)) return { texto: r.data, cantos: q.map((c) => ({ x: x + c.x / e, y: y + c.y / e })) };
    if (r.data) estranho = { texto: r.data, cantos: null };
    pincel.fillStyle = '#999';
    pincel.beginPath();
    q.forEach((c) => pincel.lineTo(c.x, c.y));
    pincel.closePath();
    pincel.fill();
  }
  return estranho;
}
async function comNativo(img) {
  // leitor do próprio Android, quando existe
  if (nativo === undefined) {
    nativo = null;
    try {
      if (self.BarcodeDetector && (await BarcodeDetector.getSupportedFormats()).includes('qr_code'))
        nativo = new BarcodeDetector({ formats: ['qr_code'] });
    } catch {
      /* fica com o jsQR */
    }
  }
  if (!nativo) return undefined;
  try {
    const v = await nativo.detect(img),
      r = v.find((c) => ehCupom(c.rawValue)) || v.find((c) => c.rawValue);
    return r ? { texto: r.rawValue, cantos: ehCupom(r.rawValue) ? r.cornerPoints : null } : null;
  } catch {
    nativo = null;
    return undefined;
  }
}
// No cupom impresso a linha da assinatura fica sempre a uns 2,5 "lados de QR" abaixo do topo do QR: dá para saber se ela entrou no quadro.
const ponto = (c, u, v) => ({
  x: c[0].x + u * (c[1].x - c[0].x) + v * (c[3].x - c[0].x),
  y: c[0].y + u * (c[1].y - c[0].y) + v * (c[3].y - c[0].y),
});
const cupomInteiro = (c, w, h) =>
  !!c &&
  [
    [-0.4, 2.5],
    [1.4, 2.5],
  ]
    .map((p) => ponto(c, ...p))
    .every(({ x, y }) => x >= 0 && x <= w && y >= 0 && y <= h);
/** Só o cupom, com folga dos lados: a assinatura sai maior na foto guardada. */
function soCupom(c, w, h) {
  if (!c) return null;
  const p = [
      [-1.3, -4.4],
      [2.3, -4.4],
      [2.3, 4.2],
      [-1.3, 4.2],
    ].map((q) => ponto(c, ...q)),
    x = Math.max(0, Math.min(...p.map((q) => q.x))),
    y = Math.max(0, Math.min(...p.map((q) => q.y)));
  return {
    x,
    y,
    w: Math.min(w, Math.max(...p.map((q) => q.x))) - x,
    h: Math.min(h, Math.max(...p.map((q) => q.y))) - y,
  };
}

const FAZ = {
  /** Um quadro do vídeo. Uma leitura por quadro, alternando: o meio reduzido (rápido, acha na distância normal),
   *  o quadro inteiro (cupom fora do centro) e o meio com mais detalhe (cupom longe). */
  async quadro({ img, alvo }) {
    const { width: w, height: h } = img;
    let r = await comNativo(img);
    if (r === undefined) {
      const l = Math.min(w, h) * 0.72,
        meio = [(w - l) / 2, (h - l) / 2, l, l];
      r = comJsQr(
        img,
        ...[
          [...meio, 480],
          [0, 0, w, h, 900],
          [...meio, 480],
          [...meio, 620],
        ][vez++ % 4],
      );
    }
    if (!r?.cantos) {
      img.close();
      return { texto: r?.texto || null };
    } // nada, ou um QR que não é de cupom
    const doAlvo = !alvo || r.texto.toUpperCase().includes(alvo),
      inteiro = cupomInteiro(r.cantos, w, h); // com um cupom na tela, quadro de outro cupom não entra no lugar
    if (doAlvo && (!alvo || inteiro || !guardadoInteiro || guardadoDe !== r.texto)) {
      guardado?.close();
      guardado = img;
      guardadoDe = r.texto;
      guardadoInteiro = inteiro;
      recorte = soCupom(r.cantos, w, h);
    } else img.close();
    return { texto: r.texto, inteiro };
  },
  /** Uma foto parada: tenta inteira, em outros tamanhos e em pedaços antes de desistir (rapido = só o começo). A foto fica guardada mesmo sem QR. */
  async foto({ arquivo, rapido }) {
    const img = await createImageBitmap(arquivo),
      { width: w, height: h } = img;
    let r = await comNativo(img);
    const tentar = (...a) => {
      if (!ehCupom(r?.texto)) r = comJsQr(img, ...a) || r;
    };
    for (const s of rapido ? [1100, 750] : [1100, 750, 1500, 500]) tentar(0, 0, w, h, s);
    if (!rapido)
      for (const [x, y] of [
        [0.2, 0.2],
        [0, 0],
        [0.4, 0],
        [0, 0.4],
        [0.4, 0.4],
      ])
        tentar(w * x, h * y, w * 0.6, h * 0.6, 900);
    guardado?.close();
    guardado = img;
    guardadoDe = r?.texto;
    guardadoInteiro = cupomInteiro(r?.cantos, w, h);
    recorte = null;
    return { texto: r?.texto || null, inteiro: guardadoInteiro };
  },
  /** JPEGs reduzidos de uma imagem, arquivo ou do quadro guardado. saidas: [{ lado, qualidade, base64 }] */
  async jpegs({ img, arquivo, saidas }, aoSair) {
    const f = img || (arquivo ? await createImageBitmap(arquivo) : guardado);
    if (!f) throw new Error('sem imagem');
    const r = [];
    const o = (f === guardado && recorte) || { x: 0, y: 0, w: f.width, h: f.height };
    for (const { lado, qualidade, base64 } of saidas) {
      const e = Math.min(1, lado / Math.max(o.w, o.h)),
        c = new OffscreenCanvas(Math.round(o.w * e), Math.round(o.h * e));
      c.getContext('2d').drawImage(f, o.x, o.y, o.w, o.h, 0, 0, c.width, c.height);
      const b = await c.convertToBlob({ type: 'image/jpeg', quality: qualidade });
      r.push(base64 ? new FileReaderSync().readAsDataURL(b).split(',')[1] : b);
      aoSair(r.length - 1, r.at(-1));
    }
    if (f !== guardado) f.close();
    return r;
  },
};
let fila = Promise.resolve(); // um trabalho por vez, na ordem em que chegou
onmessage = ({ data: { id, faz, ...d } }) => {
  fila = fila.then(async () => {
    try {
      postMessage({ id, r: await FAZ[faz](d, (i, v) => postMessage({ id, i, v })) });
    } catch (e) {
      postMessage({ id, erro: String(e?.message || e) });
    }
  });
};
