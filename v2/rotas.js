// Troca de telas. Cada tela tem um endereço (#receber, #baixa…): o Voltar do Android funciona e dá para guardar atalho na tela inicial.
let trocar = () => {};
export const quandoTrocar = (fn) => {
  trocar = fn;
};
export const rota = () => ({ nome: location.hash.slice(1) || 'inicio', dados: history.state?.dados ?? null });

/** Abre uma tela. O Voltar leva ao Início, ou à tela de onde se veio quando empilhar = true. */
export function ir(nome, dados = null, { empilhar = false } = {}) {
  const atual = rota().nome,
    sobre = history.state?.sobre || 0;
  const doInicio = !!history.state?.doInicio; // a tela de baixo é o Início? (não é, se a página abriu por um atalho)
  if (nome === 'inicio' && sobre === 1 && doInicio) return history.back();
  const nova = empilhar || atual === 'inicio';
  history[nova ? 'pushState' : 'replaceState'](
    { dados, sobre: nova ? sobre + 1 : sobre, doInicio: nova ? atual === 'inicio' : doInicio },
    '',
    '#' + nome,
  );
  trocar();
}
/** Troca o que está guardado para a tela atual (o Voltar e o recarregar devolvem o mesmo filtro). */
export const lembrar = (dados) => history.replaceState({ ...history.state, dados }, '');
