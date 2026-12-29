// Moradores: consulta para todos; cadastro, correção e planilha só para a Gestão (o servidor confere de novo).
import { h, icone, mostrar, mensagem, janela, unidade, nota, plural, toque, redesenhar } from './tela.js';
import { estado, gestao, atualizar, moradorDe } from './estado.js';
import { buscarMoradores, porUnidade } from './achar.js';
import { rpc, gravar, explicar } from './servidor.js';
import { campoBusca } from './busca.js';

const PASSO = 40;
let quantos = PASSO,
  fones = null,
  deQuais = null, // a lista de moradores que valia quando os telefones chegaram
  erroFones = '',
  desenhado = '';
let pedindoFones = null,
  aberta = false;
const carregarFones = () =>
  (pedindoFones ??= (async () => {
    erroFones = '';
    deQuais = estado.moradores;
    try {
      fones = await rpc('v2_telefones');
    } catch (e) {
      erroFones = explicar(e);
    }
    pedindoFones = null;
    pintar();
  })());

/** Busca os telefones de novo antes de abrir: salvar com o campo vazio ou velho apagaria o que está no cadastro. */
async function corrigir(m, botao) {
  botao.disabled = true;
  await carregarFones();
  botao.disabled = false;
  if (erroFones)
    return mensagem(`${erroFones} Sem o telefone de agora não dá para corrigir o cadastro.`, 'erro', {
      chave: 'fones',
    });
  editar(moradorDe(m.id) || m);
}

/** Janela única para cadastrar e corrigir. */
function editar(m = null) {
  const f = (rotulo, valor, extra = {}) => {
    const c = h('input', { value: valor || '', autocomplete: 'off', ...extra });
    return [h('label', rotulo, c), c];
  };
  const [lApto, apto] = f('Apartamento', m?.apartamento, { inputMode: 'numeric', placeholder: 'Ex.: 101' }),
    [lBloco, bloco] = f('Bloco', m?.bloco, { inputMode: 'numeric', placeholder: 'Ex.: 01' }),
    [lNome, nome] = f('Nome', m?.nome, { placeholder: 'Nome completo', autocapitalize: 'words' }),
    [lFone, fone] = f('Telefone (WhatsApp, com DDD)', m && fones?.[m.id], {
      type: 'tel',
      placeholder: 'Ex.: 11 91234-5678',
    });
  const aviso = h('p.erro', { role: 'alert' }),
    salvar = h('button.acao', { type: 'submit' }, icone('circle-check'), m ? 'Salvar alterações' : 'Cadastrar');
  return janela(m ? 'Corrigir morador' : 'Cadastrar morador', (fechar) =>
    h(
      'form.formulario',
      {
        onsubmit: async (ev) => {
          ev.preventDefault();
          if (!apto.value.trim() || !nome.value.trim()) {
            aviso.textContent = 'Preencha apartamento e nome.';
            return;
          }
          salvar.disabled = true;
          aviso.textContent = '';
          try {
            const r = await gravar('v2_salvar_morador', {
              p_id: m?.id || null,
              p_nome: nome.value,
              p_apartamento: apto.value,
              p_bloco: bloco.value || null,
              p_telefone: fone.value, // vazio apaga; sem o campo, o banco não mexe
            });
            if (r.situacao === 'ja_existe') {
              aviso.textContent = r.ativo
                ? 'Já existe um morador com este nome neste apartamento.'
                : 'Este nome já existe neste apartamento, arquivado. Para trazer de volta, use Cadastrar morador.';
              return;
            }
            if (r.situacao === 'nao_encontrado') {
              aviso.textContent = 'Este morador não está mais no cadastro.';
              return;
            }
            if (fones) fones[r.morador.id] = r.morador.telefone;
            mensagem(
              r.situacao === 'reativado'
                ? 'Morador que estava arquivado voltou para o cadastro.'
                : m
                  ? 'Morador atualizado.'
                  : 'Morador cadastrado.',
            );
            fechar(true);
            atualizar({ tudo: true }).catch(() => {});
          } catch (e) {
            aviso.textContent = explicar(e);
          } finally {
            salvar.disabled = false;
          }
        },
      },
      h('div.dupla', lApto, lBloco),
      lNome,
      lFone,
      aviso,
      salvar,
    ),
  );
}
function linha(m) {
  const t = fones?.[m.id],
    fone = fones == null ? (erroFones ? 'Telefone não carregado' : 'Buscando telefone…') : t || '';
  return h(
    'article.item' + (fones && !m.temFone ? '.amarelo' : ''),
    h(
      'div.item-topo',
      h('div', h('b.forte', unidade(m)), h('span', m.nome)),
      gestao() &&
        h(
          'button.acao.sec.curto',
          { type: 'button', 'aria-label': `Corrigir ${m.nome}`, onclick: (e) => corrigir(m, e.currentTarget) },
          icone('edit'),
          'Corrigir',
        ),
    ),
    h(
      'p.miudo',
      nota('phone', fone || 'Sem telefone'),
      fones && t && !m.temFone && h('span.falta', 'Telefone incompleto (falta o DDD?)'),
    ),
  );
}
const busca = campoBusca({
    rotulo: 'Apto, bloco ou nome',
    aoDigitar: () => {
      quantos = PASSO;
      pintar();
    },
  }),
  conta = h('p.total', { role: 'status' }),
  lista = h('div.lista'),
  pe = h('div.pe'),
  daGestao = h('div.lista'),
  planilha = h('div');
const cadastrar = h(
    'button.acao',
    { type: 'button', onclick: () => editar() },
    icone('user-plus'),
    'Cadastrar morador',
  ),
  importar = h(
    'button.acao.sec',
    {
      type: 'button',
      onclick: async () => {
        importar.disabled = true;
        try {
          planilha.replaceChildren(
            (await import('./importar.js')).default(() => {
              planilha.replaceChildren();
              fones = null;
              atualizar({ tudo: true }).catch(() => {});
              carregarFones();
            }),
          );
        } catch {
          mensagem('Não consegui abrir a importação. Verifique a internet.', 'erro', { chave: 'importar' });
        } finally {
          importar.disabled = false;
        }
      },
    },
    icone('file-spreadsheet'),
    'Importar planilha',
  );
daGestao.append(h('div.botoes', cadastrar, importar), planilha);
function pintar() {
  mostrar(daGestao, gestao());
  const t = busca.campo.value.trim(),
    todos = t ? buscarMoradores(t, estado.moradores) : [...estado.moradores].sort(porUnidade),
    v = todos.slice(0, quantos);
  redesenhar(
    conta,
    estado.pronto
      ? `${plural(todos.length, 'morador', 'moradores')}${t ? ` · "${t}"` : ''}`
      : 'Carregando os moradores…',
    (erroFones &&
      h('button.link', { type: 'button', onclick: carregarFones }, 'Telefones não carregados. Tentar de novo')) ||
      '',
  );
  const a = JSON.stringify([gestao(), erroFones, v, fones && v.map((m) => fones[m.id])]);
  if (a !== desenhado) {
    desenhado = a;
    lista.replaceChildren(...v.map(linha));
  }
  redesenhar(
    pe,
    ...(todos.length > quantos
      ? [
          h(
            'button.acao.sec',
            {
              type: 'button',
              onclick: () => {
                quantos += PASSO;
                pintar();
              },
            },
            'Mostrar mais',
          ),
        ]
      : estado.pronto && !todos.length
        ? [
            h(
              'p.nada',
              gestao()
                ? 'Nenhum morador. Cadastre acima ou importe a planilha.'
                : 'Nenhum morador. Peça à Gestão para cadastrar.',
            ),
          ]
        : []),
  );
}
const tela = h('section#tela-moradores.tela', h('h2', 'Moradores'), daGestao, busca.raiz, conta, lista, pe);
export default {
  tela,
  titulo: 'Moradores',
  abrir() {
    aberta = true;
    pintar();
    carregarFones();
    if (!toque) busca.focar();
  },
  fechar() {
    aberta = false;
  },
  /** O cadastro mudou em outro aparelho, ou a internet voltou: os telefones são buscados de novo. */
  dados() {
    pintar();
    if (aberta && !estado.falha && (erroFones || deQuais !== estado.moradores)) carregarFones();
  },
};
