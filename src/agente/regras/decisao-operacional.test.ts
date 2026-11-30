/**
 * Testes unitários de `DecisaoOperacional` e sua auditoria de proveniência:
 * detecta fatos sem `evidenciaIds` e identificadores inventados pelo modelo.
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  auditarProvenienciasDecisao,
  DecisaoOperacionalSchema,
  type DecisaoOperacional
} from './decisao-operacional.js';

describe('decisao-operacional', () => {
  it('valida uma DecisaoOperacional completa com proveniência íntegra', () => {
    const decisao: DecisaoOperacional = DecisaoOperacionalSchema.parse({
      objetivo: 'Verificar se Bruna Colussi possui consulta sem nota após 01/10.',
      fatosConfirmados: [
        { descricao: 'Consulta registrada em 29/09 por R$ 800.', evidenciaIds: ['ev_wpp_1', 'ev_wpp_2'] },
        { descricao: 'Nota nº 1518 emitida em 13/10.', evidenciaIds: ['ev_adn_1'] }
      ],
      hipoteses: ['A nota 1518 pode referir-se à consulta de 29/09.'],
      evidenciasPendentes: ['Confirmar se a nota 1518 cobre a consulta de 29/09.'],
      fontesConsultadas: ['whatsapp_web', 'adn', 'agenda'],
      completude: 'completa',
      proximaAcao: 'perguntar',
      justificativa: 'Não há nova consulta após 01/10 na agenda, mas o XML da nota 1518 não traz data de atendimento.'
    });

    const auditoria = auditarProvenienciasDecisao(decisao, ['ev_wpp_1', 'ev_wpp_2', 'ev_adn_1', 'ev_ag_1']);
    assert.equal(auditoria.valida, true);
    assert.deepEqual(auditoria.idsInventados, []);
    assert.deepEqual(auditoria.fatosSemProveniencias, []);
    assert.equal(auditoria.taxaCoberturaProveniencias, 1);
  });

  it('sinaliza evidenciaIds inventados e fatos sem proveniência', () => {
    const decisao: DecisaoOperacional = DecisaoOperacionalSchema.parse({
      objetivo: 'Checar nota de Ana Souza.',
      fatosConfirmados: [
        { descricao: 'Consulta particular de R$ 600.', evidenciaIds: ['ev_ag_1'] },
        { descricao: 'CPF confirmado no cadastro.', evidenciaIds: ['ev_cad_inexistente'] },
        { descricao: 'Paciente pediu nota hoje.', evidenciaIds: [] }
      ],
      hipoteses: [],
      evidenciasPendentes: [],
      fontesConsultadas: ['agenda'],
      completude: 'parcial',
      proximaAcao: 'investigar',
      justificativa: 'Falta checar WhatsApp.'
    });

    const auditoria = auditarProvenienciasDecisao(decisao, ['ev_ag_1']);
    assert.equal(auditoria.valida, false);
    assert.deepEqual(auditoria.idsInventados, ['ev_cad_inexistente']);
    assert.deepEqual(auditoria.fatosSemProveniencias, ['Paciente pediu nota hoje.']);
    assert.equal(auditoria.idsValidados.length, 1);
  });
});
