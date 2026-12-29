// Câmera de mentira: a página pede a câmera normalmente e recebe a imagem que o teste "segura" na frente dela.
export async function instalarCamera(ctx) {
  await ctx.addInitScript(() => {
    const est = { img: null, tremor: 0, abertas: 0, pedidos: [] };
    window.__camera = est;
    window.__mostrar = (url) =>
      new Promise((ok) => {
        if (!url) {
          est.img = null;
          return ok();
        }
        const i = new Image();
        i.onload = () => {
          est.img = i;
          est.pintar?.(); // aparece na hora
          ok();
        };
        i.src = url;
      });
    const pedir = async (c) => {
      const v = c?.video || {},
        n = (x) => (typeof x === 'number' ? x : (x?.ideal ?? x?.exact));
      est.pedidos.push(c);
      est.abertas++;
      const alta = (n(v.width) || 0) >= 1280 || (n(v.height) || 0) >= 1280,
        cv = document.createElement('canvas');
      cv.width = alta ? 1080 : 480;
      cv.height = alta ? 1920 : 640;
      const x = cv.getContext('2d');
      const pintar = () => {
        x.fillStyle = '#6d5a45';
        x.fillRect(0, 0, cv.width, cv.height);
        if (est.img) {
          const e = Math.min((cv.width * 0.94) / est.img.width, (cv.height * 0.94) / est.img.height),
            w = est.img.width * e,
            h = est.img.height * e,
            d = Math.sin(performance.now() / 300) * est.tremor;
          x.drawImage(est.img, (cv.width - w) / 2 + d, (cv.height - h) / 2, w, h);
        }
      };
      pintar();
      est.pintar = pintar;
      // imagem parada: repintar só de vez em quando, para a câmera de mentira não gastar o processador que se quer medir
      const t = setInterval(pintar, 250),
        s = cv.captureStream(15);
      await new Promise((r) => setTimeout(r, 450)); // abrir a câmera leva um tempo
      for (const tr of s.getTracks()) {
        const p = tr.stop.bind(tr);
        tr.stop = () => {
          clearInterval(t);
          est.abertas--;
          p();
        };
        tr.getCapabilities = () => ({ torch: true, focusMode: ['continuous'] });
      }
      return s;
    };
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: {
        getUserMedia: pedir,
        enumerateDevices: async () => [{ kind: 'videoinput', deviceId: 'x', label: 'camera de teste' }],
      },
    });
  });
}
// Fotografa cupons iguais aos impressos pela página atual, já com uma assinatura rabiscada.
export async function fotografarCupons(pagAtual, encomendas, { perto = false } = {}) {
  // perto = close no QR, como a página atual exige para reconhecer
  return pagAtual.evaluate(
    ([lista, perto]) =>
      lista.map(({ e, m }, k) => {
        const c = montarCupomImagem(e, m),
          f = document.createElement('canvas');
        f.width = c.width + 60;
        f.height = c.height + 60;
        const x = f.getContext('2d');
        x.fillStyle = '#6d5a45';
        x.fillRect(0, 0, f.width, f.height);
        x.drawImage(c, 30, 30);
        x.strokeStyle = '#1b2a6b';
        x.lineWidth = 3;
        x.beginPath();
        const y = f.height - 120;
        x.moveTo(80, y);
        for (let i = 0; i < 24; i++) x.lineTo(80 + i * 12, y + Math.sin(i * 1.7 + k) * 22);
        x.stroke();
        if (!perto) return f.toDataURL('image/jpeg', 0.85);
        const z = document.createElement('canvas');
        z.width = 480;
        z.height = 640;
        z.getContext('2d').drawImage(f, 87, 470, 270, 360, 0, 0, 480, 640);
        return z.toDataURL('image/jpeg', 0.85);
      }),
    [encomendas, perto],
  );
}
