// "Avisar moradores": o porteiro toca uma vez e o servidor envia sozinho, no ritmo dele. A tela só mostra o andamento.
import { h, icone, mensagem, perguntar, plural, agora, redesenhar } from './tela.js';
import { estado, falta, temFone, avisosMudaram, atualizar } from './estado.js';
import { rpc, funcao, explicar, Falha } from './servidor.js';

const VIVO = ['na_fila', 'enviando', 'incerto']; // "incerto" pode ter chegado: só reenvia se o porteiro mandar
export const paraAvisar = () =>
  estado.pendentes.filter((e) => falta.avisar(e) && temFone(e) && !VIVO.includes(e.aviso));
export const semTelefone = () => estado.pendentes.filter((e) => falta.avisar(e) && !temFone(e));
export const andamento = () => {
  const a = estado.avisos;
  return (a.na_fila || 0) + (a.enviando || 0);
};

/** Há avisos na fila, mas ninguém envia há mais de um minuto. */
const parado = () =>
  andamento() > 0 && !estado.avisos.trabalhando && Date.parse(estado.avisos.proximo_em) < agora() - 60_000;

const RITMO = 'central-v2-ritmo';
export const RITMO_PADRAO = { minimo: 8, maximo: 20, a_cada: 10, pausa: 90 };
export function ritmo() {
  try {
    return { ...RITMO_PADRAO, ...JSON.parse(localStorage.getItem(RITMO)) };
  } catch {
    return RITMO_PADRAO;
  }
}
export const guardarRitmo = (r) => localStorage.setItem(RITMO, JSON.stringify(r));

let acordado = 0;
/** Chama a função que envia. Se a fila parou por qualquer motivo, qualquer aparelho aberto a acorda de novo. */
export async function acordarEnvio(jaPedido = false) {
  const a = estado.avisos;
  if (
    !andamento() ||
    a.trabalhando ||
    (!jaPedido && (Date.now() - acordado < 45_000 || Date.parse(a.proximo_em) > agora() + 5000))
  )
    return;
  acordado = Date.now();
  const r = await funcao('enviar-avisos', { acao: 'continuar' });
  if (r?.ok === false) throw new Falha('versao', r.erro);
}

/** Por que o servidor não envia: função que não existe ainda, segredo que falta, conta recusada… */
export const porqueNaoEnvia = (e) =>
  /ainda não foi ligada/.test(e.message) ? 'O envio automático ainda não foi ligado no servidor.' : explicar(e);
/** Põe na fila e manda enviar. id = uma encomenda só; sem id, todas as que faltam. */
export async function avisar(tipo = 'chegada', id = null, foraDeHora = false) {
  const r = ritmo();
  let v;
  try {
    v = await rpc('v2_avisar', {
      p_tipo: tipo,
      p_encomenda_id: id,
      p_fora_de_hora: foraDeHora,
      p_minimo: r.minimo,
      p_maximo: r.maximo,
      p_a_cada: r.a_cada,
      p_pausa: r.pausa,
    });
  } catch (e) {
    mensagem(explicar(e), 'erro', { chave: 'avisos' });
    return false;
  }
  avisosMudaram(v.avisos);
  if (v.situacao === 'fora_do_horario')
    return (
      (await perguntar(
        'Avisar fora do horário?',
        'O combinado é avisar das 8h às 20h. Quer enviar agora mesmo assim?',
        'Enviar agora',
        { nao: 'Deixar para depois' },
      )) && avisar(tipo, id, true)
    );
  // nenhum posto com a fila andando: a resposta do primeiro pedido se perdeu e esta é a repetição, que deu certo
  if (!v.postos && ((id && v.sem_telefone) || !andamento())) {
    mensagem(
      v.sem_telefone ? 'Este morador está sem telefone no cadastro.' : 'Não há ninguém para avisar agora.',
      'aviso',
      { chave: 'avisos' },
    );
    return false;
  }
  try {
    await acordarEnvio(true);
  } catch (e) {
    if (e.tipo === 'versao') {
      avisosMudaram((await rpc('v2_parar_avisos').catch(() => null))?.avisos);
      mensagem(`${porqueNaoEnvia(e)} Por enquanto, use "Avisar" em cada encomenda.`, 'aviso', { chave: 'avisos' });
      return false;
    }
    acordado = 0; // sem resposta agora: a fila já está gravada e será acordada na próxima atualização
  }
  atualizar({ tudo: true }).catch(() => {});
  return true;
}
export async function pararAvisos() {
  try {
    const v = await rpc('v2_parar_avisos');
    avisosMudaram(v.avisos);
    mensagem(
      v.parados
        ? `Parado. ${plural(v.parados, 'aviso não foi enviado', 'avisos não foram enviados')}.`
        : 'Não havia mais nada na fila.',
    );
    atualizar({ tudo: true }).catch(() => {});
  } catch (e) {
    mensagem(explicar(e), 'erro', { chave: 'avisos' });
  }
}

async function continuarAvisos(ev) {
  const b = ev.currentTarget;
  b.disabled = true;
  try {
    await acordarEnvio(true);
    await atualizar({ tudo: true });
  } catch (e) {
    mensagem(explicar(e), 'erro', { chave: 'avisos' });
  } finally {
    b.disabled = false;
  }
}

/** O cartão que aparece no Início e em Avisos. */
export function cartaoAvisos() {
  const caixa = h('div.avisar', { role: 'status' });
  let ocupado = false;
  function pintar() {
    if (ocupado) return;
    const n = paraAvisar().length,
      f = andamento();
    if (f && parado())
      redesenhar(
        caixa,
        h(
          'div.enviando.parado',
          icone('alert-triangle'),
          h(
            'div',
            h('b', `O envio parou: ${f === 1 ? 'falta 1 aviso' : `faltam ${f} avisos`}`),
            h('span', 'Se parar de novo, toque em Parar e avise cada morador em Encomendas.'),
            h(
              'div.botoes',
              h('button.acao.sec', { type: 'button', onclick: pararAvisos }, 'Parar'),
              h('button.acao', { type: 'button', onclick: continuarAvisos }, 'Continuar'),
            ),
          ),
        ),
      );
    else if (f)
      redesenhar(
        caixa,
        h(
          'div.enviando',
          h('i.giro'),
          h(
            'div',
            h('b', `Enviando avisos: ${f === 1 ? 'falta 1' : `faltam ${f}`}`),
            h('span', 'Pode fechar a tela, o envio continua.'),
          ),
          h('button.acao.sec.curto', { type: 'button', onclick: pararAvisos }, 'Parar'),
        ),
      );
    else if (n)
      redesenhar(
        caixa,
        h(
          'button.acao.sec',
          {
            type: 'button',
            onclick: async (e) => {
              ocupado = true;
              const b = e.currentTarget;
              b.disabled = true;
              b.replaceChildren(h('i.giro'), 'Pondo na fila…');
              try {
                await avisar();
              } finally {
                ocupado = false;
                pintar();
              }
            },
          },
          icone('brand-whatsapp'),
          `Avisar moradores (${n})`,
        ),
      );
    else redesenhar(caixa);
    caixa.hidden = !caixa.childNodes.length;
  }
  return { raiz: caixa, pintar };
}
