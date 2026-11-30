/**
 * Testes unitários das regras de Rubric, commit parcial incremental e janela
 * com margem no histórico do WhatsApp.
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  consolidarCommitParcial,
  criarEstadoIncrementalLoop,
  recortarJanelaHistorico,
  todasRubricsObrigatoriasPassaram,
  type MensagemHistoricoExtraida
} from './avaliar-rubrica-loop.js';
import type { RubricItem, SubagentResultado, ValidadorResultado } from './harness-schemas.js';

const RUBRICA_EXEMPLO: RubricItem[] = [
  {
    id: 'R1',
    criterio: 'Confirmar valor e pedido de NF',
    obrigatorio: true,
    evidencia_exigida: 'ancora_whatsapp',
    como_verificar: 'Checar balão na conversa'
  },
  {
    id: 'R2',
    criterio: 'Informar se NF já foi emitida no banco',
    obrigatorio: true,
    evidencia_exigida: 'registro_nf',
    como_verificar: 'Consultar banco de notas'
  }
];

describe('avaliar-rubrica-loop', () => {
  it('exige que todas as rubrics obrigatórias tenham passou=true e valido_na_fonte=true', () => {
    const reprovado = todasRubricsObrigatoriasPassaram(RUBRICA_EXEMPLO, [
      { rubric_id: 'R1', passou: true, valido_na_fonte: true, motivo: 'ok' },
      { rubric_id: 'R2', passou: true, valido_na_fonte: false, motivo: 'sem prova na fonte' }
    ]);
    assert.equal(reprovado, false);

    const aprovado = todasRubricsObrigatoriasPassaram(RUBRICA_EXEMPLO, [
      { rubric_id: 'R1', passou: true, valido_na_fonte: true, motivo: 'ok' },
      { rubric_id: 'R2', passou: true, valido_na_fonte: true, motivo: 'confirmado' }
    ]);
    assert.equal(aprovado, true);
  });

  it('preserva item aprovado no commit parcial após follow-up', () => {
    const estado = criarEstadoIncrementalLoop();
    const sub1: SubagentResultado = {
      subtarefa_id: 'sub-1',
      tentativa_atual: 1,
      status: 'parcial',
      resumo_execucao: 'Achou pedido da Ana, faltou checar banco NF',
      achados: [
        { item_id: 'item-ana', paciente_nome: 'Ana', valor: 300, situacao: 'emitir_nova', evidencia_id: 'ev-1' }
      ],
      evidencias: [
        {
          id: 'ev-1',
          fonte: 'whatsapp_web',
          contato_nome: 'Ana',
          data: '2026-11-28',
          horario_inicio: '10:00',
          horario_fim: '10:02',
          message_ids: ['m2'],
          trecho_recortado: 'Preciso da nota de 300',
          historico_cache_key: 'cache-ana'
        }
      ],
      autochecagem_rubrica: [{ rubric_id: 'R1', atendido: true, evidencia_id: 'ev-1' }]
    };
    const val1: ValidadorResultado = {
      subtarefa_id: 'sub-1',
      confianca: 'media',
      avaliacao_rubrica: [
        { rubric_id: 'R1', passou: true, valido_na_fonte: true, evidencia_id: 'ev-1', motivo: 'ok' },
        { rubric_id: 'R2', passou: false, valido_na_fonte: false, motivo: 'não consultou banco NF' }
      ],
      itens_aprovados_ids: ['item-ana'],
      rubrics_aprovadas_ids: ['R1'],
      lacunas: ['Faltou checar se já existe NF emitida'],
      instrucao_follow_up: 'Consulte o banco de notas para Ana e preencha R2.'
    };

    const consolidado = consolidarCommitParcial({ estado, resultadoSubagent: sub1, resultadoValidador: val1 });
    assert.equal(consolidado.itensAprovadosTotal.length, 1);
    assert.deepEqual(consolidado.rubricsAprovadasIds, ['R1']);
  });

  it('recorta janela do histórico mantendo margem antes e depois da âncora', () => {
    const msgs: MensagemHistoricoExtraida[] = Array.from({ length: 10 }, (_, idx) => ({
      message_id: `m${idx}`,
      remetente: 'paciente',
      data: '2026-11-28',
      hora: `10:0${idx}`,
      texto: `msg ${idx}`
    }));

    const janela = recortarJanelaHistorico({ mensagens: msgs, anchorMessageIds: ['m5'], margemMensagens: 2 });
    assert.deepEqual(
      janela.recorte.map(m => m.message_id),
      ['m3', 'm4', 'm5', 'm6', 'm7']
    );
    assert.equal(janela.houveCorteAntes, true);
    assert.equal(janela.houveCorteDepois, true);
  });
});
