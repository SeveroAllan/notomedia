import test from 'node:test';
import assert from 'node:assert/strict';
import {
  formatarQuadroFactualParaPrompt,
  organizarEvidenciasCasos
} from './sintetizar-evidencias-caso.js';
import type { CasoOperacionalRegistro } from '../memoria/casos-operacionais-regras.js';
import { PROXIMA_ACAO_NENHUMA, type DossiePesquisaWhatsapp } from '../subagentes/contratos-pesquisa.js';

test('organiza linha do tempo factual com evidenciaIds, origens e divergências sem embutir conclusão', () => {
  const casosAnteriores: CasoOperacionalRegistro[] = [{
    contaId: 'c1',
    pacienteChave: 'bruna colussi',
    pacienteNome: 'Bruna Colussi',
    estado: 'aguardando_a1',
    resumoAtual: 'Consulta em 29/09 com comprovante expirado aguardando A1.',
    evidencias: [
      { dataEventoIso: '2026-09-29', tipo: 'consulta', resumo: 'Consulta marcada para 29/09', registradoEm: '2026-11-25T11:30:00Z' },
      { dataEventoIso: '2026-09-30', tipo: 'comprovante_expirado', resumo: 'Imagem de pagamento expirada', registradoEm: '2026-11-25T11:30:00Z' }
    ],
    atualizadoEm: '2026-11-25T11:30:00Z'
  }];

  const dossiePosA1: DossiePesquisaWhatsapp = {
    ok: true,
    emAndamentoSegundoPlano: false,
    resumoExecutivo: 'Nota 1518 encontrada no ADN em 13/10/2026.',
    casos: [{
      alvo: { remoteJid: '5001@lid', telefone: '554999992343', nomeContato: 'Bruna Colussi', pagadorNome: 'Bruna Colussi' },
      consulta: {
        dataConsultaIso: '2026-09-29',
        confiancaData: 'alta',
        vinculoPagamento: 'indefinido',
        datasCandidatas: ['2026-09-29'],
        hipoteseData: 'Consulta 29/09',
        justificativaCurta: 'Consulta em 29/09; nota nº 1518 encontrada em 13/10.'
      },
      valores: {
        valorReferenciaCentavos: 80000,
        origemValorReferencia: 'conversa_medico_secretaria',
        valorComprovanteCentavos: null,
        exigeConsultaContratantePorValorMenor: false,
        detalheDivergencia: null
      },
      tomador: {
        nomeCompletoCivil: 'Bruna Colussi',
        cpfEncontrado: true,
        cpfMascarado: '***.233.289-**',
        email: null,
        cep: null,
        origemDadosTomador: 'xmls_emitidos_adn',
        pagadorEhTerceiro: false
      },
      comprovante: { mensagemId: 'm1', dataPagamentoIso: '2026-09-30', identificadorTransacao: null },
      provaExaustao: {
        fontesConsultadas: [
          { fonte: 'xmls_emitidos_adn', status: 'encontrado', motivoIndisponibilidade: null, observacao: 'Nota nº 1518 emitida em 13/10/2026 para Bruna Colussi.' }
        ],
        esgotouTodasFontesAlcancaveis: true,
        lacunasIrresolutas: [],
        fontesBloqueadasSemAcesso: []
      }
    }],
    printsCapturados: [],
    oportunidadesRelacionadas: [],
    proximaAcaoAutomatica: PROXIMA_ACAO_NENHUMA
  };

  const quadros = organizarEvidenciasCasos(casosAnteriores, dossiePosA1, '2026-11-25T12:03:00Z');
  assert.equal(quadros.length, 1);
  assert.equal(quadros[0]!.estadoAnterior, 'aguardando_a1');
  assert.ok(quadros[0]!.itensFatuais.every(i => i.evidenciaId.startsWith('ev_')));
  assert.ok(quadros[0]!.itensFatuais.some(i => i.origem === 'notas_emitidas_adn'));
  assert.ok(quadros[0]!.contradicoesEntreFontes.some(c => /29\/09/.test(c) && /13\/10/.test(c)));

  const blocoPrompt = formatarQuadroFactualParaPrompt(quadros);
  assert.match(blocoPrompt, /Quadro factual acumulado/);
  assert.match(blocoPrompt, /\[ev_bruna_colussi_1\]/);
  // Garante neutralidade: nenhuma conclusão determinística embutida
  assert.doesNotMatch(blocoPrompt, /forte indício|já foi resolvida|pergunte se pode emitir/i);
});
