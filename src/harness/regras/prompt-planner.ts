/**
 * Monta o JSON de entrada do Planner. Compartilhado entre o fluxo real e a
 * bateria de testes, para que ambos exerçam exatamente o mesmo contexto.
 */

import { CAPACIDADES_RUNTIME_HARNESS } from './capacidades-runtime.js';
import { REGISTRO_SKILLS_HARNESS } from './contexto-comum-harness.js';
import type { TurnoEntrada } from './harness-schemas.js';

export interface EntradaPromptPlanner {
  readonly turno: TurnoEntrada;
  readonly estadoConta: unknown;
  readonly contextoUsuario?: unknown;
  readonly memoriaRecente: unknown;
  readonly estadoTrabalho: unknown;
  readonly baloesFaltantes?: readonly string[];
  readonly capacidadesRuntime?: unknown;
  readonly portasOnboarding?: unknown;
  readonly contextoComum?: unknown;
  readonly agoraIso?: string;
}

export function montarPromptPlannerJson(e: EntradaPromptPlanner): string {
  const faltantes = e.baloesFaltantes ?? [];
  return JSON.stringify({
    capacidades_runtime: e.capacidadesRuntime ?? CAPACIDADES_RUNTIME_HARNESS,
    portas_onboarding: e.portasOnboarding ?? null,
    contexto_comum: e.contextoComum ?? null,
    agora_iso: e.agoraIso ?? new Date().toISOString(),
    tenant_id: e.turno.tenant_id,
    mensagens_acumuladas: e.turno.mensagens_acumuladas,
    estado_conta: e.estadoConta,
    contexto_usuario: e.contextoUsuario ?? null,
    skills_disponiveis: REGISTRO_SKILLS_HARNESS.map(skill => ({
      id: skill.id,
      finalidade: skill.finalidade,
      quando_usar: skill.quando_usar,
      consumidor: skill.consumidor,
      fonte: skill.fonte,
      descricao: skill.limites
    })),
    memoria_recente: e.memoriaRecente,
    estado_trabalho: e.estadoTrabalho,
    pedido_consolidado: e.turno.texto_consolidado,
    ...(faltantes.length > 0
      ? {
          correcao_cobertura: `Na resposta anterior estes balões ficaram SEM atribuição: ${JSON.stringify(
            faltantes
          )}. Regra obrigatória: todo balão precisa aparecer em exatamente uma atribuição. Refaça o plano cobrindo todos.`
        }
      : {})
  });
}
