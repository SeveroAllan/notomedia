/**
 * Varredura de retenção/apagamento: remove a THREAD INTEIRA (conversa, memória da pessoa, seguimentos, estado) do checkpoint.
 * Remove quando (1) a pessoa pediu e confirmou o apagamento, ou (2) a retenção venceu, só para telefones listados pelo operador.
 * Sem telefones listados, só o apagamento a pedido age. Só registra contagem no log, nunca conteúdo.
 */
import type { CheckpointerHarness } from './checkpointer-harness.js';

export interface DepsVarredura {
  readonly checkpointer: CheckpointerHarness;
  readonly retencaoDias: number;
  readonly telefonesComRetencao: readonly string[];
  readonly agora?: () => Date;
}

export function executarVarreduraRetencao(d: DepsVarredura): number {
  const ids = d.checkpointer.listarParaApagar((d.agora ?? (() => new Date()))(), d.retencaoDias, d.telefonesComRetencao);
  return ids.filter(id => d.checkpointer.apagarThread(id)).length;
}

export function iniciarVarreduraRetencao(d: DepsVarredura, intervaloMs = 60_000): () => void {
  const t = setInterval(() => {
    try { const n = executarVarreduraRetencao(d); if (n > 0) console.log(`[Noto Harness Studio] Retenção: ${n} conversa(s) apagada(s)`); } catch { /* tenta no próximo ciclo */ }
  }, intervaloMs);
  t.unref();
  return () => clearInterval(t);
}
