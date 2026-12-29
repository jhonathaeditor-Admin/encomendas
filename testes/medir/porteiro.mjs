// "Porteiro" automático: toca, rola e digita como uma pessoa, e conta tudo o que fez.
// O tempo humano é um MODELO (KLM, valores usuais para tela de toque); as esperas são MEDIDAS.
export const HUMANO = { tocar: 1000, rolar: 700, tecla: 350, conferir: 1350, enquadrar: 1500 };

export class Porteiro {
  constructor(pag, { ritmo = 1, topoFixo = 0, rodapeFixo = 0 } = {}) {
    Object.assign(this, { pag, ritmo, topoFixo, rodapeFixo });
    this.zerar();
  }
  zerar() {
    Object.assign(this, { toques: 0, rolagens: 0, pixels: 0, teclas: 0, humano: 0, espera: 0 });
  }
  async pausa(ms) {
    this.humano += ms;
    if (this.ritmo) await this.pag.waitForTimeout(ms * this.ritmo);
  }
  /** Ninguém toca no mesmo instante em que a tela muda sozinha, e a versão 2 ignora um toque assim (menos de 0,4 s).
   *  Por isso, mesmo sem imitar o ritmo da pessoa, espera um pouco. Isto não entra em nenhum tempo medido. */
  async conferir() {
    await this.pausa(HUMANO.conferir);
    if (!this.ritmo) await this.pag.waitForTimeout(450);
  }
  /** Espera a tela permitir a próxima ação; o tempo parado conta como espera. */
  async aguardar(fn, limite = 20000) {
    const t = performance.now();
    await this.pag.waitForFunction(fn.f || fn, fn.a, { polling: 16, timeout: limite });
    const d = performance.now() - t;
    this.espera += d;
    return d;
  }
  /** Rola até o alvo ficar inteiro na área visível, contando os gestos. */
  async alcancar(loc) {
    const area = this.pag.viewportSize();
    for (let i = 0; i < 12; i++) {
      const b = await loc.boundingBox();
      if (!b) throw new Error('alvo sem posição na tela');
      const cima = this.topoFixo,
        baixo = area.height - this.rodapeFixo;
      let d = 0;
      if (b.y < cima) d = b.y - cima - 12;
      else if (b.y + Math.min(b.height, baixo - cima) > baixo) d = b.y + Math.min(b.height, baixo - cima) - baixo + 12;
      if (Math.abs(d) < 2) return;
      const passo = Math.sign(d) * Math.min(Math.abs(d), area.height * 0.65);
      const antes = await this.pag.evaluate(() => scrollY);
      await this.pag.evaluate((y) => scrollBy(0, y), passo);
      const andou = await this.pag.evaluate(() => scrollY);
      if (andou === antes) return;
      this.rolagens++;
      this.pixels += Math.abs(andou - antes);
      await this.pausa(HUMANO.rolar);
    }
  }
  async tocar(sel, { rolar = true } = {}) {
    const loc = typeof sel === 'string' ? this.pag.locator(sel).first() : sel;
    if (rolar) await this.alcancar(loc);
    await this.pausa(HUMANO.tocar);
    this.toques++;
    const c = this.pag.context()._options?.hasTouch ?? true;
    if (c) await loc.tap({ timeout: 8000 });
    else await loc.click({ timeout: 8000 });
  }
  async digitar(sel, txt) {
    const loc = typeof sel === 'string' ? this.pag.locator(sel).first() : sel;
    await loc.focus();
    for (const ch of txt) {
      this.teclas++;
      await this.pausa(HUMANO.tecla);
      await this.pag.keyboard.type(ch);
    }
  }
  resumo() {
    return {
      toques: this.toques,
      rolagens: this.rolagens,
      pixels: Math.round(this.pixels),
      teclas: this.teclas,
      humano: Math.round(this.humano),
      espera: Math.round(this.espera),
    };
  }
}

export function estat(v) {
  const s = [...v].sort((a, b) => a - b),
    q = (p) => {
      const i = (s.length - 1) * p,
        a = Math.floor(i);
      return s[a] + (s[Math.min(a + 1, s.length - 1)] - s[a]) * (i - a);
    };
  return s.length
    ? {
        n: s.length,
        mediana: Math.round(q(0.5)),
        p95: Math.round(q(0.95)),
        min: Math.round(s[0]),
        max: Math.round(s.at(-1)),
      }
    : { n: 0 };
}
