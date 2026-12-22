// Servidor de mentira da demonstração: responde como o banco da Central, só na memória desta aba.
// Moradores, encomendas, leituras e mensagens são inventados. Nada é gravado fora daqui nem enviado a ninguém.
'use strict';
window.DEMO = (() => {
  const GAVETA = 'central-demonstracao',
    HORA = 36e5,
    DIA = 864e5,
    ABC = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789',
    ENDERECO = 'https://demonstracao.invalid';
  const semAcento = (t) =>
      String(t ?? '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, ''),
    limpar = (t) => semAcento(t).toLowerCase().trim(),
    semZero = (t) => limpar(t).replace(/^0+/, ''),
    soLetras = (t) =>
      String(t ?? '')
        .replace(/[^A-Za-z0-9]/g, '')
        .toUpperCase(),
    dormir = (ms) => new Promise((r) => setTimeout(r, ms)),
    iso = (t) => new Date(t).toISOString();
  // sorteio com semente: a demonstração começa sempre igual
  let s = 20261222;
  const acaso = () => {
      s = (s + 0x6d2b79f5) | 0;
      let t = Math.imul(s ^ (s >>> 15), 1 | s);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    },
    entre = (a, b) => a + Math.floor(acaso() * (b - a + 1)),
    um = (l) => l[Math.floor(acaso() * l.length)];
  const NOMES =
      'Alzira Benício Cacilda Dirceu Eulália Fabrício Graciela Horácio Iracema Jacinto Leocádia Marcelino Nair Olavo Perpétua Quitéria Raimundo Salete Teodoro Ursulina Valdir Zenaide Aurélio Belmira Clóvis Dalva Estevão Filomena Germano Hilda Ivone Josué Lindalva Moacir Neusa Otávio Palmira Romilda Sebastião Tarcísio'.split(
        ' ',
      ),
    MEIO = ['Exemplo', 'Modelo', 'da Prova', 'Amostra', 'Ensaio', 'de Teste', 'Fictício', 'Rascunho'],
    FIM = ['Montanha', 'Ipê', 'Lagoa', 'Serra', 'Jardim', 'Riacho', 'Pedreira', 'Ventania', 'Bosque', 'Campina'],
    ENTREGA = ['Shopee', 'Mercado Livre', 'J&T Express', 'Amazon', 'Shein', 'Correios'];
  const rastreio = () => um(['BR', 'SPX', 'MLB', 'TBA']) + Array.from({ length: 11 }, () => entre(0, 9)).join('');

  // ---------- o que existe no começo ----------
  let d; // { moradores, encomendas, operacoes, fila, versao, avisoN }
  const novoCodigo = () => {
    let c;
    do c = Array.from({ length: 4 }, () => um([...ABC])).join('');
    while (d.encomendas.some((e) => e.codigo === c));
    return c;
  };
  const novoId = () =>
    'xxxxxxxx-xxxx-4xxx-8xxx-xxxxxxxxxxxx'.replace(/x/g, () => Math.floor(acaso() * 16).toString(16));
  function comecar() {
    s = 20261222;
    d = { moradores: [], encomendas: [], operacoes: [], fila: [], versao: 1, avisoN: 0 };
    let fone = 1;
    const morador = (nome, apartamento, bloco, telefone = '(11) 90000-' + String(fone++).padStart(4, '0')) =>
      d.moradores.push({ id: novoId(), nome, apartamento, bloco, telefone, ativo: true });
    const usados = new Set();
    for (const bloco of ['01', '02', '03', '04'])
      for (let andar = 1; andar <= 8; andar++)
        for (const porta of [1, 4]) {
          for (let i = entre(1, 3); i > 0; i--) {
            let nome;
            do nome = `${um(NOMES)} ${um(MEIO)} ${um(FIM)}`;
            while (usados.has(nome));
            usados.add(nome);
            morador(nome, `${andar}0${porta}`, bloco, acaso() < 0.05 ? null : undefined);
          }
        }
    morador('Marina Souto Exemplar', '302', '02');
    morador('Marina Souza Exemplar', '302', '03');
    const t = Date.now(),
      nova = (ha, extra) => {
        const m = um(d.moradores),
          id = novoId();
        d.encomendas.push({
          id,
          codigo: novoCodigo(),
          status: 'notificada',
          morador_id: m.id,
          transportadora: um(ENTREGA),
          rastreio: rastreio(),
          recebida_em: iso(t - ha),
          impresso: true,
          foto: `recebimento/${id}.jpg`,
          ...extra,
          ...(extra.status === 'retirada' ? { comprovante: `retirada/${id}.jpg` } : {}),
        });
      };
    for (let i = 0; i < 5; i++) nova((0.3 + i * 0.6) * HORA, { status: 'recebida' });
    for (let i = 0; i < 15; i++) nova((0.6 + i * 0.35) * DIA, {});
    for (let i = 0; i < 4; i++) nova((8 + i * 5) * DIA, {});
    for (let i = 0; i < 150; i++) {
      const ha = (0.2 + i * 0.4) * DIA,
        ficou = Math.min(ha - 0.1 * DIA, entre(2, 70) * HORA);
      nova(ha, {
        status: 'retirada',
        retirada_em: iso(t - ha + ficou),
        retirada_por: um(['O próprio morador', 'O próprio morador', 'O próprio morador', 'Vizinha do 304']),
      });
    }
  }
  const guardar = () => {
    d.versao++;
    try {
      sessionStorage.setItem(GAVETA, JSON.stringify({ d, s, cfg }));
    } catch {
      /* sem gaveta: vale até recarregar */
    }
    avisar('dados');
  };

  // ---------- controles ----------
  const PADRAO = {
    papel: 'portaria',
    aparelho: 'pda',
    internet: 'normal',
    etiqueta: 'normal',
    cupom: 'ultima',
    camera: 'simulada',
    impressora: 'tela',
  };
  let cfg = { ...PADRAO };
  const ouvintes = new Set(),
    avisar = (oque, x) => ouvintes.forEach((f) => f(oque, x));

  // ---------- respostas do banco ----------
  const doMorador = (id) => d.moradores.find((m) => m.id === id),
    zap = (t) => {
      const n = String(t ?? '').replace(/\D/g, '');
      return n.length >= 10 ? '55' + n : null;
    },
    enxuta = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v != null)),
    uma = (e) => {
      if (!e) return null;
      const m = doMorador(e.morador_id);
      return enxuta({
        ...e,
        nome: m?.nome,
        apartamento: m?.apartamento,
        bloco: m?.bloco,
        sem_fone: zap(m?.telefone) ? null : true,
      });
    },
    achar = (id) => d.encomendas.find((e) => e.id === id),
    pendente = (e) => e.status !== 'retirada',
    porChegada = (a, b) => (a.recebida_em < b.recebida_em ? 1 : -1),
    inicioDoDia = () => iso(new Date().setHours(0, 0, 0, 0)),
    inicioDoMes = () => iso(new Date(new Date().getFullYear(), new Date().getMonth(), 1));
  const contagens = () => ({
    recebidas_hoje: d.encomendas.filter((e) => e.recebida_em >= inicioDoDia()).length,
    retiradas_hoje: d.encomendas.filter((e) => e.retirada_em >= inicioDoDia()).length,
    recebidas_mes: d.encomendas.filter((e) => e.recebida_em >= inicioDoMes()).length,
    sem_comprovante: d.encomendas.filter((e) => !pendente(e) && !e.comprovante).length,
  });
  const ultimoAviso = (id) => d.fila.filter((f) => f.encomenda_id === id).at(-1);
  const avisos = () => ({
    na_fila: d.fila.filter((f) => f.situacao === 'na_fila').length,
    enviando: d.fila.filter((f) => f.situacao === 'enviando').length,
    enviados_hoje: d.fila.filter((f) => f.situacao === 'enviado').length,
    trabalhando: !!trabalhando,
    proximo_em: iso(Date.now()),
    com_problema: [],
  });
  const pendentes = () =>
    d.encomendas
      .filter(pendente)
      .sort(porChegada)
      .map((e) => {
        const a = ultimoAviso(e.id)?.situacao;
        return enxuta({ ...uma(e), aviso: ['enviado', 'cancelado'].includes(a) ? null : a });
      });
  const tudo = () => ({
    agora: iso(Date.now()),
    papel: cfg.papel,
    marca: String(d.versao),
    moradores: d.moradores
      .filter((m) => m.ativo)
      .sort((a, b) => (a.apartamento + a.bloco + a.nome < b.apartamento + b.bloco + b.nome ? -1 : 1))
      .map((m) => [m.id, m.nome, m.apartamento, m.bloco, !!zap(m.telefone)]),
    pendentes: pendentes(),
    contagens: contagens(),
    avisos: avisos(),
  });
  const palavras = (t) =>
    limpar(t)
      .split(/[^a-z0-9]+/)
      .filter((p) => p && !['apto', 'ap', 'apartamento', 'bl', 'bloco', 'de', 'da', 'do', 'e'].includes(p));
  const bate = (l, p) =>
    limpar(l.nome).includes(p) ||
    limpar(l.apartamento) === p ||
    semZero(l.bloco) === p.replace(/^0+/, '') ||
    limpar(l.codigo) === p ||
    (/\d/.test(p) && limpar(l.rastreio).includes(p));
  const recusa = (code, message, status = 400) => {
    throw { recusa: { code, message }, status };
  };
  const soGestao = () => cfg.papel === 'gestao' || recusa('42501', 'Só a Gestão pode fazer isso.', 403);
  const operou = (id, tipo, encomenda_id, detalhe) =>
    d.operacoes.push({ id, tipo, encomenda_id, em: iso(Date.now()), papel: cfg.papel, detalhe });
  const operacao = (id) => d.operacoes.find((o) => o.id === id);

  const FUNCOES = {
    v2_abrir: tudo,
    v2_atualizar: ({ p_marca }) =>
      p_marca === String(d.versao) ? { igual: true, agora: iso(Date.now()), avisos: avisos() } : tudo(),
    v2_avisos: avisos,
    v2_telefones: () => Object.fromEntries(d.moradores.filter((m) => m.telefone).map((m) => [m.id, m.telefone])),
    v2_por_codigo({ p_codigo }) {
      const v = d.encomendas.filter((e) => e.codigo === soLetras(p_codigo)).sort(porChegada);
      return uma(v.find(pendente) || v[0]);
    },
    v2_historico({ p_filtro, p_busca, p_antes, p_limite }) {
      const saida = ['retiradas', 'retiradas_hoje', 'sem_comprovante'].includes(p_filtro),
        por = saida ? 'retirada_em' : 'recebida_em',
        desde = { recebidas_hoje: inicioDoDia(), retiradas_hoje: inicioDoDia(), recebidas_mes: inicioDoMes() }[
          p_filtro
        ],
        pal = palavras(p_busca);
      const v = d.encomendas
        .filter((e) => (!saida || !pendente(e)) && (!desde || e[por] >= desde) && (!p_antes || e[por] < p_antes))
        .filter((e) => p_filtro !== 'sem_comprovante' || !e.comprovante)
        .map(uma)
        .filter((l) => pal.every((p) => bate(l, p)))
        .sort((a, b) => (a[por] < b[por] ? 1 : -1))
        .slice(0, p_limite || 50);
      return { linhas: v, mais: v.length === (p_limite || 50) };
    },
    v2_rastro({ p_encomenda_id }) {
      const e = achar(p_encomenda_id),
        ops = d.operacoes.filter((o) => o.encomenda_id === p_encomenda_id),
        v = ops.map((o) =>
          enxuta({
            em: o.em,
            tipo: o.tipo,
            quem: o.papel === 'gestao' ? 'Gestão' : 'Portaria',
            detalhe: o.detalhe,
          }),
        );
      if (!ops.some((o) => o.tipo === 'recebimento')) v.push({ em: e.recebida_em, tipo: 'recebimento' });
      if (e.retirada_em && !ops.some((o) => o.tipo === 'baixa')) v.push({ em: e.retirada_em, tipo: 'baixa' });
      for (const f of d.fila)
        if (f.encomenda_id === p_encomenda_id)
          v.push({ em: f.terminado_em || f.pedido_em, tipo: 'aviso_' + f.situacao, quem: 'Portaria' });
      return v.sort((a, b) => (a.em < b.em ? -1 : 1));
    },
    v2_relatorio({ p_situacao, p_bloco, p_morador, p_dias, p_limite }) {
      const pal = palavras(p_morador),
        v = d.encomendas
          .filter((e) => p_situacao === 'todas' || (p_situacao === 'pendentes') === pendente(e))
          .filter((e) => !p_dias || Date.parse(e.recebida_em) >= Date.now() - p_dias * DIA)
          .sort(porChegada)
          .map(uma)
          .filter((l) => (!p_bloco || limpar(l.bloco) === limpar(p_bloco)) && pal.every((p) => bate(l, p)));
      return { total: v.length, retiradas: v.filter((e) => !pendente(e)).length, linhas: v.slice(0, p_limite) };
    },
    v2_contato: ({ p_encomenda_id }) => ({ numero: zap(doMorador(achar(p_encomenda_id)?.morador_id)?.telefone) }),
    v2_consultar_operacao({ p_id }) {
      const o = operacao(p_id);
      return o
        ? { situacao: 'gravada', tipo: o.tipo, feita_em: o.em, encomenda: uma(achar(o.encomenda_id)) }
        : { situacao: 'nao_gravada' };
    },
    v2_registrar({ p_id, p_morador_id, p_transportadora, p_rastreio, p_obs, p_outra_caixa }) {
      if (operacao(p_id)) return { situacao: achar(p_id) ? 'ja_gravada' : 'excluida', encomenda: uma(achar(p_id)) };
      if (!doMorador(p_morador_id)?.ativo) return { situacao: 'morador_indisponivel' };
      const r = soLetras(p_rastreio),
        igual = r.length >= 8 && !p_outra_caixa && d.encomendas.find((e) => pendente(e) && soLetras(e.rastreio) === r);
      if (igual) return { situacao: 'rastreio_repetido', encomenda: uma(igual) };
      const e = {
        id: p_id,
        codigo: novoCodigo(),
        status: 'recebida',
        morador_id: p_morador_id,
        transportadora: p_transportadora?.trim() || null,
        rastreio: p_rastreio?.trim() || null,
        obs: p_obs?.trim() || null,
        recebida_em: iso(Date.now()),
      };
      d.encomendas.push(e);
      operou(p_id, 'recebimento', p_id);
      proximaEtiqueta();
      guardar();
      return { situacao: 'gravada', encomenda: uma(e) };
    },
    v2_dar_baixa({ p_id, p_encomenda_id, p_retirada_por }) {
      const e = achar(p_encomenda_id);
      if (!e) return { situacao: 'nao_encontrada' };
      if (p_retirada_por != null && !p_retirada_por.trim()) return { situacao: 'falta_nome' };
      if (operacao(p_id)) return { situacao: pendente(e) ? 'desfeita_depois' : 'ja_gravada', encomenda: uma(e) };
      if (!pendente(e)) return { situacao: 'ja_retirada', encomenda: uma(e) };
      operou(p_id, 'baixa', e.id, { status_anterior: e.status });
      Object.assign(e, {
        status: 'retirada',
        retirada_em: iso(Date.now()),
        retirada_por: p_retirada_por?.trim() || 'O próprio morador',
        comprovante: null,
      });
      for (const f of d.fila) if (f.encomenda_id === e.id && f.situacao === 'na_fila') f.situacao = 'cancelado';
      papelNaMesaEm = Date.now() + 3500; // a pessoa troca o papel na frente da câmera
      if (cfg.cupom !== 'ultima') mudar({ cupom: 'ultima' });
      guardar();
      return { situacao: 'baixada', encomenda: uma(e) };
    },
    v2_desfazer_baixa({ p_id, p_encomenda_id }) {
      const e = achar(p_encomenda_id);
      if (!e) return { situacao: 'nao_encontrada' };
      if (pendente(e)) return { situacao: operacao(p_id) ? 'desfeita' : 'ja_pendente', encomenda: uma(e) };
      operou(p_id, 'baixa_desfeita', e.id, { retirada_em: e.retirada_em, retirada_por: e.retirada_por });
      const antes = d.operacoes.filter((o) => o.encomenda_id === e.id && o.tipo === 'baixa').at(-1);
      Object.assign(e, {
        status: antes?.detalhe.status_anterior || 'notificada',
        retirada_em: null,
        retirada_por: null,
        comprovante: null,
      });
      papelNaMesaEm = Date.now() + 3500;
      guardar();
      return { situacao: 'desfeita', encomenda: uma(e) };
    },
    v2_anexar_foto({ p_operacao_id, p_versao }) {
      const o = operacao(p_operacao_id),
        e = o && achar(o.encomenda_id);
      if (!e) return 'operacao_desconhecida';
      const caminho = `${o.tipo === 'baixa' ? 'retirada' : 'recebimento'}/${o.id}${p_versao > 1 ? '-' + p_versao : ''}.jpg`;
      if (!fotos.has(caminho)) return 'foto_nao_chegou';
      if (o.tipo === 'recebimento') e.foto = caminho;
      else if (!pendente(e)) e.comprovante = caminho;
      guardar();
      return 'anexada';
    },
    v2_marcar_impresso({ p_encomenda_id }) {
      const e = achar(p_encomenda_id);
      if (e) e.impresso = true;
      guardar();
      return null;
    },
    v2_excluir({ p_id, p_encomenda_id }) {
      soGestao();
      const i = d.encomendas.findIndex((e) => e.id === p_encomenda_id);
      if (i >= 0) {
        operou(p_id, 'exclusao', p_encomenda_id);
        d.encomendas.splice(i, 1);
        guardar();
      }
      return { situacao: 'excluida' };
    },
    v2_salvar_morador({ p_id, p_nome, p_apartamento, p_bloco, p_telefone }) {
      soGestao();
      const n = {
        nome: String(p_nome ?? '').trim(),
        apartamento: String(p_apartamento ?? '').trim(),
        bloco: p_bloco?.trim() || null,
        telefone: p_telefone?.trim() || null,
      };
      if (!n.nome || !n.apartamento) recusa('22023', 'Preencha apartamento e nome.');
      const outro = d.moradores.find(
        (m) =>
          m.id !== p_id &&
          limpar(m.nome) === limpar(n.nome) &&
          m.apartamento === n.apartamento &&
          (m.bloco || '') === (n.bloco || ''),
      );
      if (outro) return { situacao: 'ja_existe', ativo: outro.ativo };
      let m = doMorador(p_id);
      if (m) Object.assign(m, n);
      else d.moradores.push((m = { id: novoId(), ativo: true, ...n }));
      guardar();
      return { situacao: 'salvo', morador: { ...m } };
    },
    v2_importar_moradores({ p_linhas, p_arquivar, p_aplicar }) {
      soGestao();
      const chave = (m) => [limpar(m.nome), semZero(m.apartamento), semZero(m.bloco)].join('|'),
        ha = new Map(d.moradores.map((m) => [chave(m), m])),
        v = [...new Map(p_linhas.filter((l) => l.nome && l.apartamento).map((l) => [chave(l), l])).values()],
        novos = v.filter((l) => !ha.has(chave(l))),
        mudam = v.filter((l) => ha.has(chave(l)) && l.telefone && l.telefone !== ha.get(chave(l)).telefone),
        vieram = new Set(v.map(chave)),
        saem = d.moradores.filter((m) => m.ativo && !vieram.has(chave(m))),
        rotulo = (m) => `${m.nome} (${m.apartamento}${m.bloco ? ' Bl ' + m.bloco : ''})`;
      const r = {
        linhas: v.length,
        novos: novos.length,
        atualizados: mudam.length,
        telefones_mantidos: v.filter((l) => ha.has(chave(l)) && !l.telefone).length,
        arquivar: saem.length,
        exemplos_novos: novos.slice(0, 5).map(rotulo),
        exemplos_arquivar: saem.slice(0, 5).map(rotulo),
      };
      if (!p_aplicar) return r;
      if (p_arquivar) saem.forEach((m) => (m.ativo = false));
      mudam.forEach((l) => (ha.get(chave(l)).telefone = l.telefone));
      novos.forEach((l) =>
        d.moradores.push({
          id: novoId(),
          nome: l.nome,
          apartamento: String(l.apartamento),
          bloco: l.bloco || null,
          telefone: l.telefone || null,
          ativo: true,
        }),
      );
      guardar();
      return { ...r, aplicado: true, arquivados: p_arquivar ? saem.length : 0 };
    },
    v2_avisar({ p_tipo, p_encomenda_id, p_fora_de_hora }) {
      const h = new Date().getHours();
      if (!p_fora_de_hora && (h < 8 || h >= 20)) return { situacao: 'fora_do_horario', avisos: avisos() };
      const alvo = d.encomendas.filter(
          (e) =>
            pendente(e) &&
            (p_encomenda_id
              ? e.id === p_encomenda_id
              : p_tipo === 'reaviso'
                ? Date.parse(e.recebida_em) <= Date.now() - 7 * DIA
                : e.status === 'recebida') &&
            !d.fila.some((f) => f.encomenda_id === e.id && ['na_fila', 'enviando'].includes(f.situacao)),
        ),
        com = alvo.filter((e) => zap(doMorador(e.morador_id)?.telefone));
      for (const e of com)
        d.fila.push({
          n: ++d.avisoN,
          encomenda_id: e.id,
          tipo: Date.parse(e.recebida_em) <= Date.now() - 7 * DIA ? 'reaviso' : 'chegada',
          situacao: 'na_fila',
          pedido_em: iso(Date.now()),
        });
      guardar();
      return { situacao: 'ok', postos: com.length, sem_telefone: alvo.length - com.length, avisos: avisos() };
    },
    v2_marcar_avisada({ p_encomenda_id }) {
      const e = achar(p_encomenda_id);
      if (e.status === 'recebida') e.status = 'notificada';
      guardar();
      return { situacao: 'avisada', encomenda: uma(e) };
    },
    v2_parar_avisos() {
      const v = d.fila.filter((f) => f.situacao === 'na_fila');
      v.forEach((f) => (f.situacao = 'cancelado'));
      guardar();
      return { situacao: 'ok', parados: v.length, avisos: avisos() };
    },
  };

  // ---------- o envio dos avisos, bem mais rápido que o de verdade ----------
  let trabalhando = false;
  async function trabalharFila() {
    if (trabalhando) return;
    trabalhando = true;
    try {
      let f;
      await dormir(1500);
      while ((f = d.fila.find((x) => x.situacao === 'na_fila'))) {
        f.situacao = 'enviando';
        await dormir(900);
        const e = achar(f.encomenda_id),
          l = uma(e);
        f.situacao = 'enviado';
        f.terminado_em = iso(Date.now());
        if (e.status === 'recebida') e.status = 'notificada';
        avisar(
          'mensagem',
          `Olá ${l.nome}! 📦\n\n${f.tipo === 'reaviso' ? 'Passando pra lembrar: a encomenda' : 'Chegou uma encomenda para'} ${f.tipo === 'reaviso' ? 'do' : 'o'} apartamento ${l.apartamento} Bl ${l.bloco} ${f.tipo === 'reaviso' ? 'continua aguardando retirada ' : ''}na portaria do Spazio Montero.\n\nCódigo de retirada: ${l.codigo}`,
        );
        guardar();
        await dormir(2200);
      }
    } finally {
      trabalhando = false;
    }
  }

  // ---------- o que está na frente da câmera ----------
  const fotos = new Map();
  let etiqueta = null,
    papelNaMesaEm = 0;
  function proximaEtiqueta(qual = 'normal') {
    const ativos = d.moradores.filter((m) => m.ativo && !/^Marina Sou/.test(m.nome)),
      m = um(ativos),
      base = {
        nome: semAcento(m.nome).toUpperCase(),
        apartamento: m.apartamento,
        bloco: m.bloco,
        transportadora: um(ENTREGA),
        rastreio: rastreio(),
      };
    const ultima = d.encomendas.filter(pendente).sort(porChegada)[0];
    etiqueta = {
      normal: base,
      sem_bloco: { ...base, bloco: '' },
      parecido: { ...base, nome: 'MARINA S. EXEMPLAR', apartamento: '302', bloco: '' },
      ilegivel: { nome: '', apartamento: '', bloco: '', transportadora: '', rastreio: '', borrada: base },
      desconhecido: { ...base, nome: 'VISITANTE FICTICIO SOBRINHO' },
      repetida: ultima
        ? {
            nome: semAcento(uma(ultima).nome).toUpperCase(),
            apartamento: uma(ultima).apartamento,
            bloco: uma(ultima).bloco,
            transportadora: ultima.transportadora,
            rastreio: ultima.rastreio,
          }
        : base,
    }[qual];
    if (cfg.etiqueta !== qual) mudar({ etiqueta: qual });
    avisar('cena');
  }
  function cena(tela) {
    if (tela === 'receber') return { tipo: 'etiqueta', dados: etiqueta };
    if (tela !== 'baixa' || Date.now() < papelNaMesaEm) return { tipo: 'mesa' };
    if (cfg.cupom === 'transportadora') return { tipo: 'qr', texto: 'https://rastreio.invalid/BR123456789' };
    const v = d.encomendas.slice().sort(porChegada),
      e =
        cfg.cupom === 'entregue'
          ? v.filter((x) => !pendente(x)).sort((a, b) => (a.retirada_em < b.retirada_em ? 1 : -1))[0]
          : v.filter(pendente)[cfg.cupom === 'outra' ? 7 : 0];
    return e ? { tipo: 'cupom', encomenda: uma(e) } : { tipo: 'mesa' };
  }

  // ---------- a "internet" ----------
  const json = (x, status = 200) => new Response(JSON.stringify(x ?? null), { status }),
    TEMPO = { 'ler-etiqueta': 2300, 'enviar-avisos': 90, foto: 170, rpc: 80 };
  let caiu = new Set();
  async function pedir(url, op = {}) {
    const caminho = url.slice(ENDERECO.length),
      nome = caminho.split('/').pop(),
      tipo = /\/storage\//.test(caminho) ? 'foto' : TEMPO[nome] ? nome : 'rpc';
    const esperar = async (ms) => {
      await dormir(ms);
      if (op.signal?.aborted) throw new DOMException('interrompido', 'AbortError');
    };
    if (cfg.internet === 'sem') {
      await esperar(150);
      throw new TypeError('Failed to fetch');
    }
    const lenta = cfg.internet === 'lenta' ? 1800 : 0;
    await esperar(60 + TEMPO[tipo] * (0.8 + Math.random() * 0.4) + lenta);
    if (tipo === 'foto') {
      const arq = decodeURIComponent(caminho.split('/comprovantes/')[1]);
      if (op.method === 'POST') {
        fotos.set(arq, op.body);
        return json({ Key: arq });
      }
      return new Response(fotos.get(arq) || (await fotoAntiga(arq)));
    }
    const args = JSON.parse(op.body || '{}');
    if (nome === 'ler-etiqueta') {
      const { borrada, ...dados } = etiqueta;
      return json({ ok: true, dados });
    }
    if (nome === 'enviar-avisos') {
      if (args.acao === 'teste') avisar('mensagem', 'Teste da Central de Encomendas ✅');
      else trabalharFila();
      return json({ ok: true });
    }
    let r;
    try {
      r = FUNCOES[nome](args);
    } catch (e) {
      if (!e?.recusa) throw e;
      return json(e.recusa, e.status);
    }
    const grava = ['v2_registrar', 'v2_dar_baixa'].includes(nome);
    if (cfg.internet === 'cai' && grava && !caiu.has(args.p_id)) {
      caiu.add(args.p_id); // gravou, mas a resposta se perdeu no caminho
      throw new TypeError('Failed to fetch');
    }
    return json(r);
  }
  /** Fotos dos registros que já existiam: o aparelho desenha uma na hora. */
  let fotoAntiga = async () => new Blob([]);

  function mudar(x) {
    Object.assign(cfg, x);
    guardar();
    avisar('controles');
  }
  function recomecar() {
    cfg = { ...PADRAO, aparelho: cfg.aparelho, camera: cfg.camera, impressora: cfg.impressora };
    fotos.clear();
    caiu = new Set();
    comecar();
    papelNaMesaEm = 0;
    proximaEtiqueta();
    guardar();
    avisar('controles');
  }
  try {
    const g = JSON.parse(sessionStorage.getItem(GAVETA));
    if (g?.d?.encomendas?.length) {
      ({ d } = g);
      ({ s } = g);
      cfg = { ...PADRAO, ...g.cfg, internet: 'normal' };
      d.fila.forEach((f) => f.situacao === 'enviando' && (f.situacao = 'na_fila'));
    }
  } catch {
    /* sem gaveta */
  }
  if (!d) comecar();
  proximaEtiqueta(cfg.etiqueta);
  return {
    ENDERECO,
    pedir,
    cena,
    mudar,
    recomecar,
    proximaEtiqueta,
    ouvir: (f) => ouvintes.add(f),
    esquecer: (f) => ouvintes.delete(f),
    avisar,
    desenharFotoAntiga: (f) => {
      fotoAntiga = f;
    },
    encomendaDaFoto: (arq) => uma(d.encomendas.find((e) => e.foto === arq || e.comprovante === arq)),
    get cfg() {
      return cfg;
    },
  };
})();
