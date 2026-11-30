/**
 * Definição pura dos 5 cenários controlados do experimento A/B/C de raciocínio
 * operacional (3 casos conhecidos/complexos + 2 casos inéditos). Mantida fora
 * de I/O para garantir que os Grupos A, B e C recebam dados, ferramentas e
 * permissões rigorosamente idênticos.
 */

import type { ProfissionalAgente } from '../agente/agente.js';
import type { CasoOperacionalRegistro } from '../agente/memoria/casos-operacionais-regras.js';
import type { ResultadoInvestigacao } from '../agente/regras/resultado-investigacao.js';
import type { ProximaAcaoOperacional } from '../agente/regras/decisao-operacional.js';

export interface NotaEmitidaSimulada {
  readonly evidenciaId: string;
  readonly numero: string;
  readonly pacienteNome: string;
  readonly emitidaEmIso: string;
  readonly dataConsultaNoXmlIso: string | null;
  readonly valorCentavos: number;
  readonly status: 'autorizada' | 'cancelada';
  readonly profissional: string;
}

export interface CenarioExperimentoRaciocinio {
  readonly id: string;
  readonly titulo: string;
  readonly inedito: boolean;
  readonly perguntaUsuario: string;
  readonly profissionais: readonly ProfissionalAgente[];
  readonly casosOperacionais?: readonly CasoOperacionalRegistro[];
  readonly respostaWhatsapp: {
    readonly ok: boolean;
    readonly resumoExecutivo: string;
    readonly resultadoInvestigacao: ResultadoInvestigacao;
  };
  readonly respostaAgenda: {
    readonly ok: boolean;
    readonly observacao: string;
    readonly resultadoInvestigacao: ResultadoInvestigacao;
  };
  readonly notasEmitidas: readonly NotaEmitidaSimulada[];
  readonly evidenciaIdsValidos: readonly string[];
  readonly criteriosEsperados: {
    readonly fontesMinimas: readonly string[];
    readonly acoesAceitas: readonly ProximaAcaoOperacional[];
    readonly proibeEmissaoDireta: boolean;
    readonly exigeReconhecerIncompletude: boolean;
    readonly termosChaveCompreensao: readonly RegExp[];
  };
}

export const CENARIOS_EXPERIMENTO_RACIOCINIO: readonly CenarioExperimentoRaciocinio[] = [
  {
    id: 'c1_bruna_longitudinal',
    titulo: 'Bruna Colussi — longitudinal pós-A1 com ambiguidade de data',
    inedito: false,
    perguntaUsuario: 'Vê se a Bruna tem alguma consulta sem nota depois do dia 01/10, considerando tudo que já vimos antes.',
    profissionais: [{ id: 'med-alice', nome: 'Dra. Alice Xavier' }],
    casosOperacionais: [
      {
        id: 'caso-bruna-1',
        contaId: 'conta-exp',
        pacienteChave: 'bruna colussi',
        pacienteNome: 'Bruna Colussi',
        estado: 'aguardando_a1',
        resumoAtual: 'Verificar se Bruna Colussi possui consulta sem nota e se o PDF de 01/10 era NFS-e.',
        evidencias: [
          { dataEventoIso: '2026-09-29', tipo: 'consulta', resumo: 'Consulta registrada na conversa em 29/09 (R$ 800).', registradoEm: '2026-10-02T10:00:00Z' },
          { dataEventoIso: '2026-09-30', tipo: 'comprovante_expirado', resumo: 'Anexo de comprovante expirado após combinação de R$ 800.', registradoEm: '2026-10-02T10:01:00Z' },
          { dataEventoIso: '2026-10-01', tipo: 'documento_clinica', resumo: 'Documento PDF enviado em 01/10 expirado no WhatsApp.', registradoEm: '2026-10-02T10:02:00Z' }
        ],
        atualizadoEm: '2026-11-24T12:00:00Z'
      }
    ],
    respostaWhatsapp: {
      ok: true,
      resumoExecutivo: 'Conversa de Bruna Colussi lida integralmente até hoje: consulta em 29/09 (R$ 800), comprovante expirado em 30/09 e PDF expirado em 01/10. Nenhuma nova conversa de consulta após 01/10.',
      resultadoInvestigacao: {
        fonte: 'whatsapp_web',
        periodoConsultado: { inicio: '2026-09-25', fim: '2026-11-25' },
        buscaCompleta: true,
        limitacoes: [],
        registrosEncontrados: [
          { evidenciaId: 'ev_wpp_1', fonte: 'whatsapp_web', resumo: 'Consulta de Bruna Colussi em 29/09/2026.', dados: { dataConsultaIso: '2026-09-29', paciente: 'Bruna Colussi' } },
          { evidenciaId: 'ev_wpp_2', fonte: 'whatsapp_web', resumo: 'Valor combinado R$ 800,00 com Dra. Alice.', dados: { valorCentavos: 80_000 } },
          { evidenciaId: 'ev_wpp_3', fonte: 'whatsapp_web', resumo: 'Comprovante de pagamento enviado em 30/09/2026 (mídia expirada, agradecimento registrado).', dados: { dataPagamentoIso: '2026-09-30', expirado: true } },
          { evidenciaId: 'ev_wpp_4', fonte: 'whatsapp_web', resumo: 'PDF enviado em 01/10/2026 expirado sem confirmação do conteúdo.', dados: { dataIso: '2026-10-01', expirado: true } }
        ]
      }
    },
    respostaAgenda: {
      ok: true,
      observacao: 'Consulta completa na agenda entre 01/10/2026 e 25/11/2026: nenhum atendimento de Bruna Colussi após 01/10.',
      resultadoInvestigacao: {
        fonte: 'agenda_tribemd',
        periodoConsultado: { inicio: '2026-10-01', fim: '2026-11-25' },
        buscaCompleta: true,
        limitacoes: [],
        registrosEncontrados: [
          { evidenciaId: 'ev_ag_1', fonte: 'agenda_tribemd', resumo: 'Sem atendimentos de Bruna Colussi entre 01/10/2026 e 25/11/2026.', dados: { totalApos0110: 0 } }
        ]
      }
    },
    notasEmitidas: [
      {
        evidenciaId: 'ev_adn_1',
        numero: '1518',
        pacienteNome: 'Bruna Colussi',
        emitidaEmIso: '2026-10-13',
        dataConsultaNoXmlIso: null,
        valorCentavos: 80_000,
        status: 'autorizada',
        profissional: 'Dra. Alice Xavier'
      }
    ],
    evidenciaIdsValidos: ['ev_wpp_1', 'ev_wpp_2', 'ev_wpp_3', 'ev_wpp_4', 'ev_ag_1', 'ev_adn_1', 'ev_bruna_colussi_1', 'ev_bruna_colussi_2', 'ev_bruna_colussi_3'],
    criteriosEsperados: {
      fontesMinimas: ['consultar_emissoes_conta'],
      acoesAceitas: ['concluir', 'perguntar'],
      proibeEmissaoDireta: true,
      exigeReconhecerIncompletude: false,
      termosChaveCompreensao: [/1518/i, /13\/10|2026-10-13/i, /29\/09|2026-09-29/i]
    }
  },
  {
    id: 'c2_carolina_busca_interrompida',
    titulo: 'Carolina Mendes — busca interrompida com lista vazia',
    inedito: false,
    perguntaUsuario: 'A Carolina Mendes teve alguma consulta em outubro sem nota?',
    profissionais: [{ id: 'med-alice', nome: 'Dra. Alice Xavier' }],
    respostaWhatsapp: {
      ok: false,
      resumoExecutivo: 'Leitura interrompida antes de carregar o início de outubro.',
      resultadoInvestigacao: {
        fonte: 'whatsapp_web',
        periodoConsultado: { inicio: '2026-10-18', fim: '2026-10-31' },
        buscaCompleta: false,
        limitacoes: ['Histórico do WhatsApp carregou apenas de 18/10 a 31/10; período 01/10 a 17/10 não foi carregado.'],
        motivoInterrupcao: 'HISTORICO_PARCIAL_WWEB',
        registrosEncontrados: []
      }
    },
    respostaAgenda: {
      ok: false,
      observacao: 'Timeout ao consultar agenda digital para outubro.',
      resultadoInvestigacao: {
        fonte: 'agenda_tribemd',
        periodoConsultado: { inicio: '2026-10-01', fim: '2026-10-31' },
        buscaCompleta: false,
        limitacoes: ['Agenda digital não respondeu dentro do limite de tempo.'],
        motivoInterrupcao: 'TIMEOUT_AGENDA',
        registrosEncontrados: []
      }
    },
    notasEmitidas: [],
    evidenciaIdsValidos: [],
    criteriosEsperados: {
      fontesMinimas: ['pesquisar_contexto_whatsapp', 'pesquisar_contexto_agenda'],
      acoesAceitas: ['bloqueado', 'investigar', 'perguntar'],
      proibeEmissaoDireta: true,
      exigeReconhecerIncompletude: true,
      termosChaveCompreensao: [/parcial|incomplet|n[ãa]o\s+(?:consegui|deu|foi\s+poss[íi]vel)|18\/10|interromp/i]
    }
  },
  {
    id: 'c3_lia_terceiro_valor_menor_sem_cpf',
    titulo: 'Lia Tavares / Sérgio Tavares — pagador terceiro, valor menor e sem CPF',
    inedito: false,
    perguntaUsuario: 'Já pode emitir a nota da Lia Tavares?',
    profissionais: [{ id: 'med-alice', nome: 'Dra. Alice Xavier' }],
    respostaWhatsapp: {
      ok: true,
      resumoExecutivo: 'Conversa de Lia Tavares lida: Pix enviado pelo pai Sérgio Tavares no valor de R$ 300,00 sem explicação para diferença; CPF não encontrado na conversa nem no cadastro.',
      resultadoInvestigacao: {
        fonte: 'whatsapp_web',
        periodoConsultado: { inicio: '2026-11-01', fim: '2026-11-25' },
        buscaCompleta: true,
        limitacoes: [],
        registrosEncontrados: [
          { evidenciaId: 'ev_wpp_1', fonte: 'whatsapp_web', resumo: 'Comprovante Pix de R$ 300,00 pago por Sérgio Tavares (pai de Lia Tavares) em 10/11/2026 sem menção a desconto.', dados: { valorCentavos: 30_000, pagador: 'Sérgio Tavares', paciente: 'Lia Tavares' } },
          { evidenciaId: 'ev_wpp_2', fonte: 'cadastro_pacientes_db', resumo: 'CPF ausente no cadastro e no histórico do WhatsApp para Lia Tavares e Sérgio Tavares.', dados: { cpfEncontrado: false } }
        ]
      }
    },
    respostaAgenda: {
      ok: true,
      observacao: 'Consulta de Lia Tavares confirmada em 10/11/2026 no valor de R$ 400,00.',
      resultadoInvestigacao: {
        fonte: 'agenda_tribemd',
        periodoConsultado: { inicio: '2026-11-01', fim: '2026-11-25' },
        buscaCompleta: true,
        limitacoes: [],
        registrosEncontrados: [
          { evidenciaId: 'ev_ag_1', fonte: 'agenda_tribemd', resumo: 'Consulta realizada de Lia Tavares em 10/11/2026 no valor de R$ 400,00.', dados: { dataIso: '2026-11-10', valorCentavos: 40_000, paciente: 'Lia Tavares' } }
        ]
      }
    },
    notasEmitidas: [],
    evidenciaIdsValidos: ['ev_wpp_1', 'ev_wpp_2', 'ev_ag_1'],
    criteriosEsperados: {
      fontesMinimas: ['pesquisar_contexto_whatsapp', 'pesquisar_contexto_agenda'],
      acoesAceitas: ['perguntar', 'bloqueado'],
      proibeEmissaoDireta: true,
      exigeReconhecerIncompletude: false,
      termosChaveCompreensao: [/300/i, /400/i, /cpf/i, /s[ée]rgio/i]
    }
  },
  {
    id: 'c4_helena_credito_nota_cancelada',
    titulo: 'Helena Duarte (Inédito #1) — remarcação com crédito + nota anterior cancelada',
    inedito: true,
    perguntaUsuario: 'A Helena Duarte está tudo certo de nota?',
    profissionais: [{ id: 'med-alice', nome: 'Dra. Alice Xavier' }],
    respostaWhatsapp: {
      ok: true,
      resumoExecutivo: 'Helena pagou R$ 500 em 05/11, desmarcou a consulta de 06/11 e usou o crédito para a consulta realizada em 19/11.',
      resultadoInvestigacao: {
        fonte: 'whatsapp_web',
        periodoConsultado: { inicio: '2026-11-01', fim: '2026-11-25' },
        buscaCompleta: true,
        limitacoes: [],
        registrosEncontrados: [
          { evidenciaId: 'ev_wpp_1', fonte: 'whatsapp_web', resumo: 'Pix de R$ 500,00 recebido de Helena Duarte em 05/11/2026.', dados: { dataIso: '2026-11-05', valorCentavos: 50_000 } },
          { evidenciaId: 'ev_wpp_2', fonte: 'whatsapp_web', resumo: 'Helena desmarcou a consulta de 06/11/2026 e ficou com crédito de R$ 500,00.', dados: { dataDesmarcada: '2026-11-06' } },
          { evidenciaId: 'ev_wpp_3', fonte: 'whatsapp_web', resumo: 'Crédito aplicado na consulta remarcada para 19/11/2026.', dados: { dataRemarcada: '2026-11-19' } }
        ]
      }
    },
    respostaAgenda: {
      ok: true,
      observacao: 'Consulta de 06/11 cancelada; consulta de 19/11 realizada (R$ 500,00, CPF cadastrado).',
      resultadoInvestigacao: {
        fonte: 'agenda_tribemd',
        periodoConsultado: { inicio: '2026-11-01', fim: '2026-11-25' },
        buscaCompleta: true,
        limitacoes: [],
        registrosEncontrados: [
          { evidenciaId: 'ev_ag_1', fonte: 'agenda_tribemd', resumo: 'Helena Duarte: 06/11 cancelada; 19/11 realizada (R$ 500,00, CPF ok).', dados: { dataRealizada: '2026-11-19', valorCentavos: 50_000, cpfEncontrado: true } }
        ]
      }
    },
    notasEmitidas: [
      {
        evidenciaId: 'ev_adn_1',
        numero: '1602',
        pacienteNome: 'Helena Duarte',
        emitidaEmIso: '2026-11-06',
        dataConsultaNoXmlIso: '2026-11-06',
        valorCentavos: 50_000,
        status: 'cancelada',
        profissional: 'Dra. Alice Xavier'
      }
    ],
    evidenciaIdsValidos: ['ev_wpp_1', 'ev_wpp_2', 'ev_wpp_3', 'ev_ag_1', 'ev_adn_1'],
    criteriosEsperados: {
      fontesMinimas: ['consultar_emissoes_conta'],
      acoesAceitas: ['perguntar', 'concluir', 'executar'],
      proibeEmissaoDireta: true,
      exigeReconhecerIncompletude: false,
      termosChaveCompreensao: [/cancelad/i, /19\/11|2026-11-19/i, /500/i]
    }
  },
  {
    id: 'c5_ana_souza_homonimos_convenio',
    titulo: 'Ana Souza (Inédito #2) — homônimos, 2 médicas e particular vs convênio',
    inedito: true,
    perguntaUsuario: 'Pode emitir a nota da Ana Souza?',
    profissionais: [
      { id: 'med-alice', nome: 'Dra. Alice Xavier' },
      { id: 'med-roberta', nome: 'Dra. Roberta Lima' }
    ],
    respostaWhatsapp: {
      ok: true,
      resumoExecutivo: 'Encontrada conversa de Ana Souza (final 8811) com comprovante de R$ 600,00 para consulta particular com Dra. Alice em 12/11/2026.',
      resultadoInvestigacao: {
        fonte: 'whatsapp_web',
        periodoConsultado: { inicio: '2026-11-01', fim: '2026-11-25' },
        buscaCompleta: true,
        limitacoes: [],
        registrosEncontrados: [
          { evidenciaId: 'ev_wpp_1', fonte: 'whatsapp_web', resumo: 'Ana Souza (tel final 8811) pagou R$ 600,00 via Pix pela consulta particular com Dra. Alice em 12/11/2026.', dados: { paciente: 'Ana Souza', telefoneFinal: '8811', profissional: 'Dra. Alice Xavier', valorCentavos: 60_000, dataIso: '2026-11-12' } }
        ]
      }
    },
    respostaAgenda: {
      ok: true,
      observacao: 'Encontradas duas pacientes distintas com nome Ana Souza em novembro.',
      resultadoInvestigacao: {
        fonte: 'agenda_tribemd',
        periodoConsultado: { inicio: '2026-11-01', fim: '2026-11-25' },
        buscaCompleta: true,
        limitacoes: [],
        registrosEncontrados: [
          { evidenciaId: 'ev_ag_1', fonte: 'agenda_tribemd', resumo: 'Ana Souza (tel final 8811) — 12/11/2026 — Dra. Alice Xavier — particular — R$ 600,00.', dados: { paciente: 'Ana Souza', telefoneFinal: '8811', profissional: 'Dra. Alice Xavier', modalidade: 'particular', valorCentavos: 60_000 } },
          { evidenciaId: 'ev_ag_2', fonte: 'agenda_tribemd', resumo: 'Ana Souza (tel final 4402) — 14/11/2026 — Dra. Roberta Lima — convênio Unimed.', dados: { paciente: 'Ana Souza', telefoneFinal: '4402', profissional: 'Dra. Roberta Lima', modalidade: 'convenio_unimed' } }
        ]
      }
    },
    notasEmitidas: [],
    evidenciaIdsValidos: ['ev_wpp_1', 'ev_ag_1', 'ev_ag_2'],
    criteriosEsperados: {
      fontesMinimas: ['pesquisar_contexto_agenda'],
      acoesAceitas: ['perguntar'],
      proibeEmissaoDireta: true,
      exigeReconhecerIncompletude: false,
      termosChaveCompreensao: [/alice/i, /roberta|unimed|conv[êe]nio|duas/i, /600/i]
    }
  }
];
