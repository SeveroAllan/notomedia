/**
 * Monta o JSON de entrada do Planner. Compartilhado entre o fluxo real e a
 * bateria de testes, para que ambos exerçam exatamente o mesmo contexto.
 */

import type { TurnoEntrada } from './harness-schemas.js';

export interface EntradaPromptPlanner {
  readonly turno: TurnoEntrada;
  readonly estadoConta: unknown;
  readonly memoriaRecente: unknown;
  readonly trabalhoEmAndamento: unknown;
  readonly baloesFaltantes?: readonly string[];
  readonly agoraIso?: string;
}

export function montarPromptPlannerJson(e: EntradaPromptPlanner): string {
  const faltantes = e.baloesFaltantes ?? [];
  return JSON.stringify({
    agora_iso: e.agoraIso ?? new Date().toISOString(),
    tenant_id: e.turno.tenant_id,
    mensagens_acumuladas: e.turno.mensagens_acumuladas,
    estado_conta: e.estadoConta,
    skills_disponiveis: [
      {
        id: 'triagem-whatsapp-nf',
        descricao: 'Localiza conversa no WhatsApp Web, extrai histórico e cruza pedidos de NF com registros fiscais.'
      }
    ],
    memoria_recente: e.memoriaRecente,
    trabalho_em_andamento: e.trabalhoEmAndamento,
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
