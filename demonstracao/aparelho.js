// Roda antes da versão 2, dentro do aparelho da demonstração. Troca a rede, a câmera e as gavetas do navegador pelas de mentira,
// para a demonstração nunca tocar no login, nas fotos ou na fila da Central de verdade que estejam neste mesmo navegador.
'use strict';
(() => {
  const D = parent.DEMO,
    pda = D.cfg.aparelho === 'pda',
    cameraReal = navigator.mediaDevices,
    trocar = (o, nome, value) => Object.defineProperty(o, nome, { configurable: true, value }),
    dormir = (ms) => new Promise((r) => setTimeout(r, ms));

  // ---------- aparelho ----------
  if (pda) {
    trocar(
      navigator,
      'userAgent',
      'Mozilla/5.0 (Linux; Android 11; Q2I) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/101.0.0.0 Mobile Safari/537.36',
    );
    const perguntar = matchMedia.bind(window);
    window.matchMedia = (q) => (q === '(pointer: coarse)' ? { matches: true } : perguntar(q));
    // no Android a barra de rolagem não ocupa espaço; no computador ela apertaria a tela
    const semBarra = document.createElement('style');
    semBarra.textContent = 'html { scrollbar-width: none; } html::-webkit-scrollbar { display: none; }';
    document.head.append(semBarra);
  }

  // ---------- gavetas só da demonstração ----------
  const sessao = { access_token: 'x', refresh_token: 'x', expires_at: 4e9, user: { id: 'demonstracao' } },
    gaveta = new Map([['sb-demonstracao-auth-token', JSON.stringify(sessao)]]);
  trocar(window, 'localStorage', {
    getItem: (k) => gaveta.get(k) ?? null,
    setItem: (k, v) => gaveta.set(k, String(v)),
    removeItem: (k) => gaveta.delete(k),
  });
  const base = window.indexedDB;
  trocar(window, 'indexedDB', { open: (nome, versao) => base.open('demonstracao-' + nome, versao) });
  trocar(navigator, 'locks', undefined);

  // ---------- rede ----------
  const buscar = window.fetch.bind(window);
  window.fetch = (u, o) => (String(u).startsWith(D.ENDERECO) ? D.pedir(String(u), o) : buscar(u, o));

  // ---------- desenhos que a câmera mostra ----------
  const folha = (l, a) => {
    const c = document.createElement('canvas');
    c.width = l;
    c.height = a;
    return [c, c.getContext('2d')];
  };
  function etiqueta(d) {
    const [c, x] = folha(1000, 1300),
      v = d.borrada || d;
    x.fillStyle = '#c69a63';
    x.fillRect(0, 0, 1000, 1300);
    x.fillStyle = '#b98c55';
    for (let i = 0; i < 26; i++) x.fillRect(0, i * 52, 1000, 3);
    x.fillStyle = '#e2c79c';
    x.fillRect(430, 0, 140, 1300);
    x.save();
    x.translate(500, 650);
    x.rotate(-0.02);
    if (d.borrada) x.filter = 'blur(13px)';
    x.fillStyle = '#fff';
    x.fillRect(-420, -480, 840, 960);
    x.fillStyle = '#111';
    x.fillRect(-420, -480, 840, 130);
    x.fillStyle = '#fff';
    x.font = 'bold 64px sans-serif';
    x.textBaseline = 'middle';
    x.fillText(v.transportadora || 'Transportadora', -385, -412);
    x.fillStyle = '#111';
    x.font = '30px sans-serif';
    x.fillText('DESTINATÁRIO', -385, -290);
    let n = 56;
    do x.font = `bold ${n--}px sans-serif`;
    while (x.measureText(v.nome).width > 770);
    x.fillText(v.nome, -385, -225);
    x.font = 'bold 60px sans-serif';
    x.fillText(`Apto ${v.apartamento}${v.bloco ? '  Bl ' + v.bloco : ''}`, -385, -135);
    x.font = '32px sans-serif';
    x.fillText('Condomínio Spazio Montero', -385, -65);
    x.fillText('Rua Exemplo, 100, Cidade Fictícia', -385, -20);
    let b = -385;
    for (let i = 0; b < 370; i++) {
      const w = 4 + ((v.rastreio.charCodeAt(i % v.rastreio.length) * (i + 3)) % 11);
      if (i % 2 === 0) x.fillRect(b, 60, w, 220);
      b += w + 2;
    }
    x.font = '40px monospace';
    x.fillText(v.rastreio, -385, 325);
    x.font = '26px sans-serif';
    x.fillText('Etiqueta fictícia da demonstração', -385, 420);
    x.restore();
    return c;
  }
  async function cupomAssinado(e) {
    const { desenharCupom } = await import('./cupom.js'),
      papel = await desenharCupom(e),
      [c, x] = folha(papel.width + 24, papel.height + 24);
    x.fillStyle = '#f7f7f4';
    x.fillRect(0, 0, c.width, c.height);
    x.drawImage(papel, 12, 12);
    x.strokeStyle = '#1b2a6b';
    x.lineWidth = 3;
    x.beginPath();
    for (let i = 0; i < 30; i++)
      x[i ? 'lineTo' : 'moveTo'](70 + i * 9, papel.height - 78 + Math.sin(i * 1.7 + e.codigo.charCodeAt(0)) * 20);
    x.stroke();
    return c;
  }
  async function qrQualquer(texto) {
    const { default: criar } = await import('../v2/libs/qrcode.js'),
      q = criar(0, 'M');
    q.addData(texto);
    q.make();
    const n = q.getModuleCount(),
      [c, x] = folha(n * 14 + 160, n * 14 + 300);
    x.fillStyle = '#fff';
    x.fillRect(0, 0, c.width, c.height);
    x.fillStyle = '#111';
    x.font = 'bold 40px sans-serif';
    x.fillText('Transportadora', 80, 80);
    for (let l = 0; l < n; l++)
      for (let k = 0; k < n; k++) if (q.isDark(l, k)) x.fillRect(80 + k * 14, 130 + l * 14, 14, 14);
    return c;
  }
  const desenhar = (c) =>
    c.tipo === 'etiqueta'
      ? etiqueta(c.dados)
      : c.tipo === 'cupom'
        ? cupomAssinado(c.encomenda)
        : c.tipo === 'qr'
          ? qrQualquer(c.texto)
          : null;
  /** Fotos de registros antigos: desenhadas na hora em que alguém pede para ver. */
  D.desenharFotoAntiga(async (arq) => {
    const e = D.encomendaDaFoto(arq);
    if (!e) return new Blob([]);
    const c = /^retirada/.test(arq)
      ? await cupomAssinado(e)
      : etiqueta({ ...e, nome: String(e.nome || '').toUpperCase(), rastreio: e.rastreio || 'SEM CODIGO' });
    return new Promise((ok) => c.toBlob(ok, 'image/jpeg', 0.85));
  });

  // ---------- câmera ----------
  const [visor, v] = folha(1080, 1920);
  let figura = null,
    chave = '';
  function pintar() {
    v.fillStyle = '#7a6750';
    v.fillRect(0, 0, 1080, 1920);
    v.fillStyle = '#6f5c47';
    for (let i = 0; i < 12; i++) v.fillRect(0, i * 160, 1080, 4);
    if (!figura) return;
    if (JSON.parse(chave).tipo === 'etiqueta') return v.drawImage(figura, 140, 535, 800, 1040); // no enquadramento em que o nome fica acima do botão
    const e = Math.min(980 / figura.width, 1500 / figura.height);
    v.drawImage(
      figura,
      (1080 - figura.width * e) / 2,
      (1920 - figura.height * e) / 2,
      figura.width * e,
      figura.height * e,
    );
  }
  async function arrumar() {
    const c = D.cena(document.body?.dataset.tela),
      k = JSON.stringify(c);
    if (k !== chave) {
      chave = k;
      const f = await desenhar(c);
      if (k === chave) figura = f;
    }
    pintar();
  }
  setInterval(arrumar, 250);
  visor.style.cssText = 'position:fixed;width:1px;height:1px;opacity:0;pointer-events:none'; // alguns navegadores só filmam o que está na página
  visor.setAttribute('aria-hidden', 'true');
  addEventListener('DOMContentLoaded', () => document.body.append(visor));
  trocar(navigator, 'mediaDevices', {
    async getUserMedia(q) {
      if (D.cfg.camera === 'aparelho' && cameraReal) return cameraReal.getUserMedia(q);
      await dormir(350); // abrir a câmera leva um instante
      await arrumar();
      return visor.captureStream(15);
    },
  });

  // ---------- saídas ----------
  window.open = () => {
    D.avisar('recado', 'Aqui o WhatsApp do aparelho abriria com a mensagem pronta.');
    return null;
  };
  const clicar = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function () {
    if (this.download && top !== parent) D.avisar('recado', 'Aqui o navegador baixaria a planilha.');
    else clicar.call(this);
  };
  addEventListener(
    'click',
    (ev) => {
      const b = ev.target.closest?.('a, button');
      if (!b) return;
      const parar = (texto) => {
        ev.preventDefault();
        ev.stopImmediatePropagation();
        D.avisar('recado', texto);
      };
      if (b.id === 'sair' || (b.matches('button.opcao') && /^\s*Sair/.test(b.textContent)))
        parar('Na demonstração não há login. Troque entre Portaria e Gestão nos controles.');
      else if (b.getAttribute('href') === '../') parar('Aqui abriria a versão atual da Central.');
    },
    true,
  );
})();
