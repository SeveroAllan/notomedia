import test from 'node:test';
import assert from 'node:assert/strict';
import {
  extrairCasosDeDossie,
  formatarCasosOperacionaisParaPrompt,
  mesclarEvidenciasCaso
} from './casos-operacionais-regras.js';
import { PROXIMA_ACAO_NENHUMA, type DossiePesquisaWhatsapp } from '../subagentes/contratos-pesquisa.js';

test('acumula linha do tempo longitudinal sem duplicar evidências e ordena cronologicamente', () => {
  const iniciais = [
    { dataEventoIso: '2026-09-29', tipo: 'consulta' as const, resumo: 'Consulta marcada para 29/09', registradoEm: '2026-11-25T11:00:00Z' },
    { dataEventoIso: '2026-09-30', tipo: 'comprovante_expirado' as const, resumo: 'Imagem de comprovante expirada', registradoEm: '2026-11-25T11:00:00Z' }
  ];
  const novas = [
    { dataEventoIso: '2026-09-30', tipo: 'comprovante_expirado' as const, resumo: 'Imagem de comprovante expirada', registradoEm: '2026-11-25T12:00:00Z' },
    { dataEventoIso: '2026-10-13', tipo: 'nota_emitida' as const, resumo: 'Nota nº 1518 emitida em 13/10/2026', registradoEm: '2026-11-25T12:03:00Z' }
  ];

  const mescladas = mesclarEvidenciasCaso(iniciais, novas);
  assert.equal(mescladas.length, 3);
  assert.equal(mescladas[0]!.dataEventoIso, '2026-09-29');
  assert.equal(mescladas[2]!.tipo, 'nota_emitida');
});

test('extrai caso em estado aguardando_a1 quando ADN está bloqueado e formata para prompt', () => {
  const dossie: DossiePesquisaWhatsapp = {
    ok: true,
    emAndamentoSegundoPlano: false,
    resumoExecutivo: 'Bruna com consulta em 29/09 e imagem expirada.',
    casos: [{
      alvo: { remoteJid: '5001@lid', telefone: '554999992343', nomeContato: 'Bruna Colussi', pagadorNome: 'Bruna Colussi' },
      consulta: {
        dataConsultaIso: '2026-09-29',
        confiancaData: 'alta',
        vinculoPagamento: 'indefinido',
        datasCandidatas: ['2026-09-29'],
        hipoteseData: 'Consulta 29/09',
        justificativaCurta: 'Consulta 29/09 com comprovante expirado em 30/09.'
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
        cpfEncontrado: false,
        cpfMascarado: null,
        email: null,
        cep: null,
        origemDadosTomador: null,
        pagadorEhTerceiro: false
      },
      comprovante: { mensagemId: 'm1', dataPagamentoIso: '2026-09-30', identificadorTransacao: null },
      provaExaustao: {
        fontesConsultadas: [
          { fonte: 'comprovante_recibo', status: 'indisponivel', motivoIndisponibilidade: 'MIDIA_EXPIRADA', observacao: 'Imagem expirada' },
          { fonte: 'xmls_emitidos_adn', status: 'indisponivel', motivoIndisponibilidade: 'SEM_CERTIFICADO_A1', observacao: 'Sem A1' }
        ],
        esgotouTodasFontesAlcancaveis: false,
        lacunasIrresolutas: [],
        fontesBloqueadasSemAcesso: [{ fonte: 'xmls_emitidos_adn', motivo: 'SEM_CERTIFICADO_A1' }]
      }
    }],
    printsCapturados: [],
    oportunidadesRelacionadas: [],
    proximaAcaoAutomatica: PROXIMA_ACAO_NENHUMA
  };

  const extraidos = extrairCasosDeDossie(dossie, '2026-11-25T12:00:00Z');
  assert.equal(extraidos.length, 1);
  assert.equal(extraidos[0]!.estadoSugerido, 'aguardando_a1');

  const prompt = formatarCasosOperacionaisParaPrompt([{
    contaId: 'c1',
    pacienteChave: extraidos[0]!.pacienteChave,
    pacienteNome: extraidos[0]!.pacienteNome,
    estado: extraidos[0]!.estadoSugerido,
    resumoAtual: extraidos[0]!.resumoAtual,
    evidencias: extraidos[0]!.evidencias,
    atualizadoEm: '2026-11-25T12:00:00Z'
  }]);
  assert.match(prompt, /Bruna Colussi/);
  assert.match(prompt, /aguardando_a1/);
  assert.match(prompt, /2026-09-29/);
});
