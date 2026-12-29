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
  const dica = /^sep=(.)\r?\n/i.exec(t); // linha que o Excel põe para dizer qual é o separador
  if (dica) t = t.slice(dica[0].length);
  const primeira = t.split(/\r?\n/, 1)[0],
    sep = dica?.[1] || [';', '\t', ','].map((s) => [primeira.split(s).length, s]).sort((a, b) => b[0] - a[0])[0][1],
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
      const w = XLSX.read(b, { type: 'array', cellFormula: false, cellHTML: false, cellNF: true }),
        s = w.Sheets[w.SheetNames[0]];
      // número inteiro: vale o número, e não o jeito de mostrar (5,51E+12 num telefone, 101,00 ou 1.204 num apartamento); "01" continua "01"
      for (const k in s) {
        const c = s[k];
        if (c?.t !== 'n' || !Number.isSafeInteger(c.v) || c.v < 0 || (c.z && XLSX.SSF.is_date(c.z))) continue;
        if (!/^\d+$/.test(c.w || '')) c.w = String(c.v);
      }
      v = XLSX.utils.sheet_to_json(s, { header: 1, raw: false, defval: '', blankrows: false });
    }
    v = v.map((l) => l.map((c) => String(c ?? '').trim())).filter((l) => l.some(Boolean));
    const [topo = [], ...linhas] = v;
    postMessage({ colunas: topo.map((c, i) => c || `Coluna ${i + 1}`), linhas });
  } catch {
    postMessage({ erro: true });
  }
};
