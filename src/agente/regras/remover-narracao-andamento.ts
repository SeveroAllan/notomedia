/**
 * Filtro puro e global contra "falação de andamento" na saída final do Noto
 * ("tô abrindo as conversas", "sigo conferindo", "já conferi 5", "assim que
 * fechar a leitura te trago tudo"). Só remove a frase quando sobra conteúdo real;
 * uma mensagem composta apenas por narração é preservada (confirmação única).
 */

const VERBOS_PROCESSO_GERUNDIO =
  'descendo|abrindo|conferindo|olhando|verificando|procurando|pesquisando|buscando|consultando|checando|lendo|varrendo|terminando|fechando|analisando|revisando|passando|subindo|percorrendo|mapeando|cruzando|executando';

const VERBOS_PROCESSO_INFINITIVO =
  'conferir|verificar|olhar|checar|procurar|abrir|descer|ler|varrer|consultar|buscar|pesquisar';

const PADROES_NARRACAO: readonly RegExp[] = [
  new RegExp(`^(?:ja\\s+)?(?:to|tou|estou|estamos|sigo|seguimos|continuo)\\s+(?:\\w+\\s+){0,3}?(?:${VERBOS_PROCESSO_GERUNDIO})\\b`),
  /^ja\s+(?:conferi|abri|li|olhei|verifiquei)\s+\d+/,
  new RegExp(`^(?:vou|vamos|deixa\\s+eu|deixe-me)\\s+(?:\\w+\\s+){0,2}?(?:${VERBOS_PROCESSO_INFINITIVO})\\b`),
  /^(?:assim\s+que|quando)\s+(?:eu\s+)?(?:fechar|terminar|concluir|acabar)\b/
];

function normalizar(texto: string): string {
  return texto.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
}

export function ehNarracaoDeAndamento(frase: string): boolean {
  const norm = normalizar(frase);
  if (!norm) return false;
  const ehIntencaoFutura = /^(?:vou|vamos|deixa\s+eu|deixe-me)\b/.test(norm);
  // "Vou conferir a consulta de 28/09" cita um alvo concreto: é compromisso, não narração.
  if (ehIntencaoFutura && /\d/.test(norm)) return false;
  return PADROES_NARRACAO.some(p => p.test(norm));
}

export function removerNarracaoDeAndamento(texto: string): string {
  if (!texto.trim() || texto.trim().startsWith('{')) return texto;

  const linhasMantidas: string[] = [];
  for (const linha of texto.split('\n')) {
    const frases = linha.split(/(?<=[.!?])\s+/).map(f => f.trim()).filter(Boolean);
    const mantidas = frases.filter(f => !ehNarracaoDeAndamento(f));
    if (mantidas.length) linhasMantidas.push(mantidas.join(' '));
  }

  const resultado = linhasMantidas.join('\n').trim();
  return resultado || texto;
}
