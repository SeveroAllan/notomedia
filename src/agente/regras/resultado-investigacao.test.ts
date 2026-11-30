/**
 * Testes unitários do contrato técnico `ResultadoInvestigacao`: garante que
 * `buscaCompleta` depende exclusivamente de evidência técnica do código e nunca
 * é promovida a true quando há interrupção, background ou fontes bloqueadas.
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  PROXIMA_ACAO_NENHUMA,
  type DossiePesquisaAgenda,
  type DossiePesquisaPaciente,
  type DossiePesquisaWhatsapp
} from '../subagentes/contratos-pesquisa.js';
import {
  construirResultadoInvestigacaoAgenda,
  construirResultadoInvestigacaoWhatsapp
} from './resultado-investigacao.js';

function criarCasoWppBase(parcial: Partial<DossiePesquisaPaciente> = {}): DossiePesquisaPaciente {
  return {
    alvo: { remoteJid: null, telefone: null, nomeContato: 'Bruna Colussi', pagadorNome: null },
    consulta: {
      dataConsultaIso: '2026-09-29',
      confiancaData: 'alta',
      vinculoPagamento: 'ultima_consulta',
      datasCandidatas: ['2026-09-29'],
      hipoteseData: null,
      justificativaCurta: 'Consulta registrada na conversa.'
    },
    valores: {
      valorReferenciaCentavos: 80_000,
      origemValorReferencia: 'conversa_medico_secretaria',
      valorComprovanteCentavos: 80_000,
      exigeConsultaContratantePorValorMenor: false,
      detalheDivergencia: null
    },
    tomador: {
      nomeCompletoCivil: 'Bruna Colussi',
      cpfEncontrado: true,
      cpfMascarado: '***.111.222-**',
      email: null,
      cep: null,
      origemDadosTomador: 'cadastro_pacientes_db',
      pagadorEhTerceiro: false
    },
    comprovante: {
      mensagemId: 'msg-1',
      dataPagamentoIso: '2026-09-30',
      identificadorTransacao: null
    },
    provaExaustao: {
      fontesConsultadas: [
        { fonte: 'historico_texto_whatsapp', status: 'encontrado', motivoIndisponibilidade: null, observacao: null },
        { fonte: 'xmls_emitidos_adn', status: 'nao_encontrado', motivoIndisponibilidade: null, observacao: null }
      ],
      esgotouTodasFontesAlcancaveis: true,
      lacunasIrresolutas: [],
      fontesBloqueadasSemAcesso: []
    },
    ...parcial
  };
}

function criarDossieWppBase(parcial: Partial<DossiePesquisaWhatsapp> = {}): DossiePesquisaWhatsapp {
  return {
    ok: true,
    emAndamentoSegundoPlano: false,
    resumoExecutivo: 'Leitura concluída.',
    casos: [],
    printsCapturados: [],
    oportunidadesRelacionadas: [],
    proximaAcaoAutomatica: PROXIMA_ACAO_NENHUMA,
    ...parcial
  };
}

function criarDossieAgendaBase(parcial: Partial<DossiePesquisaAgenda> = {}): DossiePesquisaAgenda {
  return {
    ok: true,
    agendaConectada: true,
    usaAgendaFisica: false,
    provedor: 'tribemd',
    atendimentos: [],
    observacao: 'Consulta concluída.',
    oportunidadesRelacionadas: [],
    proximaAcaoAutomatica: PROXIMA_ACAO_NENHUMA,
    ...parcial
  };
}

describe('resultado-investigacao', () => {
  it('marca buscaCompleta=true apenas quando WhatsApp conclui sem bloqueios nem limitações', () => {
    const res = construirResultadoInvestigacaoWhatsapp(
      criarDossieWppBase({ casos: [criarCasoWppBase()] }),
      { periodoConsultado: { inicio: '2026-09-01', fim: '2026-10-01' } }
    );

    assert.equal(res.buscaCompleta, true);
    assert.deepEqual(res.limitacoes, []);
    assert.equal(res.registrosEncontrados.length, 1);
    assert.equal(res.registrosEncontrados[0]?.evidenciaId, 'ev_wpp_1');
  });

  it('força buscaCompleta=false quando há fonte bloqueada ou interrupção técnica', () => {
    const parcial = construirResultadoInvestigacaoWhatsapp(
      criarDossieWppBase({
        casos: [
          criarCasoWppBase({
            alvo: { remoteJid: null, telefone: null, nomeContato: 'Carolina Mendes', pagadorNome: null },
            tomador: {
              nomeCompletoCivil: 'Carolina Mendes',
              cpfEncontrado: false,
              cpfMascarado: null,
              email: null,
              cep: null,
              origemDadosTomador: null,
              pagadorEhTerceiro: false
            },
            provaExaustao: {
              fontesConsultadas: [
                { fonte: 'historico_texto_whatsapp', status: 'encontrado', motivoIndisponibilidade: null, observacao: null }
              ],
              esgotouTodasFontesAlcancaveis: false,
              lacunasIrresolutas: ['cpf'],
              fontesBloqueadasSemAcesso: [{ fonte: 'anexo_pdf_conversa', motivo: 'expirado_no_whatsapp' }]
            }
          })
        ]
      })
    );

    assert.equal(parcial.buscaCompleta, false);
    assert.ok(parcial.limitacoes.some(l => l.includes('anexo_pdf_conversa')));

    const interrompida = construirResultadoInvestigacaoWhatsapp(
      criarDossieWppBase({ ok: false, resumoExecutivo: 'Timeout ao carregar conversas.' }),
      { interrompidaPorErro: true, motivoInterrupcao: 'TIMEOUT_PESQUISA' }
    );

    assert.equal(interrompida.buscaCompleta, false);
    assert.equal(interrompida.motivoInterrupcao, 'TIMEOUT_PESQUISA');
  });

  it('na agenda, exige agendaConectada=true e sem agenda física para buscaCompleta=true', () => {
    const fisica = construirResultadoInvestigacaoAgenda(
      criarDossieAgendaBase({ agendaConectada: false, usaAgendaFisica: true, provedor: null })
    );
    assert.equal(fisica.buscaCompleta, false);
    assert.ok(fisica.limitacoes.some(l => l.includes('agenda física')));

    const conectada = construirResultadoInvestigacaoAgenda(
      criarDossieAgendaBase({
        atendimentos: [
          {
            atendimentoId: 'at-1',
            dataIso: '2026-11-12',
            paciente: 'Ana Souza',
            situacao: 'realizada',
            valorCentavos: 60_000,
            cpfEncontrado: true,
            cpfMascarado: '***.333.444-**',
            telefone: null
          }
        ]
      })
    );
    assert.equal(conectada.buscaCompleta, true);
    assert.equal(conectada.registrosEncontrados[0]?.evidenciaId, 'ev_ag_1');
  });
});
