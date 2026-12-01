/**
 * Monta o JSON de entrada do Planner. Compartilhado entre o fluxo real e a
 * bateria de testes, para que ambos exerçam exatamente o mesmo contexto.
 */

import { ESCOPO_TOOLS_EXECUTAVEIS_HARNESS, LIMITE_RUNTIME } from './capacidades-runtime.js';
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
  readonly agoraIso?: string;
}

export function montarPromptPlannerJson(e: EntradaPromptPlanner): string {
  const faltantes = e.baloesFaltantes ?? [];
  return JSON.stringify({
    capacidades_runtime: e.capacidadesRuntime ?? { tools_executaveis: ESCOPO_TOOLS_EXECUTAVEIS_HARNESS, limite: LIMITE_RUNTIME },
    portas_onboarding: e.portasOnboarding ?? null,
    agora_iso: e.agoraIso ?? new Date().toISOString(),
    tenant_id: e.turno.tenant_id,
    mensagens_acumuladas: e.turno.mensagens_acumuladas,
    estado_conta: e.estadoConta,
    contexto_usuario: e.contextoUsuario ?? null,
    skills_disponiveis: [
      {
        id: 'triagem-whatsapp-nf',
        descricao: 'Para subtarefa com paciente/contato identificado: localiza a conversa no WhatsApp Web, extrai histórico e cruza com registros fiscais. Não lista pacientes nem notas por período.'
      }
    ],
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
