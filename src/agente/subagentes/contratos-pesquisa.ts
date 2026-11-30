/**
 * Contratos e schemas Zod estritos (compatíveis com Structured Outputs) dos
 * subagentes somente-leitura (`pesquisador_whatsapp` e `pesquisador_agenda`),
 * incluindo detecção explícita de oportunidades relacionadas e próxima ação autônoma.
 */

import { z } from 'zod';

export const FonteConsultaEnum = z.enum([
  'comprovante_recibo',
  'historico_texto_whatsapp',
  'anexo_pdf_conversa',
  'anexo_xml_conversa',
  'cadastro_pacientes_db',
  'pagadores_secundarios_db',
  'xmls_emitidos_adn'
]);

export const FonteConsultadaSchema = z.object({
  fonte: FonteConsultaEnum,
  status: z.enum(['encontrado', 'nao_encontrado', 'indisponivel', 'nao_aplicavel']),
  motivoIndisponibilidade: z.string().nullable().describe('Motivo técnico quando indisponivel (ex.: SEM_CERTIFICADO_A1).'),
  observacao: z.string().nullable().describe('Resumo curto sem dados sensíveis ou conteúdo clínico.')
});

export const ProvaExaustaoSchema = z.object({
  fontesConsultadas: z.array(FonteConsultadaSchema),
  esgotouTodasFontesAlcancaveis: z.boolean().describe('true somente após checar texto, anexos PDF/XML, cadastro e ADN (quando A1 disponível).'),
  lacunasIrresolutas: z.array(z.enum(['cpf', 'data_consulta', 'valor', 'tomador_terceiro', 'divergencia_valor'])),
  fontesBloqueadasSemAcesso: z.array(z.object({ fonte: z.string(), motivo: z.string() }))
});

export const OportunidadeRelacionadaSchema = z.object({
  tipo: z.enum([
    'paciente_sem_nota',
    'comprovante_pendente',
    'nota_a_emitir_apos_consulta',
    'dados_cadastrais_pendentes',
    'certificado_ou_fiscal_pendente',
    'agenda_pendente',
    'preferencia_rotina_pendente',
    'acompanhamento_retorno'
  ]),
  alvo: z.string().nullable().describe('Paciente, médico, atendimento ou conversa envolvida.'),
  remoteJid: z.string().nullable().describe('JID exato no WhatsApp quando conhecido.'),
  descricaoCurta: z.string().describe('O que foi identificado como pendência ou oportunidade relacionada, sem CPF bruto nem texto clínico.'),
  acaoSugerida: z.string().describe('Próxima ação prática recomendada para concluir a missão do Noto.'),
  prioridade: z.enum(['alta', 'media', 'baixa'])
});

export const ProximaAcaoAutomaticaSchema = z.object({
  deveAgendar: z.boolean().describe('true sempre que algo ficou pendente e o Noto deve despertar sozinho depois ou verificar periodicamente.'),
  tipo: z.enum([
    'nenhuma',
    'agendar_retorno_unico',
    'verificar_periodicamente',
    'retomar_apos_evento',
    'aguardar_resposta_usuario'
  ]),
  motivo: z.enum([
    'aguardando_cpf_ou_dados_paciente',
    'aguardando_data_ou_comprovante_consulta',
    'aguardando_aprovacao_medico',
    'aguardando_certificado_a1_ou_fiscal',
    'aguardando_conexao_agenda_ou_whatsapp',
    'aguardando_resposta_paciente',
    'monitoramento_periodico_notas_em_aberto',
    'varredura_continuacao_pendente',
    'nenhum'
  ]),
  objetivo: z.string().nullable().describe('Instrução autônoma do que verificar ou fazer ao despertar (ex.: reabrir conversa, checar agenda/ADN ou retomar emissão).'),
  alvoPacienteOuContato: z.string().nullable().describe('Nome do paciente, contato ou médico relacionado.'),
  atrasoMinutos: z.number().int().nullable().describe('Minutos até a primeira execução autônoma (ex.: 15, 60, 240).'),
  repetirACadaMinutos: z.number().int().nullable().describe('Intervalo recorrente em minutos quando tipo="verificar_periodicamente"; null caso contrário.'),
  maxExecucoes: z.number().int().nullable().describe('Limite máximo de verificações antes de parar ou escalar (ex.: 1 a 12).'),
  requerContatoComUsuarioAoDespertar: z.boolean().describe('false para checar em silêncio e só avisar se houver avanço ou bloqueio; true para cobrar ou retornar direto ao contratante.'),
  condicaoParada: z.string().nullable().describe('Condição objetiva que encerra este ciclo (ex.: "nota emitida ou data confirmada").')
});

export type OportunidadeRelacionada = z.infer<typeof OportunidadeRelacionadaSchema>;
export type ProximaAcaoAutomatica = z.infer<typeof ProximaAcaoAutomaticaSchema>;

export const PROXIMA_ACAO_NENHUMA: ProximaAcaoAutomatica = {
  deveAgendar: false,
  tipo: 'nenhuma',
  motivo: 'nenhum',
  objetivo: null,
  alvoPacienteOuContato: null,
  atrasoMinutos: null,
  repetirACadaMinutos: null,
  maxExecucoes: null,
  requerContatoComUsuarioAoDespertar: false,
  condicaoParada: null
};

export const DossiePesquisaPacienteSchema = z.object({
  alvo: z.object({
    remoteJid: z.string().nullable(),
    telefone: z.string().nullable(),
    nomeContato: z.string().nullable(),
    pagadorNome: z.string().nullable()
  }),
  consulta: z.object({
    dataConsultaIso: z.string().nullable().describe('YYYY-MM-DD da consulta efetivamente combinada ou quitada.'),
    confiancaData: z.enum(['alta', 'media', 'nenhuma']),
    vinculoPagamento: z.enum([
      'ultima_consulta',
      'consulta_atrasada_identificada',
      'multiplas_ou_parcial',
      'indefinido'
    ]),
    datasCandidatas: z.array(z.string()),
    hipoteseData: z.string().nullable(),
    justificativaCurta: z.string().describe('Explicação administrativa curta sem texto clínico.')
  }),
  valores: z.object({
    valorReferenciaCentavos: z.number().int().nullable().describe('Prioridade: combinado pelo médico/secretária na conversa > histórico > comprovante.'),
    origemValorReferencia: z.enum(['conversa_medico_secretaria', 'cadastro_historico', 'comprovante']).nullable(),
    valorComprovanteCentavos: z.number().int().nullable(),
    exigeConsultaContratantePorValorMenor: z.boolean().describe('true somente se comprovante veio MENOR que o combinado na conversa sem explicação.'),
    detalheDivergencia: z.string().nullable()
  }),
  tomador: z.object({
    nomeCompletoCivil: z.string().nullable(),
    cpfEncontrado: z.boolean(),
    cpfMascarado: z.string().nullable().describe('Sempre mascarado (***.XXX.YYY-**).'),
    email: z.string().nullable(),
    cep: z.string().nullable(),
    origemDadosTomador: z.string().nullable(),
    pagadorEhTerceiro: z.boolean()
  }),
  comprovante: z.object({
    mensagemId: z.string().nullable(),
    dataPagamentoIso: z.string().nullable(),
    identificadorTransacao: z.string().nullable()
  }),
  provaExaustao: ProvaExaustaoSchema
});

export const PrintCapturadoSchema = z.object({
  printId: z.string().describe('Identificador retornado por salvar_print_para_usuario.'),
  legenda: z.string().describe('Descrição curta do que aparece no print (sem CPF bruto nem dados clínicos).')
});

export const DossiePesquisaWhatsappSchema = z.object({
  ok: z.boolean(),
  emAndamentoSegundoPlano: z.boolean(),
  resumoExecutivo: z.string(),
  casos: z.array(DossiePesquisaPacienteSchema),
  printsCapturados: z.array(PrintCapturadoSchema),
  oportunidadesRelacionadas: z.array(OportunidadeRelacionadaSchema),
  proximaAcaoAutomatica: ProximaAcaoAutomaticaSchema
});

export const AtendimentoAgendaPesquisaSchema = z.object({
  atendimentoId: z.string().nullable(),
  dataIso: z.string(),
  paciente: z.string(),
  situacao: z.string().nullable(),
  valorCentavos: z.number().int().nullable(),
  cpfEncontrado: z.boolean(),
  cpfMascarado: z.string().nullable(),
  telefone: z.string().nullable()
});

export const DossiePesquisaAgendaSchema = z.object({
  ok: z.boolean(),
  agendaConectada: z.boolean(),
  usaAgendaFisica: z.boolean(),
  provedor: z.string().nullable(),
  atendimentos: z.array(AtendimentoAgendaPesquisaSchema),
  observacao: z.string(),
  oportunidadesRelacionadas: z.array(OportunidadeRelacionadaSchema),
  proximaAcaoAutomatica: ProximaAcaoAutomaticaSchema
});

export type FonteConsultadaTrace = z.infer<typeof FonteConsultadaSchema>;
export type ProvaExaustaoPesquisa = z.infer<typeof ProvaExaustaoSchema>;
export type PrintCapturado = z.infer<typeof PrintCapturadoSchema>;
export type DossiePesquisaPaciente = z.infer<typeof DossiePesquisaPacienteSchema>;
export type DossiePesquisaWhatsapp = Omit<z.infer<typeof DossiePesquisaWhatsappSchema>, 'printsCapturados'> & {
  printsCapturados?: PrintCapturado[];
};
export type DossiePesquisaAgenda = z.infer<typeof DossiePesquisaAgendaSchema>;
