/**
 * Conecta o repositório durável `noto_acoes_agendadas` às ferramentas do
 * Orquestrador e ao registro automático de `proximaAcaoAutomatica` devolvida
 * pelos subagentes/especialistas, sem duplicar essa ponte em `server.ts` e
 * `dev-local-start.ts`.
 */

import type pg from 'pg';
import { PostgresAcoesAgendadasRepositorio } from './acoes-agendadas-repositorio.js';
import type { DependenciasAgendaAutonoma } from './ferramentas-agenda-autonoma.js';
import {
  calcularProximoHorarioExecucaoMs,
  converterProximaAcaoParaAgendamento,
  normalizarChaveDedupAcao
} from './regras/normalizar-acao-agendada.js';
import type { OportunidadeRelacionada, ProximaAcaoAutomatica } from './subagentes/contratos-pesquisa.js';

export function criarDependenciasAgendaAutonomaConta(entrada: {
  readonly pool: Pick<pg.Pool, 'query'>;
  readonly contaId: string;
  readonly telefoneContratante: string | null;
}): DependenciasAgendaAutonoma & {
  aoDetectarProximaAcaoSubagente: (evento: {
    origem: string;
    proximaAcao: ProximaAcaoAutomatica;
    oportunidades: readonly OportunidadeRelacionada[];
  }) => Promise<void>;
} {
  const repo = new PostgresAcoesAgendadasRepositorio(entrada.pool);

  return {
    agendarRetornoOuVerificacao: async params => {
      const atraso = Math.max(5, Math.min(10_080, Math.round(params.atrasoMinutos)));
      const repetir = params.tipo === 'verificar_periodicamente'
        ? Math.max(10, Math.min(10_080, Math.round(params.repetirACadaMinutos ?? atraso)))
        : null;
      const maxExecucoes = params.tipo === 'verificar_periodicamente'
        ? Math.max(1, Math.min(24, Math.round(params.maxExecucoes ?? 6)))
        : 1;
      const executarEmMs = calcularProximoHorarioExecucaoMs({
        atrasoMinutos: atraso,
        requerContato: params.requerContatoComUsuarioAoDespertar
      });
      return repo.agendar({
        contaId: entrada.contaId,
        telefoneContratante: entrada.telefoneContratante,
        origem: 'orquestrador',
        tipo: params.tipo,
        motivo: params.motivo,
        objetivo: params.objetivo,
        alvo: params.alvo ?? null,
        chaveDedup: normalizarChaveDedupAcao({
          motivo: params.motivo,
          alvo: params.alvo ?? null,
          objetivo: params.objetivo
        }),
        oportunidades: [],
        executarEmIso: new Date(executarEmMs).toISOString(),
        repetirACadaMin: repetir,
        maxExecucoes,
        requerContato: params.requerContatoComUsuarioAoDespertar,
        condicaoParada: params.condicaoParada ?? null
      });
    },
    listarOuCancelarAgendamentos: async params => {
      let cancelados = 0;
      if (params.acao === 'cancelar') {
        cancelados = await repo.cancelar(entrada.contaId, {
          id: params.agendamentoId,
          alvo: params.alvo,
          motivo: params.motivo
        });
      }
      const agendamentos = await repo.listarPendentesConta(entrada.contaId, 12);
      return { ok: true, ...(params.acao === 'cancelar' ? { cancelados } : {}), agendamentos };
    },
    aoDetectarProximaAcaoSubagente: async evento => {
      const dto = converterProximaAcaoParaAgendamento({
        proximaAcao: evento.proximaAcao,
        origem: evento.origem,
        oportunidades: evento.oportunidades
      });
      if (!dto) return;
      await repo.agendar({
        ...dto,
        contaId: entrada.contaId,
        telefoneContratante: entrada.telefoneContratante
      });
    }
  };
}
