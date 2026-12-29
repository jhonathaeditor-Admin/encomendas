// Campo de busca. Com `achar`, mostra os resultados embaixo (Receber e Dar baixa); sem `achar`, só avisa o que foi digitado (Encomendas e Moradores).
// Funciona com o dedo e só com o teclado.
import { h, icone, toque, mostrar, plural } from './tela.js';

let quantos = 0;
export function campoBusca({ rotulo, achar, item, escolher, vazio, limite = 30, aoDigitar = () => {} }) {
  let itens = [],
    foco = 0;
  const id = `lista-${++quantos}`;
  const campo = h('input', {
    type: 'text',
    inputMode: toque ? 'numeric' : 'text',
    autocomplete: 'off',
    autocapitalize: 'off',
    spellcheck: false,
    enterKeyHint: 'search',
    placeholder: rotulo,
    'aria-label': rotulo,
    ...(achar ? { role: 'combobox', 'aria-autocomplete': 'list', 'aria-controls': id, 'aria-expanded': 'false' } : {}),
    oninput: atualizar,
    onkeydown: tecla,
  });
  const letras =
    toque &&
    h(
      'button.troca-teclado',
      {
        type: 'button',
        onclick: () => {
          const num = campo.inputMode !== 'numeric';
          campo.inputMode = num ? 'numeric' : 'text';
          letras.textContent = num ? 'ABC' : '123';
          letras.setAttribute('aria-label', num ? 'Digitar nome' : 'Digitar número');
          campo.blur();
          campo.focus();
        },
      },
      'ABC',
    );
  if (letras) letras.setAttribute('aria-label', 'Digitar nome');
  const limpar = h(
      'button.fechar',
      {
        type: 'button',
        'aria-label': 'Limpar busca',
        hidden: true,
        onclick: () => {
          api.limpar();
          aoDigitar('');
          campo.focus();
        },
      },
      icone('x'),
    ),
    lista = h('div.resultados', { id, role: 'listbox', 'aria-label': rotulo, hidden: true });
  const raiz = h('div.busca', h('div.busca-campo', icone('search'), campo, limpar, letras), lista);
  function atualizar() {
    foco = 0;
    desenhar();
    aoDigitar(campo.value);
  }
  function desenhar() {
    mostrar(limpar, !!campo.value);
    if (!achar) return;
    const t = campo.value.trim();
    mostrar(lista, !!t);
    campo.setAttribute('aria-expanded', String(!!t));
    if (!t) {
      itens = [];
      lista.replaceChildren();
      return;
    }
    const todos = achar(t);
    itens = todos.slice(0, limite);
    lista.replaceChildren(
      ...itens.map((x, i) =>
        h(
          'button.resultado',
          {
            type: 'button',
            role: 'option',
            id: `${id}-${i}`,
            tabIndex: -1,
            'aria-selected': String(i === foco && !toque),
            onclick: () => pegar(x),
          },
          item(x),
        ),
      ),
      ...(itens.length ? [] : [h('p.nada', vazio(t))]),
      ...(todos.length > limite
        ? [h('p.nada', `Mais ${plural(todos.length - limite, 'resultado', 'resultados')}. Digite mais para achar.`)]
        : []),
    );
    if (toque && itens.length && innerHeight < 420) raiz.scrollIntoView({ block: 'start' }); // teclado aberto: os resultados ocupam o espaço que sobrou
    if (!toque && itens.length) campo.setAttribute('aria-activedescendant', `${id}-${foco}`);
    else campo.removeAttribute('aria-activedescendant');
  }
  const pegar = (x) => {
    api.limpar();
    campo.blur();
    escolher(x);
  };
  function tecla(e) {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (!itens.length) return;
      foco = (foco + (e.key === 'ArrowDown' ? 1 : itens.length - 1)) % itens.length;
      [...lista.querySelectorAll('.resultado')].forEach((b, i) => {
        b.setAttribute('aria-selected', String(i === foco));
        if (i === foco) b.scrollIntoView({ block: 'nearest' });
      });
      campo.setAttribute('aria-activedescendant', `${id}-${foco}`);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      // no PDA nenhum resultado aparece destacado: com mais de um, a tecla só fecha o teclado e mostra a lista
      if (toque && itens.length > 1) campo.blur();
      else if (itens[foco]) pegar(itens[foco]);
    } else if (e.key === 'Escape' && campo.value) {
      e.stopPropagation();
      api.limpar();
      aoDigitar('');
    }
  }
  const api = {
    raiz,
    campo,
    atualizar: desenhar,
    limpar() {
      campo.value = '';
      foco = 0;
      desenhar();
    },
    focar: () => campo.focus(),
  };
  return api;
}
