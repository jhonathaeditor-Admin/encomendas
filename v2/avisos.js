// Avisos: andamento do envio, quem ficou sem aviso, reaviso das paradas há 7 dias e ajustes. O envio em si acontece no servidor.
import { h, icone, mensagem, perguntar, unidade, nomeDe, plural, dias, redesenhar } from './tela.js';
import { estado, falta, temFone, mudou, atualizar, gestao } from './estado.js';
import { rpc, funcao, explicar } from './servidor.js';
import {
  avisar,
  cartaoAvisos,
  paraAvisar,
  semTelefone,
  andamento,
  ritmo,
  guardarRitmo,
  RITMO_PADRAO,
} from './avisar.js';

const VIVO = ['na_fila', 'enviando', 'incerto'],
  paraReaviso = () => estado.pendentes.filter((e) => falta.retirarHa7(e) && temFone(e) && !VIVO.includes(e.aviso));
/** Quanto tempo o envio leva, pelo ritmo escolhido. */
function duracao(n) {
  const r = ritmo(),
    min = Math.round((n * ((+r.minimo + +r.maximo) / 2) + Math.floor(n / r.a_cada) * r.pausa) / 60);
  return min < 2
    ? 'cerca de 1 minuto'
    : min < 60
      ? `cerca de ${min} minutos`
      : `cerca de ${Math.floor(min / 60)} h${min % 60 ? ` ${min % 60} min` : ''}`;
}

/** Lista de quem não dá para avisar pelo WhatsApp. */
const semNumero = (chave, lista, titulo) =>
  lista.length > 0 &&
  h(
    'details.cartao',
    { dados: { chave } },
    h('summary', titulo),
    lista.map((e) => h('p', h('b', unidade(e)), ` · ${nomeDe(e)} · ${e.codigo}`)),
    h(
      'p.miudo',
      gestao() ? 'Complete o telefone em Moradores e avise de novo.' : 'Peça à Gestão para completar o telefone.',
    ),
  );
const cartao = cartaoAvisos(),
  resumo = h('p.suave'),
  problemas = h('div.lista'),
  semFone = h('div'),
  reaviso = h('div.cartao');
function pintar() {
  cartao.pintar();
  const a = estado.avisos,
    n = paraAvisar().length,
    f = andamento(),
    s = semTelefone(),
    paradas = estado.pendentes.filter((e) => falta.retirarHa7(e) && !temFone(e));
  resumo.textContent = !estado.pronto
    ? 'Carregando…'
    : `${a.enviados_hoje ? plural(a.enviados_hoje, 'aviso automático enviado hoje', 'avisos automáticos enviados hoje') : 'Nenhum aviso automático enviado hoje'}.${!f && !n ? ' Ninguém para avisar agora.' : ''}`;
  redesenhar(
    problemas,
    (a.com_problema || []).map((x) =>
      h(
        'article.item' + (x.situacao === 'incerto' ? '.amarelo' : '.vermelho'),
        { dados: { id: x.encomenda_id } },
        h('b', `${unidade(x)} · ${nomeDe(x)}`),
        h(
          'p.miudo',
          x.situacao === 'incerto'
            ? 'Sem confirmação: pode ter chegado. Confira no WhatsApp antes de reenviar.'
            : `Não enviado: ${x.motivo || 'o WhatsApp recusou'}`,
        ),
        h(
          'div.comandos',
          h(
            'button.acao.sec.curto',
            {
              type: 'button',
              onclick: async (e) => {
                e.currentTarget.disabled = true;
                await avisar('chegada', x.encomenda_id);
                pintar();
              },
            },
            icone('refresh'),
            'Enviar de novo',
          ),
          h(
            'button.acao.sec.curto',
            {
              type: 'button',
              onclick: async (e) => {
                e.currentTarget.disabled = true;
                try {
                  const r = await rpc('v2_marcar_avisada', { p_encomenda_id: x.encomenda_id });
                  if (r.encomenda) mudou(r.encomenda);
                  await atualizar({ tudo: true });
                } catch (y) {
                  mensagem(explicar(y), 'erro', { chave: 'avisos' });
                  pintar();
                }
              },
            },
            icone('circle-check'),
            'Já foi avisado',
          ),
        ),
      ),
    ),
  );
  redesenhar(
    semFone,
    semNumero('novas', s, `${plural(s.length, 'encomenda nova', 'encomendas novas')} sem telefone no cadastro`),
    semNumero(
      'paradas',
      paradas,
      `${plural(paradas.length, 'encomenda parada', 'encomendas paradas')} sem telefone no cadastro`,
    ),
  );
  const v = paraReaviso();
  redesenhar(
    reaviso,
    h('strong', icone('clock-exclamation'), 'Paradas há 7 dias ou mais'),
    h(
      'p.miudo',
      v.length
        ? `${plural(v.length, 'mensagem', 'mensagens')} · ${duracao(v.length)}. A mais antiga chegou há ${Math.max(...v.map((e) => dias(e.recebida_em)))} dias. Quem já recebeu mensagem nas últimas 20 horas é pulado${paradas.length ? `, e ${paradas.length === 1 ? '1 fica' : `${paradas.length} ficam`} de fora por falta de telefone` : ''}.`
        : 'Nenhuma para lembrar agora.',
    ),
    ...(v.length
      ? [
          h(
            'button.acao.sec',
            {
              type: 'button',
              disabled: !!f,
              onclick: async () => {
                const v = paraReaviso(); // a conta do momento do toque
                if (
                  await perguntar(
                    `Lembrar ${plural(v.length, 'encomenda parada', 'encomendas paradas')}?`,
                    `Vão sair até ${plural(v.length, 'mensagem', 'mensagens')} pelo WhatsApp do condomínio, em ${duracao(v.length)}. Confira antes se essas caixas ainda estão na portaria.`,
                    'Enviar lembretes',
                  )
                )
                  await avisar('reaviso');
              },
            },
            icone('send'),
            'Enviar lembretes',
          ),
        ]
      : []),
  );
}

// ---------- ajustes e teste ----------
const campo = (rotulo, chave, minimo) => {
  const c = h('input', {
    type: 'number',
    inputMode: 'numeric',
    min: minimo,
    value: ritmo()[chave],
    onchange: () => {
      const n = Math.max(minimo, parseInt(c.value, 10) || RITMO_PADRAO[chave]);
      c.value = n;
      const r = { ...ritmo(), [chave]: n };
      if (r.maximo <= r.minimo) r.maximo = r.minimo + 1;
      guardarRitmo(r);
      pintar();
    },
  });
  return h('label', rotulo, c);
};
const ajustes = h(
  'details.cartao',
  h('summary', 'Ritmo do envio'),
  h('p.miudo', 'Intervalos variados diminuem o risco de o WhatsApp bloquear o número. Valem para os próximos envios.'),
  h('div.dupla', campo('Intervalo mínimo (seg)', 'minimo', 2), campo('Intervalo máximo (seg)', 'maximo', 3)),
  h('div.dupla', campo('Pausa a cada (msgs)', 'a_cada', 1), campo('Pausa longa (seg)', 'pausa', 5)),
  h('p.miudo', 'Os avisos saem das 8h às 20h. Fora disso, a Central pergunta antes.'),
);
const numero = h('input', {
    type: 'tel',
    inputMode: 'tel',
    placeholder: 'Ex.: 11 91234-5678',
    'aria-label': 'Número com DDD',
    autocomplete: 'off',
  }),
  situacao = h('p.miudo', { role: 'status' }),
  teste = h('button.acao.sec', { type: 'submit' }, icone('send'), 'Enviar teste');
async function testar(ev) {
  ev.preventDefault();
  const d = numero.value.replace(/\D/g, '').replace(/^0+/, '');
  if (!/^(55)?\d{10,11}$/.test(d)) {
    situacao.textContent = 'Número inválido. Use DDD e telefone.';
    return;
  }
  teste.disabled = true;
  situacao.replaceChildren(h('i.giro'), 'Enviando teste…');
  try {
    const r = await funcao('enviar-avisos', { acao: 'teste', numero: d.length > 11 ? d : '55' + d }, 25_000);
    situacao.textContent = r.ok ? 'Enviado! Confira no WhatsApp.' : `Não enviado: ${r.erro || 'o WhatsApp recusou'}`;
  } catch (e) {
    situacao.textContent = e.tipo === 'versao' ? 'O envio automático ainda não foi ligado no servidor.' : explicar(e);
  } finally {
    teste.disabled = false;
  }
}
const tela = h(
  'section#tela-avisos.tela',
  h('h2', 'Avisos no WhatsApp'),
  resumo,
  cartao.raiz,
  problemas,
  semFone,
  reaviso,
  ajustes,
  h(
    'details.cartao',
    h('summary', 'Mensagem de teste'),
    h('form.outra', { onsubmit: testar }, numero, teste, situacao),
  ),
);
export default { tela, titulo: 'Avisos', abrir: pintar, fechar() {}, dados: pintar };
