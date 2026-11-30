/**
 * Reação do Noto a uma mensagem do contratante: só quando faz sentido, como numa
 * conversa natural. Saudação e conversa solta não recebem reação.
 */

const REGEX_AGRADECIMENTO = /\b(obrigad[oa]s?|brigad[oa]|valeu|vlw|muito\s+grato|agrade[cç]o)\b/i;
const REGEX_PEDIDO_TRABALHO = /\b(nota|nfs-?e|emit\w*|reemit\w*|confer\w*|verific\w*|consult\w*|status|reenvi\w*|manda\w*|envi\w*|cancel\w*|exclu\w*)\b/i;

export const REACAO_PEDIDO = '👀';
export const REACAO_AGRADECIMENTO = '❤️';

export function escolherReacao(texto: string): string | null {
  if (REGEX_PEDIDO_TRABALHO.test(texto)) return REACAO_PEDIDO;
  if (REGEX_AGRADECIMENTO.test(texto)) return REACAO_AGRADECIMENTO;
  return null;
}
