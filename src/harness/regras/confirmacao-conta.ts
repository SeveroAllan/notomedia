/** Código aplica a confirmação semântica do planner, nunca interpreta palavras. */
import type { PlannerDecisao, InterpretacaoTurno } from './harness-schemas.js';
export type AcaoConta = 'perguntar_confirmacao' | 'criar' | 'nenhuma';
export function decidirAcaoConta(p: {
  classificacao: PlannerDecisao['classificacao_assunto'];
  confirmacao: InterpretacaoTurno['confirmacao_conta'];
  referenciasValidas: boolean;
  contaExiste: boolean;
  aguardandoConfirmacao: boolean;
}): AcaoConta {
  if (p.contaExiste) return 'nenhuma';
  if (p.aguardandoConfirmacao && p.confirmacao === 'confirmada' && p.referenciasValidas) return 'criar';
  if (p.classificacao === 'contratacao' && !p.aguardandoConfirmacao) return 'perguntar_confirmacao';
  return 'nenhuma';
}
