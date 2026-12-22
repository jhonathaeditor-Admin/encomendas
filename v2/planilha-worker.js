// Lê Excel ou CSV fora da tela principal, sempre como TEXTO: "01" não vira 1 e "101-02" não vira data.
importScripts('libs/xlsx.full.min.js');
function lerCsv(bytes) {
  // aceita vírgula, ponto e vírgula ou tabulação; UTF-8 ou o padrão antigo do Windows
  let t;
  try {
    t = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    t = new TextDecoder('windows-1252').decode(bytes);
  }
  t = t.replace(/^\uFEFF/, '');
  const primeira = t.split(/\r?\n/, 1)[0],
    sep = [';', '\t', ','].map((s) => [primeira.split(s).length, s]).sort((a, b) => b[0] - a[0])[0][1],
    linhas = [];
  let campo = '',
    linha = [],
    dentro = false;
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (dentro) {
      if (c === '"') {
        if (t[i + 1] === '"') {
          campo += '"';
          i++;
        } else dentro = false;
      } else campo += c;
    } else if (c === '"' && campo === '') dentro = true;
    else if (c === sep) {
      linha.push(campo);
      campo = '';
    } else if (c === '\n') {
      linha.push(campo.replace(/\r$/, ''));
      linhas.push(linha);
      linha = [];
      campo = '';
    } else campo += c;
  }
  if (campo || linha.length) {
    linha.push(campo);
    linhas.push(linha);
  }
  return linhas;
}
onmessage = async ({ data }) => {
  try {
    const b = await data.arrayBuffer();
    let v;
    if (/\.(csv|txt)$/i.test(data.name)) v = lerCsv(b);
    else {
      const w = XLSX.read(b, { type: 'array', cellFormula: false, cellHTML: false }),
        s = w.Sheets[w.SheetNames[0]];
      // telefone digitado como número aparece como 5,51E+12 no texto da célula: vale o número inteiro
      for (const k in s)
        if (s[k]?.t === 'n' && /E\+/i.test(s[k].w || '') && Number.isSafeInteger(s[k].v)) s[k].w = String(s[k].v);
      v = XLSX.utils.sheet_to_json(s, { header: 1, raw: false, defval: '', blankrows: false });
    }
    v = v.map((l) => l.map((c) => String(c ?? '').trim())).filter((l) => l.some(Boolean));
    const [topo = [], ...linhas] = v;
    postMessage({ colunas: topo.map((c, i) => c || `Coluna ${i + 1}`), linhas });
  } catch {
    postMessage({ erro: true });
  }
};
