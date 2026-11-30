/**
 * Política única (negócio, sem ler ambiente) de silêncio operacional do Noto:
 * o contratante recebe confirmação curta, execução e resultado, nunca o passo a
 * passo. Fica separada para que watchdog, subagentes, worker e filtro de saída
 * dependam da mesma decisão sem importar uns aos outros.
 */

/** Texto de andamento intermediário ("tô abrindo...", "já conferi 5...") nunca vai ao WhatsApp. */
export const ENVIAR_ANDAMENTO_INTERMEDIARIO = false;

/** Texto de espera pré-LLM ("já estou olhando isso aqui") nunca vai ao WhatsApp; só a reação 👀. */
export const ENVIAR_ABERTURA_TEXTUAL_DE_ESPERA = false;

/** Variações curtas e naturais quando uma pesquisa passa para segundo plano; evita repetir sempre a mesma frase. */
export const CONFIRMACOES_SEGUNDO_PLANO = [
  'Vou olhar isso aqui e já te aviso.',
  'Deixa eu conferir aqui e já te retorno.',
  'Vou checar isso agora e já te falo.'
] as const;

export function escolherConfirmacaoSegundoPlano(semente?: string): string {
  if (!semente) return CONFIRMACOES_SEGUNDO_PLANO[0];
  let hash = 0;
  for (let i = 0; i < semente.length; i++) {
    hash = (hash * 31 + semente.charCodeAt(i)) >>> 0;
  }
  return CONFIRMACOES_SEGUNDO_PLANO[hash % CONFIRMACOES_SEGUNDO_PLANO.length]!;
}
