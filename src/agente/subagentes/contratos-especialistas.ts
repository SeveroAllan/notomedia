/**
 * Contratos Zod estritos (Structured Outputs) das saídas dos especialistas
 * internos de Onboarding e Emissão Fiscal, garantindo rastreabilidade de
 * pendências, oportunidades relacionadas e próximas ações autônomas.
 */

import { z } from 'zod';
import {
  OportunidadeRelacionadaSchema,
  ProximaAcaoAutomaticaSchema
} from './contratos-pesquisa.js';

export const SaidaEspecialistaOnboardingSchema = z.object({
  ok: z.boolean(),
  resumoExecutivo: z.string().describe('Resumo factual somente com o que foi executado ou verificado nas ferramentas neste turno.'),
  pendenciasRestantes: z.array(z.string()).describe('Pendências reais da conta (ex.: conectar_agenda, cadastrar_profissional, certificado_a1, preferencias_emissao).'),
  oportunidadesRelacionadas: z.array(OportunidadeRelacionadaSchema),
  proximaAcaoAutomatica: ProximaAcaoAutomaticaSchema
});

export const CasoPendenteEmissaoSchema = z.object({
  paciente: z.string(),
  estado: z.string(),
  oQueFalta: z.string().nullable()
});

export const SaidaEspecialistaEmissaoSchema = z.object({
  ok: z.boolean(),
  resumoExecutivo: z.string().describe('Resumo factual do que foi preparado, enfileirado, aprovado, cancelado ou bloqueado pelas ferramentas.'),
  casosPendentes: z.array(CasoPendenteEmissaoSchema),
  oportunidadesRelacionadas: z.array(OportunidadeRelacionadaSchema),
  proximaAcaoAutomatica: ProximaAcaoAutomaticaSchema
});

export type SaidaEspecialistaOnboarding = z.infer<typeof SaidaEspecialistaOnboardingSchema>;
export type SaidaEspecialistaEmissao = z.infer<typeof SaidaEspecialistaEmissaoSchema>;
