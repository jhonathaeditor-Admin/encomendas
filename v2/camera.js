// Câmera dentro da página (uma só, dividida entre Receber e Baixa) e pedidos ao trabalhador de imagens.
import { h } from './tela.js';

const ESPERA = 90_000; // sem uso por 90 s, desliga: poupa bateria e não fica filmando à toa
let luz = false; // a lanterna que o porteiro acendeu volta sozinha quando a câmera reabre
let fluxo = null,
  abrindo = null,
  dono = null,
  relogio = null;

function parar() {
  clearTimeout(relogio);
  fluxo?.getTracks().forEach((t) => t.stop());
  fluxo = null;
}
function abrir() {
  if (fluxo?.getVideoTracks()[0]?.readyState === 'live') return fluxo;
  return (abrindo ??= navigator.mediaDevices
    .getUserMedia({
      audio: false,
      video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } },
    })
    .then((f) => {
      fluxo = f;
      const t = f.getVideoTracks()[0],
        c = t.getCapabilities?.() || {};
      if (c.focusMode?.includes?.('continuous'))
        t.applyConstraints({ advanced: [{ focusMode: 'continuous' }] }).catch(() => {});
      if (luz && c.torch) t.applyConstraints({ advanced: [{ torch: true }] }).catch(() => {});
      return f;
    })
    .finally(() => {
      abrindo = null;
    }));
}

/** Visor de câmera de uma tela. aoMudar recebe: 'ligando' | 'ligada' | 'pausada' | 'negada' | 'indisponivel' */
export class Visor {
  static existe = () => !!(navigator.mediaDevices?.getUserMedia && window.OffscreenCanvas);
  constructor(aoMudar = () => {}) {
    this.video = h('video', { muted: true, playsInline: true, autoplay: true, 'aria-hidden': 'true' });
    this.aoMudar = aoMudar;
    this.situacao = 'desligada';
    this.quer = false;
  }
  passar(s) {
    this.situacao = s;
    this.aoMudar(s);
  }
  async ligar() {
    this.quer = true;
    dono = this;
    if (document.hidden) return;
    if (!Visor.existe()) return this.passar('indisponivel');
    if (this.situacao !== 'ligada') this.passar('ligando');
    try {
      const f = await abrir();
      if (dono !== this || !this.quer || document.hidden) {
        if (!dono || document.hidden) parar();
        return;
      }
      if (this.video.srcObject !== f) this.video.srcObject = f;
      await this.video.play().catch(() => {});
      this.mexeu();
      this.passar('ligada');
    } catch (e) {
      if (dono === this) this.passar(e?.name === 'NotAllowedError' ? 'negada' : 'indisponivel');
    }
  }
  /** Marca uso: adia o desligamento automático. */
  mexeu() {
    clearTimeout(relogio);
    relogio = setTimeout(() => {
      if (dono !== this) return;
      parar();
      this.video.srcObject = null;
      this.passar('pausada');
    }, ESPERA);
  }
  desligar() {
    this.quer = false;
    if (dono !== this) return;
    dono = null;
    clearTimeout(relogio);
    setTimeout(() => {
      if (!dono) parar();
    }, 800);
    this.video.srcObject = null;
    this.situacao = 'desligada';
  }
  get pronta() {
    return this.situacao === 'ligada' && this.video.readyState >= 2 && this.video.videoWidth > 0;
  }
  temLanterna() {
    return !!fluxo?.getVideoTracks()[0]?.getCapabilities?.().torch;
  }
  get luz() {
    return luz;
  }
  async lanterna(acesa) {
    try {
      await fluxo.getVideoTracks()[0].applyConstraints({ advanced: [{ torch: acesa }] });
      luz = acesa;
    } catch {
      luz = false;
    }
  }
  /** O que a câmera mostra agora, pronto para ir ao trabalhador. O visor é mais baixo que o quadro da câmera:
   *  com soVisivel vai só a parte que aparece na tela, para a leitura não pegar a etiqueta da caixa ao lado. */
  quadro({ soVisivel = false } = {}) {
    const v = this.video,
      { videoWidth: vw, videoHeight: vh, clientWidth: cw, clientHeight: ch } = v,
      z = soVisivel && cw && ch ? Math.max(cw / vw, ch / vh) : 0, // o mesmo cálculo de object-fit: cover
      w = z ? cw / z : vw,
      a = z ? ch / z : vh,
      e = Math.min(1, 1920 / Math.max(w, a)),
      c = new OffscreenCanvas(Math.round(w * e), Math.round(a * e));
    c.getContext('2d').drawImage(v, (vw - w) / 2, (vh - a) / 2, w, a, 0, 0, c.width, c.height);
    return c.transferToImageBitmap();
  }
}
document.addEventListener('visibilitychange', () => {
  if (!dono) return; // tela apagada ou outro aplicativo na frente: solta a câmera; ao voltar, religa sozinha
  if (document.hidden) {
    parar();
    dono.video.srcObject = null;
    if (dono.situacao === 'ligada') dono.situacao = 'desligada';
  } else if (dono.quer && dono.situacao !== 'pausada') dono.ligar();
});

// ---------- trabalhador de imagens ----------
let trab = null,
  n = 0;
const esperando = new Map();
function pedir(faz, d, levar = [], aoSair) {
  if (!trab) {
    trab = new Worker(new URL('imagens-worker.js', import.meta.url));
    const soltar = () => {
      for (const [, erro] of esperando.values()) erro(new Error('leitor de imagens parou'));
      esperando.clear();
      trab = null;
    };
    trab.onmessage = ({ data: { id, r, erro, i, v } }) => {
      const p = esperando.get(id);
      if (i !== undefined) return p?.[2]?.(i, v); // uma das saídas já está pronta
      esperando.delete(id);
      if (erro) p?.[1](new Error(erro));
      else p?.[0](r);
    };
    trab.onerror = soltar;
  }
  return new Promise((ok, erro) => {
    esperando.set(++n, [ok, erro, aoSair]);
    trab.postMessage({ id: n, faz, ...d }, levar);
  });
}
export const aquecer = () => {
  if (window.OffscreenCanvas) pedir('jpegs', { saidas: [] }).catch(() => {});
};
/** JPEGs de um quadro da câmera, de um arquivo ou (sem nenhum dos dois) do último quadro em que apareceu QR. aoSair(i, jpeg) avisa a cada um que fica pronto. */
export const jpegs = ({ img, arquivo } = {}, saidas, aoSair) =>
  pedir('jpegs', { img, arquivo, saidas }, img ? [img] : [], aoSair);
/** Procura o QR numa foto parada (arquivo ou quadro da câmera) e a deixa guardada para jpegs(). */
export const qrDaFoto = (arquivo, rapido = false) =>
  pedir('foto', { arquivo, rapido }, arquivo instanceof ImageBitmap ? [arquivo] : []);
export const GUARDAR = { lado: 800, qualidade: 0.8 },
  PARA_IA = { lado: 1100, qualidade: 0.75, base64: true }; // as mesmas medidas da página atual

/** Lê continuamente o que passa no visor: aoQuadro({ texto, inteiro }), com texto nulo quando não há QR. alvo() = código do cupom que está na tela. */
export class LeitorQr {
  constructor(visor, aoQuadro, alvo = () => null) {
    Object.assign(this, { visor, aoQuadro, alvo, ligado: false });
  }
  ligar() {
    if (!this.ligado) {
      this.ligado = true;
      this.rodar();
    }
  }
  desligar() {
    this.ligado = false;
  }
  async rodar() {
    while (this.ligado) {
      const t = performance.now();
      if (this.visor.pronta) {
        const img = this.visor.quadro(),
          r = await pedir('quadro', { img, alvo: this.alvo() }, [img]).catch(() => null);
        if (!this.ligado) return;
        if (r) this.aoQuadro(r);
      }
      await new Promise((ok) => setTimeout(ok, Math.max(20, 100 - (performance.now() - t)))); // até ~10 leituras por segundo
    }
  }
}
