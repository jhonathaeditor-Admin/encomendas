// Ferramentas de tela. Nada aqui monta HTML a partir de texto: o que vem do banco ou da etiqueta entra sempre como texto puro.

/** h('button.acao.verde', { onclick }, 'Salvar') cria o elemento já com propriedades, eventos e filhos. */
export function h(sel, ...resto) {
  const p = resto[0] && Object.getPrototypeOf(resto[0]) === Object.prototype ? resto.shift() : {},
    [nome, ...cl] = sel.split('.'),
    [tag, id] = nome.split('#'),
    e = document.createElement(tag || 'div');
  if (id) e.id = id;
  if (cl.length) e.className = cl.join(' ');
  for (const [k, v] of Object.entries(p)) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k === 'dados') Object.assign(e.dataset, v);
    else if (k in e && k !== 'list') e[k] = v;
    else e.setAttribute(k, v === true ? '' : v);
  }
  e.append(...resto.flat(9).filter((f) => f != null && f !== false));
  return e;
}
export function icone(nome) {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'),
    u = document.createElementNS('http://www.w3.org/2000/svg', 'use');
  s.setAttribute('class', 'i');
  s.setAttribute('aria-hidden', 'true');
  u.setAttribute('href', '#i-' + nome);
  s.append(u);
  return s;
}
export const mostrar = (e, sim) => {
  e.hidden = !sim;
};
/** Troca o conteúdo só quando o desenho mudou: a atualização de fundo não tira o foco, não engole um clique nem fecha uma lista aberta.
 *  Não serve para partes fixas (botões guardados em variável), e o que o clique usa precisa aparecer no desenho (dados: { id }). */
export function redesenhar(e, ...filhos) {
  const novo = h('div', ...filhos),
    chave = (d, i) => d.dataset.chave || i,
    abertas = new Set([...e.querySelectorAll('details')].map((d, i) => d.open && chave(d, i))),
    igual = (n, i) => n.isEqualNode(novo.childNodes[i]);
  novo.querySelectorAll('details').forEach((d, i) => {
    d.open = abertas.has(chave(d, i));
  });
  if (e.childNodes.length !== novo.childNodes.length || ![...e.childNodes].every(igual))
    e.replaceChildren(...novo.childNodes);
}
export const toque = matchMedia('(pointer: coarse)').matches; // PDA ou celular
export const android = /Android/i.test(navigator.userAgent);

// Um toque nunca cai num botão que acabou de aparecer embaixo do dedo:
// - toque duplo: a tela muda no primeiro, e o segundo cairia no que veio depois;
// - a tela muda sozinha (a leitura chegou, um cupom passou na câmera) com o dedo já a caminho.
let anterior = null,
  mudouEm = -1e9;
export const mudouSozinha = () => {
  mudouEm = performance.now();
};
addEventListener(
  'click',
  (e) => {
    if (!e.isTrusted || !e.detail) return; // teclado e cliques feitos pelo código
    const alvo = e.target.closest?.('button, a'),
      a = anterior,
      duplo = a && alvo !== a.alvo && e.timeStamp - a.em < 450 && Math.hypot(e.clientX - a.x, e.clientY - a.y) < 40;
    // o menu fica sempre no mesmo lugar: nele, todo toque vale
    if (alvo && (duplo || (e.timeStamp - mudouEm < 400 && !alvo.closest('nav')))) {
      e.preventDefault();
      e.stopImmediatePropagation();
      return;
    }
    anterior = { alvo, em: e.timeStamp, x: e.clientX, y: e.clientY };
  },
  true,
);
// Enter segurado: só a primeira vez vale, para não confirmar sem querer o que apareceu depois.
addEventListener(
  'keydown',
  (e) => {
    if (e.repeat && (e.key === 'Enter' || (e.key === ' ' && e.target.matches?.('button')))) e.preventDefault();
  },
  true,
);

// ---------- datas ----------
let diferenca = 0; // relógio do servidor menos o do aparelho: "há 5 min" fica certo mesmo com o PDA fora de hora
export const acertarRelogio = (iso) => {
  if (iso) diferenca = Date.parse(iso) - Date.now();
};
export const agora = () => Date.now() + diferenca;
export function dataHora(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  return (
    d.toLocaleDateString('pt-BR', { day: '2-digit', month: 'short', year: 'numeric' }).replace('.', '') +
    ', ' +
    d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })
  );
}
export const hora = (iso) => new Date(iso).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
/** Segundos desde um instante deste aparelho. */
export const haSegundos = (t) => (t ? Math.max(0, Math.round((Date.now() - t) / 1000)) : 0);
export const dias = (iso) => Math.max(0, Math.floor((agora() - Date.parse(iso)) / 864e5)); // períodos completos de 24 h, como sempre foi
const meiaNoite = (t) => new Date(t).setHours(0, 0, 0, 0);
export function haQuanto(iso) {
  const m = Math.max(0, Math.round((agora() - Date.parse(iso)) / 6e4));
  if (m < 1) return 'agora';
  if (m < 60) return `há ${m} min`;
  const d = Math.round((meiaNoite(agora()) - meiaNoite(iso)) / 864e5);
  return d === 0 ? `hoje às ${hora(iso)}` : d === 1 ? `ontem às ${hora(iso)}` : `há ${d} dias`;
}

// ---------- textos comuns ----------
export const unidade = (x) => (x?.apartamento || '?') + (x?.bloco ? '\u00a0Bl\u00a0' + x.bloco : ''); // espaços que não quebram a linha no meio
export const nomeDe = (x) => x?.nome || '(morador removido)';
export const quemRetirou = (t) => (!t ? 'Não informado' : /^o próprio morador$/i.test(t) ? 'o próprio morador' : t);
/** Para completar a frase "Retirada em … ". */
export const porQuem = (t) =>
  !t || /^não informado$/i.test(t)
    ? '(quem retirou não foi informado)'
    : /^o próprio morador$/i.test(t)
      ? 'pelo próprio morador'
      : `por ${t}`;
/** Linha de detalhe: ícone e texto juntos. */
export const nota = (ic, texto, classe = '') => h('span' + classe, icone(ic), texto);
export const plural = (n, um, varios) => `${n.toLocaleString('pt-BR')} ${n === 1 ? um : varios}`;

// ---------- mensagens ----------
const pilha = h('div#mensagens', { 'aria-live': 'polite' });
document.body.append(pilha);
/** Acerto some sozinho; erro fica até ser tocado. `chave` evita empilhar a mesma mensagem. */
export function mensagem(texto, tipo = 'ok', { chave = texto, acao, rotulo } = {}) {
  [...pilha.children].filter((x) => x.dataset.chave === chave).forEach((x) => x.remove());
  const m = h(
    `div.mensagem.${tipo}`,
    { role: tipo === 'erro' ? 'alert' : null, dados: { chave } },
    icone(tipo === 'erro' ? 'alert-triangle' : tipo === 'aviso' ? 'info-circle' : 'circle-check'),
    h('span', texto),
    rotulo &&
      h(
        'button.link',
        {
          type: 'button',
          onclick: () => {
            m.remove();
            acao();
          },
        },
        rotulo,
      ),
    tipo !== 'ok' &&
      h('button.fechar', { type: 'button', 'aria-label': 'Fechar mensagem', onclick: () => m.remove() }, icone('x')),
  );
  pilha.append(m);
  while (pilha.children.length > 3) pilha.firstChild.remove();
  if (tipo === 'ok') setTimeout(() => m.remove(), 2800);
  return m;
}
export const tirarMensagem = (chave) =>
  [...pilha.children].filter((x) => x.dataset.chave === chave).forEach((x) => x.remove());

/** Janela dentro da própria página (o Voltar do Android fecha). Devolve o valor passado em fechar(). */
const nivel = () => history.state?.janela || 0;
export function janela(titulo, montar, { largura } = {}) {
  return new Promise((ok) => {
    let valor;
    const meu = nivel() + 1,
      d = h('dialog.janela' + (largura ? '.' + largura : ''), { 'aria-label': titulo }),
      fechar = (v) => {
        valor = v;
        d.close();
      };
    d.append(
      h(
        'div.janela-topo',
        h('strong', titulo),
        h('button.fechar', { type: 'button', 'aria-label': 'Fechar', onclick: () => fechar() }, icone('x')),
      ),
      ...[montar(fechar)].flat(3).filter(Boolean),
    );
    // tocar fora fecha; selecionar um texto e soltar o mouse fora do campo, não
    const fora = (e) => {
      const r = d.getBoundingClientRect();
      return e.target === d && (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom);
    };
    let apertouFora = false;
    d.addEventListener('pointerdown', (e) => {
      apertouFora = fora(e);
    });
    d.addEventListener('click', (e) => {
      if (apertouFora && fora(e)) fechar();
    });
    d.addEventListener('close', () => {
      // só devolve a resposta depois que o endereço voltou, para uma janela não fechar a seguinte
      d.remove();
      if (nivel() < meu) return ok(valor);
      addEventListener('popstate', () => ok(valor), { once: true });
      history.back();
    });
    history.pushState({ ...history.state, janela: meu }, '');
    document.body.append(d);
    d.showModal();
    if (!toque) d.querySelector('form input')?.focus(); // no computador, o formulário já abre pronto para digitar
  });
}
addEventListener('popstate', () => {
  for (const d of [...document.querySelectorAll('.janela[open]')].slice(nivel())) d.close();
});
export const perguntar = (titulo, texto, sim, { nao = 'Cancelar', perigo = false } = {}) =>
  janela(titulo, (fechar) => [
    h('p', texto),
    h(
      'div.botoes',
      h('button.acao.sec', { type: 'button', onclick: () => fechar(false) }, nao),
      h('button.acao' + (perigo ? '.perigo' : ''), { type: 'button', onclick: () => fechar(true) }, sim),
    ),
  ]).then((v) => v === true);

// ---------- bip e vibração ----------
let audio = null;
function bip(freq, dur) {
  try {
    audio ??= new AudioContext();
    if (audio.state === 'suspended') audio.resume();
    const o = audio.createOscillator(),
      g = audio.createGain(),
      t = audio.currentTime;
    o.frequency.value = freq;
    o.connect(g);
    g.connect(audio.destination);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.25, t + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur - 0.01);
    o.start();
    o.stop(t + dur);
  } catch {
    /* sem som */
  }
}
const vibrar = (v) => {
  try {
    navigator.vibrate?.(v);
  } catch {
    /* sem vibração */
  }
};
export const sinal = {
  certo() {
    vibrar(60);
    bip(880, 0.17);
  },
  errado() {
    vibrar([80, 60, 80]);
    bip(240, 0.35);
  },
  leu() {
    vibrar(25);
  },
};
/** Espera a tela mostrar o que acabou de mudar (ou 120 ms, se ela estiver escondida). */
export const telaPintada = () =>
  new Promise((ok) => {
    setTimeout(ok, 120);
    requestAnimationFrame(() => setTimeout(ok));
  });
