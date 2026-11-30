/**
 * Checkpointer e barramento de eventos em tempo real para o Studio. Persiste
 * snapshots por `thread_id`, histórico sequencial de decisões no painel
 * direito e interrupts de aprovação humana (HITL).
 */

import { EventEmitter } from 'node:events';
import type { EstadoVisualFluxo } from '../regras/construir-estado-studio.js';
import { construirNosStudio } from '../regras/construir-estado-studio.js';
import type { StudioNode, StudioPainelEtapa } from '../regras/harness-schemas.js';

export interface InterruptHitlPendente {
  readonly interrupt_id: string;
  readonly thread_id: string;
  readonly motivo: string;
  readonly acao_proposta: Record<string, unknown>;
  readonly status: 'pendente' | 'aprovado' | 'rejeitado';
  readonly criado_em: string;
}

export interface MensagemMemoriaRecente {
  readonly papel: 'contratante' | 'noto';
  readonly texto: string;
  readonly timestamp: string;
}

export interface TrabalhoThread {
  readonly subtarefa_id: string;
  readonly titulo: string;
  readonly objetivo: string;
  readonly permissoes: readonly string[];
  readonly status: 'em_execucao' | 'concluida';
  readonly resumo_resultado: string | null;
}

export interface EstadoContaThread {
  whatsapp_web_conectado: boolean;
  modo_conexao_preferido: 'qr' | 'codigo' | null;
}

export interface EstadoThreadStudio {
  readonly thread_id: string;
  readonly atualizado_em: string;
  visual: EstadoVisualFluxo;
  nos: StudioNode[];
  etapas: StudioPainelEtapa[];
  interrupts: InterruptHitlPendente[];
  memoria_recente: MensagemMemoriaRecente[];
  trabalho: TrabalhoThread[];
  estado_conta: EstadoContaThread;
}

export class CheckpointerHarness {
  private readonly threads = new Map<string, EstadoThreadStudio>();
  private readonly emitter = new EventEmitter();

  obterOuCriar(threadId: string): EstadoThreadStudio {
    const existente = this.threads.get(threadId);
    if (existente) return existente;
    const visual: EstadoVisualFluxo = { statusPorNo: {} };
    const criado: EstadoThreadStudio = {
      thread_id: threadId,
      atualizado_em: new Date().toISOString(),
      visual,
      nos: construirNosStudio(visual),
      etapas: [],
      interrupts: [],
      memoria_recente: [],
      trabalho: [],
      estado_conta: { whatsapp_web_conectado: false, modo_conexao_preferido: null }
    };
    this.threads.set(threadId, criado);
    return criado;
  }

  atualizarEstadoConta(threadId: string, patch: Partial<EstadoContaThread>): EstadoContaThread {
    const estado = this.obterOuCriar(threadId);
    estado.estado_conta = { ...estado.estado_conta, ...patch };
    this.emitir(threadId, estado);
    return estado.estado_conta;
  }

  obterMemoriaRecente(threadId: string, limite = 8): MensagemMemoriaRecente[] {
    const estado = this.obterOuCriar(threadId);
    return estado.memoria_recente.slice(-limite);
  }

  obterTrabalho(threadId: string): TrabalhoThread[] {
    return [...this.obterOuCriar(threadId).trabalho].slice(-12);
  }

  registrarTrabalho(threadId: string, itens: TrabalhoThread[]): void {
    const estado = this.obterOuCriar(threadId);
    estado.trabalho.push(...itens);
  }

  concluirTrabalho(threadId: string, ids: readonly string[], resumoPorId: Record<string, string> = {}): void {
    const estado = this.obterOuCriar(threadId);
    estado.trabalho = estado.trabalho.map(t =>
      ids.includes(t.subtarefa_id) && t.status === 'em_execucao'
        ? { ...t, status: 'concluida' as const, resumo_resultado: resumoPorId[t.subtarefa_id] ?? null }
        : t
    );
  }

  registrarMensagemMemoria(threadId: string, papel: 'contratante' | 'noto', texto: string): void {
    const limpo = texto.trim();
    if (!limpo) return;
    const estado = this.obterOuCriar(threadId);
    estado.memoria_recente.push({ papel, texto: limpo, timestamp: new Date().toISOString() });
    if (estado.memoria_recente.length > 20) {
      estado.memoria_recente.splice(0, estado.memoria_recente.length - 20);
    }
  }

  listarThreads(): Array<{ thread_id: string; atualizado_em: string; total_etapas: number; pendentes_hitl: number }> {
    return [...this.threads.values()].map(t => ({
      thread_id: t.thread_id,
      atualizado_em: t.atualizado_em,
      total_etapas: t.etapas.length,
      pendentes_hitl: t.interrupts.filter(i => i.status === 'pendente').length
    }));
  }

  atualizarVisual(threadId: string, patch: Partial<EstadoVisualFluxo>): EstadoThreadStudio {
    const estado = this.obterOuCriar(threadId);
    estado.visual = {
      ...estado.visual,
      ...patch,
      statusPorNo: { ...estado.visual.statusPorNo, ...(patch.statusPorNo ?? {}) }
    };
    estado.nos = construirNosStudio(estado.visual);
    this.emitir(threadId, estado);
    return estado;
  }

  registrarEtapa(threadId: string, etapa: StudioPainelEtapa): EstadoThreadStudio {
    const estado = this.obterOuCriar(threadId);
    estado.etapas.push(etapa);
    this.emitir(threadId, estado);
    return estado;
  }

  registrarInterrupt(threadId: string, interrupt: InterruptHitlPendente): void {
    const estado = this.obterOuCriar(threadId);
    estado.interrupts.push(interrupt);
    this.emitir(threadId, estado);
  }

  resolverInterrupt(threadId: string, interruptId: string, aprovado: boolean): InterruptHitlPendente | null {
    const estado = this.obterOuCriar(threadId);
    const idx = estado.interrupts.findIndex(i => i.interrupt_id === interruptId);
    if (idx < 0) return null;
    const atual = estado.interrupts[idx]!;
    const atualizado: InterruptHitlPendente = {
      ...atual,
      status: aprovado ? 'aprovado' : 'rejeitado'
    };
    estado.interrupts[idx] = atualizado;
    this.emitir(threadId, estado);
    return atualizado;
  }

  assinar(threadId: string, listener: (estado: EstadoThreadStudio) => void): () => void {
    const evento = `thread:${threadId}`;
    this.emitter.on(evento, listener);
    return () => this.emitter.off(evento, listener);
  }

  private emitir(threadId: string, estado: EstadoThreadStudio): void {
    (estado as { atualizado_em: string }).atualizado_em = new Date().toISOString();
    this.emitter.emit(`thread:${threadId}`, estado);
  }
}
