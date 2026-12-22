// Ações usadas por mais de uma tela: ver foto, imprimir o cupom, desfazer baixa e excluir.
import { h, icone, janela, perguntar, mensagem, sinal, unidade, nomeDe, quemRetirou, dataHora } from './tela.js';
import { mudou } from './estado.js';
import { gravar, rpc, baixarFoto, explicar } from './servidor.js';
import { imprimir } from './cupom.js';

/** Mostra uma foto guardada no servidor (caminho) ou ainda no aparelho (Blob). botoes(fechar) acrescenta ações embaixo. */
export async function verFoto(titulo, fonte, botoes = () => []) {
  let url = null;
  const area = h('div.foto', { role: 'status' });
  async function abrir() {
    area.replaceChildren(h('i.giro'), h('span', 'Abrindo a foto…'));
    try {
      url = URL.createObjectURL(fonte instanceof Blob ? fonte : await baixarFoto(fonte));
      area.classList.remove('grande');
      area.replaceChildren(
        h(
          'button.ampliar',
          { type: 'button', 'aria-label': 'Ampliar ou reduzir a foto', onclick: () => area.classList.toggle('grande') },
          h('img', { src: url, alt: titulo }),
        ),
      );
    } catch (e) {
      area.replaceChildren(
        icone('alert-triangle'),
        h('span', explicar(e)),
        h('button.link', { type: 'button', onclick: abrir }, 'Tentar de novo'),
      );
    }
  }
  abrir();
  const v = await janela(titulo, (fechar) => [area, ...botoes(fechar)], { largura: 'larga' });
  if (url) URL.revokeObjectURL(url);
  return v;
}

/** Manda o cupom para a impressora do PDA e marca como impresso. */
export async function imprimirCupom(e) {
  await imprimir(e);
  rpc('v2_marcar_impresso', { p_encomenda_id: e.id }, { tentativas: 3 })
    .then(() => mudou({ ...e, impresso: true }))
    .catch(() => {}); // se falhar, ela só continua em "Falta imprimir"
}

/** Volta a encomenda para pendente. Devolve a encomenda atualizada, ou null se nada mudou. */
export async function desfazerBaixa(e) {
  if (
    !(await perguntar(
      'Desfazer esta baixa?',
      `${unidade(e)} · ${nomeDe(e)} volta para as pendentes. A baixa feita em ${dataHora(e.retirada_em)} fica no histórico.`,
      'Desfazer baixa',
      { perigo: true },
    ))
  )
    return null;
  try {
    const r = await gravar('v2_desfazer_baixa', {
      p_id: crypto.randomUUID(),
      p_encomenda_id: e.id,
      p_retirada_em: e.retirada_em,
    });
    if (r.encomenda) mudou(r.encomenda);
    if (r.situacao === 'desfeita' || r.situacao === 'ja_pendente') {
      sinal.certo();
      mensagem('Baixa desfeita. A encomenda voltou para as pendentes.');
      return r.encomenda;
    }
    mensagem(
      {
        baixa_mudou: `Esta encomenda já teve outra baixa (${quemRetirou(r.encomenda?.retirada_por)}, ${dataHora(r.encomenda?.retirada_em)}). Confira antes de desfazer.`,
        codigo_em_uso: 'O código deste cupom já está em outra encomenda pendente. Peça à Gestão para resolver.',
      }[r.situacao] || 'Esta encomenda não existe mais.',
      'erro',
      { chave: 'desfazer' },
    );
  } catch (x) {
    mensagem(explicar(x), 'erro', { chave: 'desfazer' });
  }
  return null;
}

/** Só a Gestão vê este botão, e o servidor confere de novo. */
export async function excluirEncomenda(e) {
  if (
    !(await perguntar(
      'Excluir esta encomenda?',
      `${unidade(e)} · ${nomeDe(e)} · código ${e.codigo}. Use só para registro feito por engano: ela some das listas e dos relatórios.`,
      'Excluir',
      { perigo: true },
    ))
  )
    return false;
  try {
    await gravar('v2_excluir', { p_id: crypto.randomUUID(), p_encomenda_id: e.id });
    mudou({ id: e.id, excluida: true });
    mensagem('Encomenda excluída.');
    return true;
  } catch (x) {
    mensagem(explicar(x), 'erro', { chave: 'excluir' });
    return false;
  }
}
