/**
 * Regras puras para normalizar prazos, chaves de deduplicação e janelas de
 * horário comercial (São Paulo) de ações autônomas e verificações periódicas
 * agendadas pelo próprio Noto ou sugeridas por subagentes em `proximaAcaoAutomatica`.
 */

import { obterRelogioSp } from '../rotina-proativa-regras.js';
import type { OportunidadeRelacionada, ProximaAcaoAutomatica } from '../subagentes/contratos-pesquisa.js';

export const ATRASO_PADRAO_UNICO_MIN = 60;
export const ATRASO_PADRAO_PERIODICO_MIN = 120;
export const MIN_ATRASO_MINUTOS = 5;
export const MAX_ATRASO_MINUTOS = 10_080;
export const MIN_REPETICAO_MINUTOS = 10;
export const MAX_REPETICAO_MINUTOS = 10_080;
export const MAX_EXECUCOES_PADRAO_PERIODICO = 6;
export const MAX_EXECUCOES_TETO = 24;

export type TipoAcaoAgendada = 'agendar_retorno_unico' | 'verificar_periodicamente' | 'retomar_apos_evento';

export interface EntradaNormalizadaAcaoAgendada {
  readonly origem: string;
  readonly tipo: TipoAcaoAgendada;
  readonly motivo: string;
  readonly objetivo: string;
  readonly alvo: string | null;
  readonly chaveDedup: string;
  readonly oportunidades: readonly OportunidadeRelacionada[];
  readonly executarEmIso: string;
  readonly repetirACadaMin: number | null;
  readonly maxExecucoes: number;
  readonly requerContato: boolean;
  readonly condicaoParada: string | null;
}

function limitarInteiro(valor: number | null | undefined, min: number, max: number, fallback: number): number {
  if (typeof valor !== 'number' || !Number.isFinite(valor)) return fallback;
  return Math.max(min, Math.min(max, Math.round(valor)));
}

export function normalizarChaveDedupAcao(entrada: {
  motivo: string;
  alvo?: string | null;
  objetivo: string;
}): string {
  const base = `${entrada.motivo}:${entrada.alvo?.trim() || entrada.objetivo.trim().slice(0, 72)}`;
  return base
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9:_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 120) || 'acao_geral';
}

export function ajustarParaJanelaComercialSpMs(instanteMs: number, requerContato: boolean): number {
  if (!requerContato) return instanteMs;
  const relogio = obterRelogioSp(new Date(instanteMs));
  if (relogio.hora >= 8 && relogio.hora < 21) return instanteMs;

  if (relogio.hora < 8) {
    const amanhaOuHoje = Date.parse(`${relogio.diaIso}T08:30:00-03:00`);
    return Number.isFinite(amanhaOuHoje) ? amanhaOuHoje : instanteMs;
  }

  const baseHojeMeioDia = Date.parse(`${relogio.diaIso}T12:00:00-03:00`);
  const amanhaIso = obterRelogioSp(new Date(baseHojeMeioDia + 24 * 3_600_000)).diaIso;
  const amanhaManha = Date.parse(`${amanhaIso}T08:30:00-03:00`);
  return Number.isFinite(amanhaManha) ? amanhaManha : instanteMs;
}

export function calcularProximoHorarioExecucaoMs(entrada: {
  atrasoMinutos: number;
  requerContato: boolean;
  agoraMs?: number;
}): number {
  const agora = entrada.agoraMs ?? Date.now();
  const alvo = agora + limitarInteiro(entrada.atrasoMinutos, MIN_ATRASO_MINUTOS, MAX_ATRASO_MINUTOS, 60) * 60_000;
  return ajustarParaJanelaComercialSpMs(alvo, entrada.requerContato);
}

export function converterProximaAcaoParaAgendamento(entrada: {
  proximaAcao: ProximaAcaoAutomatica;
  origem: string;
  oportunidades?: readonly OportunidadeRelacionada[];
  agoraMs?: number;
}): EntradaNormalizadaAcaoAgendada | null {
  const p = entrada.proximaAcao;
  if (!p.deveAgendar || p.tipo === 'nenhuma') return null;

  const tipo: TipoAcaoAgendada = p.tipo === 'verificar_periodicamente'
    ? 'verificar_periodicamente'
    : p.tipo === 'retomar_apos_evento'
      ? 'retomar_apos_evento'
      : 'agendar_retorno_unico';

  const objetivoLimpo = (p.objetivo ?? '').trim()
    || (p.alvoPacienteOuContato
      ? `Conferir pendência de ${p.alvoPacienteOuContato} (${p.motivo}) e avançar com a missão do Noto.`
      : `Verificar pendência (${p.motivo}) e retomar fluxo caso esteja pronta.`);

  const repetirACadaMin = tipo === 'verificar_periodicamente'
    ? limitarInteiro(p.repetirACadaMinutos ?? p.atrasoMinutos, MIN_REPETICAO_MINUTOS, MAX_REPETICAO_MINUTOS, ATRASO_PADRAO_PERIODICO_MIN)
    : null;

  const atrasoPadrao = tipo === 'verificar_periodicamente' ? ATRASO_PADRAO_PERIODICO_MIN : ATRASO_PADRAO_UNICO_MIN;
  const atrasoMin = limitarInteiro(p.atrasoMinutos ?? repetirACadaMin, MIN_ATRASO_MINUTOS, MAX_ATRASO_MINUTOS, atrasoPadrao);
  const maxExecucoes = tipo === 'verificar_periodicamente'
    ? limitarInteiro(p.maxExecucoes, 1, MAX_EXECUCOES_TETO, MAX_EXECUCOES_PADRAO_PERIODICO)
    : 1;

  const executarEmMs = calcularProximoHorarioExecucaoMs({
    atrasoMinutos: atrasoMin,
    requerContato: p.requerContatoComUsuarioAoDespertar,
    agoraMs: entrada.agoraMs
  });

  return {
    origem: entrada.origem,
    tipo,
    motivo: p.motivo || 'acompanhamento_autonomo',
    objetivo: objetivoLimpo.slice(0, 600),
    alvo: p.alvoPacienteOuContato?.trim() || null,
    chaveDedup: normalizarChaveDedupAcao({
      motivo: p.motivo || tipo,
      alvo: p.alvoPacienteOuContato,
      objetivo: objetivoLimpo
    }),
    oportunidades: (entrada.oportunidades ?? []).slice(0, 12),
    executarEmIso: new Date(executarEmMs).toISOString(),
    repetirACadaMin,
    maxExecucoes,
    requerContato: p.requerContatoComUsuarioAoDespertar,
    condicaoParada: p.condicaoParada?.trim() || null
  };
}
