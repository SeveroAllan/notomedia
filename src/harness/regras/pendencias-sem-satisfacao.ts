/**
 * Trabalho aberto sem nenhuma fala nossa há tempo demais. Quando o contratante
 * volta com uma saudação, o sintetizador recebe esta lista e dá a satisfação
 * (andamento real, sem inventar). Puro: sem relógio nem I/O.
 */

import type { MensagemMemoriaRecente, TrabalhoThread } from '../io/checkpointer-harness.js';

export const LIMIAR_SEM_SATISFACAO_MS = 3 * 60 * 1000;

export interface PendenciaSemSatisfacao {
  readonly titulo: string;
  readonly status: 'em_execucao' | 'concluida';
  readonly ha_minutos: number;
  readonly resumo_resultado: string | null;
}

export function pendenciasSemSatisfacaoHa(params: {
  trabalho: readonly TrabalhoThread[];
  memoria: readonly MensagemMemoriaRecente[];
  agora: Date;
  limiarMs?: number;
}): PendenciaSemSatisfacao[] {
  const limiar = params.limiarMs ?? LIMIAR_SEM_SATISFACAO_MS;
  const agora = params.agora.getTime();
  const ultimaFalaNoto = Math.max(0, ...params.memoria.filter(m => m.papel === 'noto').map(m => Date.parse(m.timestamp) || 0));
  if (ultimaFalaNoto > 0 && agora - ultimaFalaNoto < limiar) return [];
  return params.trabalho
    .filter((t): t is TrabalhoThread & { status: 'em_execucao' | 'concluida' } => t.status !== 'finalizada')
    .filter(t => agora - Date.parse(t.iniciado_em) >= limiar)
    .map(t => ({ titulo: t.titulo, status: t.status, ha_minutos: Math.floor((agora - Date.parse(t.iniciado_em)) / 60000), resumo_resultado: t.resumo_resultado }));
}
