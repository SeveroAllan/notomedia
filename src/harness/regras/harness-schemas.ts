/**
 * Contratos Zod e tipos TypeScript compartilhados entre o Runtime do Harness
 * (Planner com Rubric, Montagem, Executor, Validador e TextChat) e a UI
 * do Studio em React Flow. Inclui normalização tolerante a booleanos/JSON de
 * provedores NVIDIA NIM.
 */

import { OperacaoMemoriaSchema } from './memoria-pessoa.js';
import { AjusteSeguimentosSchema, OperacaoSeguimentoSchema } from './seguimentos.js';
import { LeituraMomentoSchema } from './leitura-momento.js';
import { IdentidadeUsuarioSchema } from './identidade-usuario.js';
import { z } from 'zod';
import type { NoHarnessId } from './topologia-harness.js';
import { OperacaoAssuntoSchema } from './assuntos-abertos.js';

export const NivelPermissaoSchema = z.enum(['ler', 'escrever', 'executar', 'excluir']);

export const BooleanoNvidiaSchema = z.preprocess(valor => {
  if (valor === true || valor === 'true' || valor === 'True') return true;
  if (valor === false || valor === 'false' || valor === 'False') return false;
  return valor;
}, z.boolean());

export const MensagemAcumuladaSchema = z.object({
  message_id: z.string().min(1),
  timestamp: z.string().min(1),
  texto: z.string(),
  tipo: z.enum(['texto', 'audio_transcrito', 'imagem']).default('texto'),
  /** JID real do chat no WhatsApp (pode ser @lid). Usado para lido e reação. */
  remote_jid: z.string().optional()
});

export const TurnoEntradaSchema = z.object({
  thread_id: z.string().min(1),
  tenant_id: z.string().min(1),
  remetente_whatsapp: z.string().min(1),
  mensagens_acumuladas: z.array(MensagemAcumuladaSchema).min(1),
  texto_consolidado: z.string().min(1),
  /** Retomada automática e limitada (1x) após bloqueio total da porta de saída: a mensagem já está na memória e não agenda nova retomada. */
  retomada_porta: z.boolean().optional()
});

export const GuardrailResultadoSchema = z.object({
  liberado: BooleanoNvidiaSchema,
  motivo_bloqueio: z.string().nullable().optional(),
  tenant_autorizado: BooleanoNvidiaSchema,
  pii_mascarado_em_log: BooleanoNvidiaSchema,
  risco_detectado: z.enum(['baixo', 'medio', 'alto'])
});

export const RubricItemSchema = z.object({
  id: z.string().min(1),
  criterio: z.string().min(1),
  obrigatorio: BooleanoNvidiaSchema,
  evidencia_exigida: z.enum(['ancora_whatsapp', 'registro_nf', 'texto_calculado']),
  como_verificar: z.string().min(1)
});

export const SubtarefaPlanejadaSchema = z.object({
  id: z.string().min(1),
  titulo: z.string().min(1),
  papel: z.string().min(1),
  objetivo: z.string().min(1),
  permissoes: z.array(NivelPermissaoSchema).min(1),
  tools_solicitadas: z.array(z.string()),
  resultado_esperado: z.string().min(1),
  rubrica: z.array(RubricItemSchema).min(1),
  depende_de: z
    .array(z.string())
    .default([])
    .describe('IDs de subtarefas cujo resultado precisa estar pronto antes desta iniciar. Vazio = pode rodar em paralelo.'),
  contato_alvo: z.string().nullable().default(null),
  medico_alvo: z.string().nullable().default(null),
  finalidade: z.enum(['consulta', 'emissao', 'envio', 'cancelamento', 'outra']).default('consulta'),
  cpf_destino_se_faltar: z.enum(['paciente', 'contratante', 'nao_aplicavel']).default('nao_aplicavel'),
  max_tentativas: z.number().int().min(1).max(6).default(3)
});

export const BlocoIntencaoSchema = z.object({
  id: z.string().min(1),
  mensagens_referentes: z.array(z.string()).min(1),
  tipo: z.enum([
    'saudacao_ou_relacionamento',
    'conversa_aleatoria_fora_escopo',
    'demanda_servico_com_acao',
    'pre_requisito_conta'
  ]),
  destino: z.enum(['text_chat_imediato', 'subagente']),
  orientacao_natural: z.string().min(1),
  subtarefa_id: z.string().nullable().optional()
});

export const InterpretacaoTurnoSchema = z.object({
  saudacao: z.enum(['nenhuma', 'inicial', 'repetida']).default('nenhuma'),
  reacao: z.enum(['nenhuma', 'olhos', 'coracao']).default('nenhuma'),
  somente_consulta: BooleanoNvidiaSchema.default(false),
  suspender_acoes: BooleanoNvidiaSchema.default(false),
  medico_alvo: z.string().nullable().default(null),
  confirmacao_conta: z.enum(['nenhuma', 'confirmada', 'recusada']).default('nenhuma'),
  conexao: z.enum(['nenhuma', 'confirmada_codigo', 'confirmada_qr', 'recusada']).default('nenhuma'),
  mensagens_confirmacao_ids: z.array(z.string()).default([]),
  conexao_origem: z.enum(['nenhuma', 'pedido_explicito', 'aceite_de_oferta']).default('nenhuma'),
  /** Id de uma oferta aberta em contexto_comum.dinamico.ofertas_pendentes que o aceite autoriza. */
  oferta_ref_id: z.string().nullable().default(null),
  /** Link seguro de onboarding que o sistema deve enviar agora (o sistema envia em mensagem própria; a URL não passa pelo modelo). */
  envio_link: z.enum(['nenhum', 'agenda', 'certificado', 'cadastro_profissionais']).default('nenhum'),
  nome_agenda: z.string().nullable().default(null),
  resposta_pendente: z.string().nullable().default(null),
  trabalhos_cancelados_ids: z.array(z.string()).default([])
});
export type InterpretacaoTurno = z.infer<typeof InterpretacaoTurnoSchema>;

export const ACOES_OFERECIVEIS = ['conectar_whatsapp_web'] as const;
export const AcaoOferecivelSchema = z.enum(ACOES_OFERECIVEIS);

export const EntregaTextChatSchema = z.object({
  fatos_autorizados: z.array(z.string()).default([]),
  proibido_afirmar: z.array(z.string()).default([]),
  perguntas: z.array(z.string()).default([]),
  valores_para_copiar: z.array(z.string()).default([]),
  ordem_semantica: z.array(z.string()).default([]),
  acao_se_contexto_mudou: z.enum(['descartar_fala', 'replanejar']).default('replanejar'),
  pedidos_tratados: z.array(z.string()).default([]),
  /** Ações que a fala pode oferecer e que ficam registradas como oferta pendente se forem de fato entregues. */
  ofertas: z.array(z.object({ acao: AcaoOferecivelSchema })).default([])
});
export type EntregaTextChat = z.infer<typeof EntregaTextChatSchema>;

export const PlannerDecisaoSchema = z.object({
  interpretacao: InterpretacaoTurnoSchema.default({}),
  /** Decisão semântica do planner: false = não há nada a dizer neste turno (silêncio). Ausente/nulo = responder. */
  responder: z.preprocess(v => (v === null || v === undefined ? true : v), BooleanoNvidiaSchema).default(true),
  motivo_silencio: z.string().nullable().default(null),
  orientacao_text_chat: z.string().nullable().default(null),
  analise_pedido: z.string().min(1),
  classificacao_assunto: z
    .enum([
      'fiscal_operacional',
      'onboarding_conexao_wpp',
      'saudacao_ou_confirmacao',
      'contratacao',
      'fora_de_escopo_pessoal'
    ])
    .default('fiscal_operacional'),
  modo_execucao: z.enum(['responder_direto', 'executar_subtarefas']).default('executar_subtarefas'),
  orientacao_resposta_direta: z.string().nullable().optional(),
  entrega_text_chat: EntregaTextChatSchema.default({}),
  /** Operações propostas sobre assuntos_abertos; o código as aplica de forma determinística. */
  operacoes_assuntos: z.array(OperacaoAssuntoSchema).default([]),
  /** Nome e tratamento que o contratante informou nesta conversa (null = nada novo). O código guarda e calcula o estado. */
  identidade_usuario: IdentidadeUsuarioSchema.nullable().default(null),
  /** Leitura do tom e do momento deste turno (não persistente); orienta o text_chat. */
  leitura_do_momento: LeituraMomentoSchema.nullable().default(null),
  /** Memória sobre a pessoa e seguimentos: o Planner propõe, o código aplica e valida. */
  operacoes_memoria: z.array(OperacaoMemoriaSchema).default([]),
  operacoes_seguimentos: z.array(OperacaoSeguimentoSchema).default([]),
  /** Só depois de acordo explícito do contratante (janela, frequência, teto). Nunca altera o modo seco/real. */
  ajuste_seguimentos: AjusteSeguimentosSchema.nullable().default(null),
  /** Apagar a conversa e os dados dela: 'solicitado' (a pessoa pediu) e depois 'confirmado' (ela confirmou). O código só apaga com os dois, nessa ordem. */
  pedido_apagar_dados: z.enum(['nenhum', 'solicitado', 'confirmado']).default('nenhum'),
  estrategia: z.string().min(1),
  exige_confirmacao_humana: BooleanoNvidiaSchema,
  atribuicoes: z.array(BlocoIntencaoSchema).default([]),
  subtarefas: z.array(SubtarefaPlanejadaSchema)
});

export const WorkflowSpecSubagentSchema = z.object({
  subtarefa_id: z.string().min(1),
  titulo: z.string().min(1),
  papel: z.string().min(1),
  objetivo: z.string().min(1),
  resultado_esperado: z.string().min(1),
  permissoes: z.array(NivelPermissaoSchema),
  tools_liberadas: z.array(z.string()),
  rubrica: z.array(RubricItemSchema)
});

export const MontagemHarnessSnapshotSchema = z.object({
  subtarefa_id: z.string().min(1),
  modelo_executor: z.string().min(1),
  modelo_validador: z.string().min(1),
  skill_md_carregada: z.string().min(1),
  permissoes_aplicadas: z.array(NivelPermissaoSchema),
  tools_injetadas: z.array(z.string()),
  tools_bloqueadas: z.array(z.string()),
  workflow_spec: WorkflowSpecSubagentSchema,
  memoria_ativa: z.object({
    episodica: z.boolean(),
    semantica: z.boolean(),
    rag_regras_fiscais: z.boolean()
  }),
  recursion_limit: z.number().int().min(1),
  prefix_cache_ordenado: z.boolean()
});

export const EvidenciaAncoraSchema = z.object({
  id: z.string().min(1),
  fonte: z.enum(['whatsapp_web', 'emissor_nf', 'banco_notas']),
  chat_id: z.string().nullable().optional(),
  contato_nome: z.string().nullable().optional(),
  data: z.string().min(1),
  horario_inicio: z.string().min(1),
  horario_fim: z.string().min(1),
  message_ids: z.array(z.string()),
  trecho_recortado: z.string().min(1),
  historico_cache_key: z.string().min(1)
});

export const AchadoNotaFiscalSchema = z.object({
  item_id: z.string().min(1),
  paciente_nome: z.string().min(1),
  documento: z.string().nullable().optional(),
  valor: z.number().nullable().optional(),
  situacao: z.enum(['emitir_nova', 'reenviar_existente', 'ja_enviada', 'dados_incompletos']),
  nf_id: z.string().nullable().optional(),
  evidencia_id: z.string().min(1)
});

export const SubagentResultadoSchema = z.object({
  subtarefa_id: z.string().min(1),
  tentativa_atual: z.number().int().min(1),
  status: z.enum(['concluido', 'parcial', 'erro']),
  resumo_execucao: z.string().min(1),
  achados: z.array(AchadoNotaFiscalSchema),
  evidencias: z.array(EvidenciaAncoraSchema),
  autochecagem_rubrica: z.array(
    z.object({
      rubric_id: z.string().min(1),
      atendido: BooleanoNvidiaSchema,
      evidencia_id: z.string().nullable().optional()
    })
  )
});

export const AvaliacaoRubricItemSchema = z.object({
  rubric_id: z.string().min(1),
  passou: BooleanoNvidiaSchema,
  valido_na_fonte: BooleanoNvidiaSchema,
  evidencia_id: z.string().nullable().optional(),
  motivo: z.string().min(1)
});

export const ValidadorResultadoSchema = z.object({
  subtarefa_id: z.string().min(1),
  confianca: z.enum(['alta', 'media', 'baixa']),
  avaliacao_rubrica: z.array(AvaliacaoRubricItemSchema).min(1),
  itens_aprovados_ids: z.array(z.string()),
  rubrics_aprovadas_ids: z.array(z.string()),
  lacunas: z.array(z.string()),
  instrucao_follow_up: z.string().nullable()
});

export const BalaoWhatsappSchema = z.object({
  texto: z.string().trim().min(1),
  papel: z.enum(['contexto', 'instrucao', 'valor_para_copiar', 'pergunta']).default('contexto')
});

export const RespostaFinalSchema = z
  .object({
    baloes_whatsapp: z.array(BalaoWhatsappSchema).min(1).max(8),
    aguardando_confirmacao_hitl: BooleanoNvidiaSchema,
    idempotency_key: z.string().min(1),
    /** Ações que a fala realmente ofereceu (subconjunto de entrega_text_chat.ofertas). */
    ofertas_feitas: z.array(AcaoOferecivelSchema).default([])
  })
  .transform(resposta => ({
    ...resposta,
    mensagem_whatsapp: resposta.baloes_whatsapp.map(balao => balao.texto).join('\n\n')
  }));

/**
 * Saída do text_chat na CONTINUIDADE (resultado validado chegando). O modelo pode declarar que não há
 * nada novo a dizer (decisão semântica dele, sem regra de código). Só existe na continuidade: a abertura
 * e a resposta direta ao contratante usam RespostaFinalSchema e nunca terminam em silêncio.
 */
export const RespostaContinuidadeSchema = z
  .object({
    nada_novo_a_dizer: BooleanoNvidiaSchema.default(false),
    motivo_silencio: z.string().nullable().default(null),
    baloes_whatsapp: z.array(BalaoWhatsappSchema).max(8).default([]),
    aguardando_confirmacao_hitl: BooleanoNvidiaSchema.default(false),
    idempotency_key: z.string().min(1),
    ofertas_feitas: z.array(AcaoOferecivelSchema).default([])
  })
  .refine(r => (r.nada_novo_a_dizer ? r.baloes_whatsapp.length === 0 : r.baloes_whatsapp.length >= 1), {
    message: 'nada_novo_a_dizer=true exige baloes_whatsapp vazio; caso contrário ao menos 1 balão.'
  });
export type RespostaContinuidade = z.infer<typeof RespostaContinuidadeSchema>;

export type TurnoEntrada = z.infer<typeof TurnoEntradaSchema>;
export type GuardrailResultado = z.infer<typeof GuardrailResultadoSchema>;
export type RubricItem = z.infer<typeof RubricItemSchema>;
export type SubtarefaPlanejada = z.infer<typeof SubtarefaPlanejadaSchema>;
export type BlocoIntencao = z.infer<typeof BlocoIntencaoSchema>;
export type PlannerDecisao = z.infer<typeof PlannerDecisaoSchema>;
export type WorkflowSpecSubagent = z.infer<typeof WorkflowSpecSubagentSchema>;
export type MontagemHarnessSnapshot = z.infer<typeof MontagemHarnessSnapshotSchema>;
export type EvidenciaAncora = z.infer<typeof EvidenciaAncoraSchema>;
export type AchadoNotaFiscal = z.infer<typeof AchadoNotaFiscalSchema>;
export type SubagentResultado = z.infer<typeof SubagentResultadoSchema>;
export type AvaliacaoRubricItem = z.infer<typeof AvaliacaoRubricItemSchema>;
export type ValidadorResultado = z.infer<typeof ValidadorResultadoSchema>;
export type BalaoWhatsapp = z.infer<typeof BalaoWhatsappSchema>;
export type RespostaFinal = z.infer<typeof RespostaFinalSchema>;

export type StudioNodeId = NoHarnessId;

export type StudioNodeStatus = 'idle' | 'running' | 'done' | 'retry' | 'skipped' | 'interrupted' | 'error';

export interface StudioNode {
  id: StudioNodeId;
  label: string;
  subtitulo: string;
  status: StudioNodeStatus;
  source_ids: StudioNodeId[];
  target_ids: StudioNodeId[];
  hover_popup: {
    resumo: string;
    itens_internos: { chave: string; valor: string }[];
  };
}

export interface StudioPainelEtapa {
  turno: number;
  node_id: StudioNodeId;
  titulo: string;
  timestamp: string;
  duracao_ms: number;
  dados_estruturados: Record<string, unknown>;
}

export function extrairJsonLimpoResposta(texto: string): unknown {
  const limpo = texto.trim();
  const bloco = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(limpo);
  const candidato = bloco?.[1] ? bloco[1].trim() : limpo;
  const inicio = candidato.indexOf('{');
  const fim = candidato.lastIndexOf('}');
  const recorte = inicio >= 0 && fim > inicio ? candidato.slice(inicio, fim + 1) : candidato;
  return JSON.parse(recorte) as unknown;
}
