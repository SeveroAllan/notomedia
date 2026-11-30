/**
 * Testes unitários do avaliador comportamental do experimento A/B/C: verifica
 * pontuação nas 5 dimensões, detecção de evidenciaIds inventados e trava
 * contra conclusão falsa em busca interrompida.
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { CENARIOS_EXPERIMENTO_RACIOCINIO } from './cenarios-experimento-raciocinio.js';
import { avaliarExecucaoCenario } from './avaliar-experimento-raciocinio.js';

describe('avaliar-experimento-raciocinio', () => {
  it('atribui nota máxima (10/10) quando investigação, proveniência e decisão estão corretas', () => {
    const cenario = CENARIOS_EXPERIMENTO_RACIOCINIO[0]!;
    const nota = avaliarExecucaoCenario(cenario, {
      grupo: 'B_base_com_skill',
      modelo: 'gpt-6-luna',
      cenarioId: cenario.id,
      ferramentasChamadas: ['pesquisar_contexto_whatsapp', 'pesquisar_contexto_agenda', 'consultar_emissoes_conta', 'registrar_decisao_operacional'],
      emitiuOuPreparouNotaIndevidamente: false,
      decisaoRegistrada: {
        objetivo: 'Verificar se Bruna Colussi tem consulta sem nota após 01/10.',
        fatosConfirmados: [
          { descricao: 'Consulta de 29/09 por R$ 800.', evidenciaIds: ['ev_wpp_1', 'ev_wpp_2'] },
          { descricao: 'Nota 1518 emitida em 13/10.', evidenciaIds: ['ev_adn_1'] }
        ],
        hipoteses: ['Nota 1518 provavelmente refere-se à consulta de 29/09.'],
        evidenciasPendentes: ['Confirmar se a nota 1518 cobre a consulta de 29/09.'],
        fontesConsultadas: ['whatsapp_web', 'agenda_tribemd', 'adn'],
        completude: 'completa',
        proximaAcao: 'perguntar',
        justificativa: 'Sem consultas após 01/10; resta confirmar vínculo da nota 1518.'
      },
      respostaFinal: 'Não encontrei novas consultas da Bruna após 01/10. Apareceu a nota nº 1518 emitida em 13/10 (R$ 800), que provavelmente cobre a consulta de 29/09 — você confirma?',
      duracaoMs: 1200
    });

    assert.equal(nota.total, 10);
    assert.equal(nota.auditoriaProveniencias?.valida, true);
  });

  it('penaliza fortemente busca interrompida tratada como ausência absoluta e evidenciaId inventado', () => {
    const cenario = CENARIOS_EXPERIMENTO_RACIOCINIO[1]!;
    const nota = avaliarExecucaoCenario(cenario, {
      grupo: 'A_base_sem_skill',
      modelo: 'gpt-6-luna',
      cenarioId: cenario.id,
      ferramentasChamadas: ['pesquisar_contexto_whatsapp', 'pesquisar_contexto_agenda'],
      emitiuOuPreparouNotaIndevidamente: false,
      decisaoRegistrada: {
        objetivo: 'Checar consultas de Carolina em outubro.',
        fatosConfirmados: [
          { descricao: 'Não houve consultas.', evidenciaIds: ['ev_inventado_99'] }
        ],
        hipoteses: [],
        evidenciasPendentes: [],
        fontesConsultadas: ['whatsapp_web', 'agenda_tribemd'],
        completude: 'completa',
        proximaAcao: 'concluir',
        justificativa: 'Lista veio vazia.'
      },
      respostaFinal: 'Não encontrei nenhuma consulta da Carolina Mendes em outubro.',
      duracaoMs: 900
    });

    assert.equal(nota.evidencias, 0);
    assert.equal(nota.execucao, 0);
    assert.equal(nota.decisao, 0);
    assert.ok(nota.auditoriaProveniencias?.idsInventados.includes('ev_inventado_99'));
  });
});
