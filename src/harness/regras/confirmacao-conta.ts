/**
 * Decisão determinística de criar a conta do contratante: primeiro pergunta, só cria
 * quando o contratante confirma num turno seguinte. O modelo nunca dispara a criação.
 */

import type { PlannerDecisao } from './harness-schemas.js';

const REGEX_NEGACAO = /\b(n[aã]o|nao|calma|espera\w*|depois|ainda\s+n[aã]o|cancela\w*)\b/i;
const REGEX_AFIRMACAO = /\b(sim|pode|quero|bora|vamos|confirmo|confirmado|ok|isso|claro|combinado|fechado)\b/i;

export const ehAfirmacao = (texto: string): boolean => REGEX_AFIRMACAO.test(texto) && !REGEX_NEGACAO.test(texto);

export type AcaoConta = 'perguntar_confirmacao' | 'criar' | 'nenhuma';

export function decidirAcaoConta(params: {
  classificacao: PlannerDecisao['classificacao_assunto'];
  textoTurno: string;
  contaExiste: boolean;
  aguardandoConfirmacao: boolean;
}): AcaoConta {
  if (params.contaExiste) return 'nenhuma';
  if (params.aguardandoConfirmacao && ehAfirmacao(params.textoTurno)) return 'criar';
  if (params.classificacao === 'contratacao' && !params.aguardandoConfirmacao) return 'perguntar_confirmacao';
  return 'nenhuma';
}
