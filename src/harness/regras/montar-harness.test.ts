/**
 * Testes unitários da montagem determinística do Harness: valida bloqueio real
 * de tools fora da permissão do Planner e ordenação de contexto.
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  formatarBriefingWorkflowSpec,
  montarHarnessParaSubtarefa,
  ordenarContextoEstavelParaVolatil
} from './montar-harness.js';
import type { SubtarefaPlanejada } from './harness-schemas.js';

function criarSubtarefaSomenteLeitura(): SubtarefaPlanejada {
  return {
    id: 'sub-1',
    titulo: 'Auditar conversa da Ana',
    papel: 'Auditor WhatsApp NF',
    objetivo: 'Verificar se Ana pediu NF',
    permissoes: ['ler'],
    tools_solicitadas: ['abrir_conversa_wpp', 'extrair_historico_wpp', 'emitir_nfse', 'enviar_nf_whatsapp'],
    resultado_esperado: 'Status da solicitação com evidência',
    rubrica: [
      {
        id: 'R1',
        criterio: 'Confirmar pedido com data e horário',
        obrigatorio: true,
        evidencia_exigida: 'ancora_whatsapp',
        como_verificar: 'Conferir message_ids na conversa da Ana'
      }
    ],
    max_tentativas: 3
  };
}

describe('montar-harness', () => {
  it('bloqueia tools de escrita/execução quando o Planner concedeu apenas leitura', () => {
    const { snapshot } = montarHarnessParaSubtarefa(criarSubtarefaSomenteLeitura());
    assert.deepEqual(snapshot.tools_injetadas, ['abrir_conversa_wpp', 'extrair_historico_wpp']);
    assert.deepEqual(snapshot.tools_bloqueadas, ['emitir_nfse', 'enviar_nf_whatsapp']);
    assert.equal(snapshot.prefix_cache_ordenado, true);
    assert.equal(snapshot.workflow_spec.subtarefa_id, 'sub-1');
    assert.equal(snapshot.workflow_spec.papel, 'Auditor WhatsApp NF');
    const briefing = formatarBriefingWorkflowSpec(snapshot.workflow_spec);
    assert.ok(briefing.includes('sub-1') && briefing.includes('Auditar conversa da Ana'));
  });

  it('ordena contexto com parte estática antes do turno volátil', () => {
    const { toolsInjetadas } = montarHarnessParaSubtarefa(criarSubtarefaSomenteLeitura());
    const ctx = ordenarContextoEstavelParaVolatil({
      systemEstatico: 'Regras fixas',
      skillDinamicaMd: 'Skill WhatsApp',
      tools: toolsInjetadas,
      turnoAtual: 'Confere a Ana agora'
    });
    assert.equal(ctx.systemEstatico, 'Regras fixas');
    assert.ok(ctx.especificacaoToolsJson.includes('extrair_historico_wpp'));
    assert.equal(ctx.turnoDinamico, 'Confere a Ana agora');
  });
});
