import { ContinuidadeTextChat } from '../io/continuidade-text-chat.js';
import { memoriaParaContexto } from '../regras/memoria-pessoa.js';
import { montarLimitesDoTurno } from '../regras/limites-do-turno.js';
import { normalizarLeituraMomento } from '../regras/leitura-momento.js';
import { montarEstadoIdentidade, type ApresentacaoAtendimento } from '../regras/identidade-usuario.js';
import { enviarBaloesWhatsapp } from '../io/enviar-baloes-whatsapp.js';
import type { PortaConexaoHarness, ResultadoConexaoHarness } from '../io/conexao-whatsapp-harness.js';
import { CATALOGO_TOOLS_HARNESS } from '../regras/harness-config.js';
import { CAPACIDADES_RUNTIME_HARNESS, ORIENTACAO_FISCAL_SEM_FONTE_REAL, TOOLS_EXECUTAVEIS_HARNESS, type CapacidadesRuntime } from '../regras/capacidades-runtime.js';
import { validarAncorasNaFonte } from '../regras/validar-ancoras-na-fonte.js';
/**
 * Orquestrador principal do Harness: conecta Buffer → Guardrails → Planner
 * (com Rubric) → Montagem determinística → Loop Subagente ↔ Validador (modelo
 * distinto + commit parcial) → TextChat → Evolution, emitindo cada etapa
 * para o Checkpointer e Studio React Flow.
 *
 * As subtarefas do Planner respeitam `depende_de`: independentes rodam em
 * paralelo (Promise.all por onda) e dependentes aguardam o resultado validado
 * das suas dependências, que é injetado no contexto do Subagente. Cada
 * subtarefa tem estado de loop, tools e aprovação PRÓPRIOS — nada vaza entre
 * contextos.
 */

import { pendenciasSemSatisfacaoHa } from '../regras/pendencias-sem-satisfacao.js';
import { montarContextoContaParaTextChat, montarContextoUsuarioParaPlanner } from '../regras/contexto-usuario.js';
import { montarContextoComumHarness, resumirContextoComumEnviado } from '../regras/contexto-comum-harness.js';
import { feedbackParaPrompt, planejarComValidacao } from '../regras/validador-plano.js';
import { verificarFalaDeSaida } from '../regras/porta-saida-harness.js';
import { registrarTelemetria } from '../io/telemetria-harness.js';
import { sinalizarInicioResposta, unirMensagens } from '../io/sinais-resposta.js';
import type { PortaContaHarness } from '../io/porta-conta-harness.js';
import { decidirAcaoConta } from '../regras/confirmacao-conta.js';
import { skillOnboardingSeNecessaria } from '../regras/skill-onboarding.js';
import { montarPromptPlannerJson } from '../regras/prompt-planner.js';
import {
  MODELO_NVIDIA_ULTRA,
  MODELO_TEXT_CHAT_PADRAO,
  MODELO_VALIDADOR_PADRAO
} from '../regras/harness-config.js';
import {
  GuardrailResultadoSchema,
  PlannerDecisaoSchema,
  RespostaFinalSchema,
  RespostaContinuidadeSchema,
  SubagentResultadoSchema,
  ValidadorResultadoSchema,
  type AchadoNotaFiscal,
  type EntregaTextChat,
  EntregaTextChatSchema,
  type EvidenciaAncora,
  type PlannerDecisao,
  type RespostaFinal,
  type SubagentResultado,
  type SubtarefaPlanejada,
  type TurnoEntrada,
  type ValidadorResultado
} from '../regras/harness-schemas.js';
import { avaliarGuardrailsEntrada, type OpcoesGuardrailEntrada } from '../regras/guardrails-entrada.js';
import {
  formatarBriefingWorkflowSpec,
  montarHarnessParaSubtarefa,
  ordenarContextoEstavelParaVolatil
} from '../regras/montar-harness.js';
import {
  consolidarCommitParcial,
  criarEstadoIncrementalLoop,
  todasRubricsObrigatoriasPassaram,
  type EstadoIncrementalLoop
} from '../regras/avaliar-rubrica-loop.js';
import type { PortaModeloJson } from '../io/cliente-nvidia-ultra.js';
import type { PortaCanalEvolution } from '../io/adaptador-evolution-docker.js';
import type { CheckpointerHarness } from '../io/checkpointer-harness.js';
import type { PromptsHarness } from '../io/carregar-prompts-harness.js';
import {
  auditarEvidenciasNaFonte,
  coletarContextoPermitidoSubagente
} from '../io/coletar-evidencias-dominio.js';
import {
  RepositorioHistoricoWppCache,
  type PortaFontesDominioHarness
} from '../io/repositorio-historico-wpp.js';
import { montarChecklistCadastro } from '../regras/assuntos-abertos.js';
import { executarEnvioLinkOnboarding } from './envio-link-onboarding.js';
import type { PortaLinksOnboarding } from '../io/porta-links-onboarding.js';
import type { PortaEstadoOnboarding } from '../io/porta-estado-onboarding.js';

export interface DependenciasExecutarHarness {
  readonly modelo: PortaModeloJson;
  readonly checkpointer: CheckpointerHarness;
  readonly fontes: PortaFontesDominioHarness;
  readonly prompts: PromptsHarness;
  readonly canalEvolution?: PortaCanalEvolution;
  readonly cacheWpp?: RepositorioHistoricoWppCache;
  readonly conexaoHarness?: PortaConexaoHarness;
  readonly contaHarness?: PortaContaHarness;
  /** Envio de links seguros do onboarding (cofre). Sem adaptador real ligado: indisponível. */
  readonly linksOnboarding?: PortaLinksOnboarding;
  /** HIPÓTESE configurável: quem atende e contato depois com outra pessoa. Padrão desligado. */
  readonly apresentacaoAtendimento?: ApresentacaoAtendimento;
  /** Leitura do estado de onboarding (conta, profissionais, certificado, agenda). */
  readonly estadoOnboarding?: PortaEstadoOnboarding;
  readonly opcoesGuardrails?: OpcoesGuardrailEntrada;
  readonly whatsappWebConectadoPadrao?: boolean;
  readonly modeloPlannerExecutor?: string;
  readonly modeloValidador?: string;
  readonly modeloTextChat?: string;
  /** Modelo da porta de saída. Padrão: o mesmo do text_chat (inalterado). Opção para testar outro modelo que confira o que o text_chat escreve. */
  readonly modeloPortaSaida?: string;
  /** Capacidades por fonte (conversas/notas reais ou simuladas). Padrão: tudo simulado. */
  readonly capacidadesRuntime?: CapacidadesRuntime;
}

export interface ResultadoExecutarHarness {
  readonly ok: boolean;
  readonly bloqueadoPorGuardrail?: boolean;
  readonly aguardandoHitl?: boolean;
  readonly interrompidoPorContexto?: boolean;
  /** Bloqueio total da porta de saída sem atuação de turno irmão: pede UMA retomada automática (quem chama agenda; turno de retomada não agenda outra). */
  readonly retomadaPorta?: boolean;
  /** Envio parcial sem cobertura comprovada do pedido: o pedido ficou pendente no checkpoint e nenhuma baixa foi dada. Sem retomada automática. */
  readonly coberturaIncompleta?: boolean;
  readonly planner?: PlannerDecisao;
  readonly aprovadoNaRubrica?: boolean;
  readonly resposta?: RespostaFinal;
}

interface ResultadoSubtarefa {
  readonly subtarefaId: string;
  readonly aprovado: boolean;
  readonly estadoLoop: EstadoIncrementalLoop;
  readonly ultimoValidador: ValidadorResultado | null;
  readonly resumo: string;
}

/** Cria a conta só depois de perguntar e o contratante confirmar; o modelo só recebe o resultado. */
export async function resolverContaContratante(p: {
  deps: DependenciasExecutarHarness;
  threadId: string;
  turno: TurnoEntrada;
  classificacao: PlannerDecisao['classificacao_assunto'];
  interpretacao?: PlannerDecisao['interpretacao'];
}): Promise<'perguntar_confirmacao' | 'criada' | null> {
  const { deps, threadId, turno } = p;
  if (!deps.contaHarness) return null;
  const existente = await deps.contaHarness.buscarPorTelefone(turno.remetente_whatsapp);
  const acao = decidirAcaoConta({
    classificacao: p.classificacao,
    confirmacao: p.interpretacao?.confirmacao_conta ?? 'nenhuma',
    referenciasValidas: Boolean(p.interpretacao?.mensagens_confirmacao_ids.length) && p.interpretacao!.mensagens_confirmacao_ids.every(id => turno.mensagens_acumuladas.some(m => m.message_id === id)),
    contaExiste: existente !== null,
    aguardandoConfirmacao: deps.checkpointer.aguardandoConfirmacaoConta(threadId)
  });
  if (acao === 'perguntar_confirmacao') {
    deps.checkpointer.definirAguardandoConfirmacaoConta(threadId, true);
    return 'perguntar_confirmacao';
  }
  if (acao === 'criar') {
    await deps.contaHarness.criarContaParaContratante({ telefone: turno.remetente_whatsapp });
    deps.checkpointer.definirAguardandoConfirmacaoConta(threadId, false);
    return 'criada';
  }
  // qualquer outra resposta cancela a pergunta pendente
  if (deps.checkpointer.aguardandoConfirmacaoConta(threadId) && p.interpretacao?.confirmacao_conta === 'recusada') {
    deps.checkpointer.definirAguardandoConfirmacaoConta(threadId, false);
  }
  return null;
}

export async function executarHarnessFluxo(
  turno: TurnoEntrada,
  deps: DependenciasExecutarHarness
): Promise<ResultadoExecutarHarness> {
  const { checkpointer, fontes, prompts } = deps;
  // Diagnóstico estrutural da chamada real (só contagens/chaves; sem conteúdo). Ativo com HARNESS_LOG_LATENCIA=1.
  const modelo: PortaModeloJson = process.env['HARNESS_LOG_LATENCIA'] === '1'
    ? { gerarJson: req => { const r = resumirContextoComumEnviado(req.userPrompt); if (r) console.log(`[Noto Harness Studio] contexto_comum_enviado ${JSON.stringify(r)}`); return deps.modelo.gerarJson(req); } }
    : deps.modelo;
  const cacheWpp = deps.cacheWpp ?? new RepositorioHistoricoWppCache();
  const threadId = turno.thread_id;
  // Falas do Noto neste turno mudam a versão do contexto; descontamos as próprias para só reagir às de outros turnos.
  let ajusteProprio = 0;
  const versaoEfetiva = () => checkpointer.versaoContexto(threadId) - ajusteProprio;
  const registrarFalaPropria = (texto: string) => {
    const antes = checkpointer.versaoContexto(threadId);
    checkpointer.registrarMensagemMemoria(threadId, 'noto', texto);
    ajusteProprio += checkpointer.versaoContexto(threadId) - antes;
  };
  const modeloPrincipal = deps.modeloPlannerExecutor ?? MODELO_NVIDIA_ULTRA;
  const modeloValidador = deps.modeloValidador ?? MODELO_VALIDADOR_PADRAO;
  const modeloTextChat = deps.modeloTextChat ?? MODELO_TEXT_CHAT_PADRAO;
  const modeloPortaSaida = deps.modeloPortaSaida ?? modeloTextChat;

  checkpointer.atualizarVisual(threadId, {
    mensagensAcumuladas: turno.mensagens_acumuladas.length,
    statusPorNo: { start: 'done', guardrails: 'running', porta_saida: 'idle', silencio: 'idle', pendente: 'idle' }
  });

  const t0 = Date.now();
  const { resultado: guardrail, textoSeguroLog: textoGuardrail } = avaliarGuardrailsEntrada(turno, deps.opcoesGuardrails);
  // Remetente não autorizado: o conteúdo não vai para checkpoint nem log.
  const textoSeguroLog = guardrail.tenant_autorizado === false ? '[conteúdo não registrado: remetente não autorizado]' : textoGuardrail;
  GuardrailResultadoSchema.parse(guardrail);
  checkpointer.registrarEtapa(threadId, {
    turno: 1,
    node_id: 'start',
    titulo: 'start',
    timestamp: new Date().toISOString(),
    duracao_ms: 0,
    dados_estruturados: {
      remetente: turno.remetente_whatsapp,
      baloes_recebidos: turno.mensagens_acumuladas.length,
      texto_consolidado: textoSeguroLog
    }
  });
  checkpointer.registrarEtapa(threadId, {
    turno: 1,
    node_id: 'guardrails',
    titulo: 'Guardrails de Entrada',
    timestamp: new Date().toISOString(),
    duracao_ms: Date.now() - t0,
    dados_estruturados: { ...guardrail, texto_seguro_log: textoSeguroLog }
  });

  if (!guardrail.liberado) {
    checkpointer.atualizarVisual(threadId, { statusPorNo: { guardrails: 'error' } });
    return { ok: false, bloqueadoPorGuardrail: true };
  }

  checkpointer.atualizarVisual(threadId, { statusPorNo: { guardrails: 'done', planner: 'running' } });
  const memoriaRecente = checkpointer.obterMemoriaRecente(threadId);
  if (deps.whatsappWebConectadoPadrao !== undefined) {
    checkpointer.atualizarEstadoConta(threadId, { whatsapp_web_conectado: deps.whatsappWebConectadoPadrao });
  }
  if (deps.conexaoHarness) {
    const conectado = await deps.conexaoHarness.consultar(turno.remetente_whatsapp).catch(() => false);
    checkpointer.atualizarEstadoConta(threadId, { whatsapp_web_conectado: conectado });
  }
  if (guardrail.tenant_autorizado !== false && !turno.retomada_porta) checkpointer.registrarTurnoUsuario(threadId, turno.remetente_whatsapp);
  const estadoConta = checkpointer.obterOuCriar(threadId).estado_conta;

  const contextoUsuario = montarContextoUsuarioParaPlanner(checkpointer.obterOuCriar(threadId).contexto_usuario);
  const estadoTrabalho = checkpointer.obterEstadoTrabalho(threadId);
  // Retomada da porta reprocessa a mesma mensagem já registrada: não duplica na memória.
  if (!turno.retomada_porta) checkpointer.registrarMensagemMemoria(threadId, 'contratante', turno.texto_consolidado);
  checkpointer.consumirMensagensEmBuffer(threadId, turno.mensagens_acumuladas.map(m => m.message_id));
  // Versão no início do turno: qualquer aumento daqui em diante é atuação de turno irmão
  // (as falas do próprio turno já são descontadas por ajusteProprio). Base da regra anti-pendência-fantasma.
  const versaoInicioTurno = versaoEfetiva();
  const contextoContaBase = montarContextoContaParaTextChat(contextoUsuario);
  const contextoConta = {
    ...contextoContaBase,
    onboarding_5_passos: {
      ...contextoContaBase.onboarding_5_passos,
      whatsapp_conectado: estadoConta.whatsapp_web_conectado
    }
  };
  const capacidadesTextChat: CapacidadesRuntime = deps.capacidadesRuntime ?? CAPACIDADES_RUNTIME_HARNESS;
  const limitesDoTurno = montarLimitesDoTurno({ capacidades: capacidadesTextChat, linksOnboardingLigado: Boolean(deps.linksOnboarding) });
  const pendenciasSemSatisfacao = pendenciasSemSatisfacaoHa({ trabalho: checkpointer.obterTrabalhoAberto(threadId), memoria: memoriaRecente, agora: new Date() });
  const estadoOnboarding = deps.estadoOnboarding
    ? await deps.estadoOnboarding.consultar({ remetente: turno.remetente_whatsapp }).catch(() => null)
    : null;
  const contaContratanteExiste: boolean | 'desconhecido' = estadoOnboarding?.contaContratanteExiste ?? (deps.contaHarness
    ? (await deps.contaHarness.buscarPorTelefone(turno.remetente_whatsapp).catch(() => null)) !== null
    : 'desconhecido');
  const montarContextoComumAtual = (conexao: ResultadoConexaoHarness | null = null) => montarContextoComumHarness({
    turno,
    capacidades: capacidadesTextChat,
    estadoConta: checkpointer.obterOuCriar(threadId).estado_conta,
    contextoUsuario,
    memoriaRecente: checkpointer.obterOuCriar(threadId).memoria_recente,
    estadoTrabalho: checkpointer.obterEstadoTrabalho(threadId),
    pendenciasSemSatisfacao,
    mensagensEmBuffer: checkpointer.obterMensagensEmBuffer(threadId),
    versaoContexto: checkpointer.versaoContexto(threadId),
    pedidosSemResposta: checkpointer.obterPedidosSemResposta(threadId),
    ofertasPendentes: checkpointer.obterOfertas(threadId),
    assuntosAbertos: checkpointer.obterAssuntos(threadId),
    checklistCadastro: montarChecklistCadastro(checkpointer.obterOuCriar(threadId).contexto_usuario, contaContratanteExiste, estadoOnboarding ?? undefined),
    limitesDoTurno: limitesDoTurno,
    memoriaPessoa: memoriaParaContexto(checkpointer.obterMemoria(threadId)),
    seguimentos: (() => { const c = checkpointer.obterConfigSeguimentos(threadId); return { config: { janela: `${c.janela_inicio}-${c.janela_fim}`, fuso: c.fuso, frequencia_min_minutos: c.frequencia_min_minutos, max_por_dia: c.max_por_dia, parar_apos_sem_resposta: c.parar_apos_sem_resposta, valores_padrao_de_teste: true }, agendados: checkpointer.obterSeguimentos(threadId).filter(s => s.estado === 'agendado').map(s => ({ id: s.id, quando: s.quando, motivo: s.motivo })), devolvidos_ao_planner: checkpointer.obterSeguimentos(threadId).filter(s => s.estado === 'devolvido_ao_planner').map(s => ({ id: s.id, motivo: s.motivo, nota: s.nota, por_que_nao_chamou: s.motivo_devolucao })) }; })(),
    identidadeUsuario: montarEstadoIdentidade(checkpointer.obterIdentidade(threadId), deps.apresentacaoAtendimento),
    conexaoWhatsapp: conexao ? { status: conexao.status, detalhe: conexao.status === 'erro' ? conexao.detalhe : null } : null
  });
  const contextoComumPlanner = montarContextoComumAtual();
  const montarPromptPlanner = (baloesFaltantes: string[]) =>
    montarPromptPlannerJson({ capacidadesRuntime: capacidadesTextChat, turno, estadoConta, contextoUsuario, contextoComum: contextoComumPlanner, memoriaRecente, estadoTrabalho, baloesFaltantes, portasOnboarding: { conexao: !!deps.conexaoHarness, conta: !!deps.contaHarness, aguardando_confirmacao_conta: checkpointer.aguardandoConfirmacaoConta(threadId) } });

  let conexaoWhatsapp: ResultadoConexaoHarness | null = null;
  const tPlanner = Date.now();
  const externos = [
    ...estadoTrabalho.em_andamento.map(t => ({ ...t, pronto: false })),
    ...estadoTrabalho.concluido_aguardando_resposta.map(t => ({ ...t, pronto: true })),
    ...estadoTrabalho.finalizado.map(t => ({ ...t, pronto: true }))
  ].map(t => ({ subtarefa_id: t.subtarefa_id, permissoes: t.permissoes, titulo: t.titulo, objetivo: t.objetivo, pronto: t.pronto }));
  const ctxValidacao = { mensagensIds: turno.mensagens_acumuladas.map(m => m.message_id), toolsExecutaveis: TOOLS_EXECUTAVEIS_HARNESS, limiteRuntime: capacidadesTextChat.limite, baloes: turno.mensagens_acumuladas.map(m => m.texto), externos, contexto: contextoUsuario };
  // Validador determinístico: correção mecânica, rejeição com feedback e retry; plano seguro no limite.
  const planejado = await planejarComValidacao({
    ctx: ctxValidacao,
    gerar: async feedback => {
      const r = await modelo.gerarJson({
        modelo: modeloPrincipal,
        systemPrompt: prompts.plannerMd,
        userPrompt: montarPromptPlanner([]) + (feedback.length > 0 ? `\n${feedbackParaPrompt(feedback)}` : ''),
        schema: PlannerDecisaoSchema,
        raciocinio: 'maximo'
      });
      return PlannerDecisaoSchema.parse(r.dados);
    }
  });
  registrarTelemetria('planner', { tentativas: planejado.tentativas, plano_seguro: planejado.plano_seguro, erros_por_tentativa: planejado.errosPorTentativa, duracao_s: (Date.now() - tPlanner) / 1000 });
  let planner = planejado.plano;
  const interpretacao = planner.interpretacao;
  checkpointer.cancelarTrabalhos(threadId, interpretacao.trabalhos_cancelados_ids);
  const refsValidas = interpretacao.mensagens_confirmacao_ids.length > 0 && interpretacao.mensagens_confirmacao_ids.every(id => turno.mensagens_acumuladas.some(m => m.message_id === id));
  const conexaoConfirmada = ['confirmada_codigo', 'confirmada_qr'].includes(interpretacao.conexao);
  // Pedido explícito novo de conectar não depende de oferta. Aceite precisa apontar uma oferta ABERTA registrada
  // (entregue de fato, com ação e estado); o planner decide semanticamente se ela ainda vale no contexto.
  const ofertaAberta = interpretacao.oferta_ref_id
    ? checkpointer.obterOfertas(threadId).find(o => o.id === interpretacao.oferta_ref_id && o.estado === 'aberta' && o.acao === 'conectar_whatsapp_web')
    : undefined;
  const conexaoAutorizada = interpretacao.conexao_origem === 'pedido_explicito' || (interpretacao.conexao_origem === 'aceite_de_oferta' && Boolean(ofertaAberta));
  if (interpretacao.conexao === 'recusada') {
    for (const o of checkpointer.obterOfertas(threadId)) if (o.estado === 'aberta' && o.acao === 'conectar_whatsapp_web') checkpointer.atualizarOferta(threadId, o.id, 'recusada');
  }
  const ofertaReferenciada = interpretacao.oferta_ref_id
    ? checkpointer.obterOfertas(threadId).find(o => o.id === interpretacao.oferta_ref_id)
    : undefined;
  const conexaoAmbigua = Boolean(deps.conexaoHarness) && refsValidas && conexaoConfirmada && !conexaoAutorizada;
  if (deps.conexaoHarness && refsValidas && conexaoConfirmada && conexaoAutorizada) {
    if (ofertaAberta) checkpointer.atualizarOferta(threadId, ofertaAberta.id, 'aceita');
    conexaoWhatsapp = await deps.conexaoHarness.iniciar(turno.remetente_whatsapp, interpretacao.conexao === 'confirmada_qr' ? 'qr' : 'codigo');
    if (conexaoWhatsapp.status === 'conectado') checkpointer.atualizarEstadoConta(threadId, { whatsapp_web_conectado: true });
  }
  if (conexaoWhatsapp) {
    const orientacao = conexaoWhatsapp.status === 'conectado' ? 'Conexão confirmada pela Evolution. Informe isso de forma curta.'
      : conexaoWhatsapp.status === 'erro' ? conexaoWhatsapp.detalhe!
      : deps.canalEvolution ? 'O sistema entrega as instruções em um balão e o código/print em envio separado, nesta resposta. Responda só uma frase curta dizendo que o passo a passo e o código chegaram em mensagens separadas. Não repita instrução, não escreva código, não prometa novo envio, não peça nova confirmação e não diga que já conectou.' : 'Pareamento gerado apenas para teste, sem envio pelo WhatsApp. Informe que não foi enviado, sem prometer envio.';
    planner = { ...planner, classificacao_assunto: 'onboarding_conexao_wpp', modo_execucao: 'responder_direto',
      subtarefas: [], exige_confirmacao_humana: false, orientacao_resposta_direta: orientacao,
      entrega_text_chat: {
        fatos_autorizados: [orientacao],
        proibido_afirmar: ['conexão concluída sem confirmação real', 'novo envio sem nova decisão do fluxo'],
        perguntas: [],
        valores_para_copiar: [],
        ordem_semantica: ['informar o resultado atual da conexão'],
        acao_se_contexto_mudou: 'replanejar',
        pedidos_tratados: [],
        ofertas: []
      },
      atribuicoes: [{ id: 'atr-pareamento', mensagens_referentes: turno.mensagens_acumuladas.map(m => m.texto),
        tipo: 'pre_requisito_conta', destino: 'text_chat_imediato', subtarefa_id: null, orientacao_natural: orientacao }] };
  }

  if (conexaoAmbigua) {
    if (ofertaReferenciada?.estado === 'aceita') {
      // Execução pulada: outro turno já assumiu essa oferta. O comprovante prova a ENTREGA, não a validade
      // do código. Se a entrega já respondeu a esta mensagem (comprovante posterior a ela), silêncio —
      // confirmar de novo seria redundante. Se o pedido chegou depois da entrega, atualiza só com o fato
      // comprovado. Sem comprovante, silêncio e o pedido fica registrado para não se perder.
      const comprovante = checkpointer.obterUltimoPareamento(threadId);
      const tsUltimaMensagem = Date.parse(turno.mensagens_acumuladas.at(-1)?.timestamp ?? '');
      const tsComprovante = comprovante ? Date.parse(comprovante.em) : Number.NaN;
      const entregaPosteriorAMensagem = Number.isFinite(tsComprovante) && Number.isFinite(tsUltimaMensagem) && tsComprovante >= tsUltimaMensagem;
      if (comprovante && !entregaPosteriorAMensagem) {
        const orient = 'As instruções e o código de pareamento já foram entregues nesta conversa (envio confirmado). Diga em uma frase curta que o passo a passo e o código já foram enviados aqui; não afirme que o código ainda é válido (não há verificação de validade), não reenvie, não prometa novo envio, não ofereça de novo e não diga que já conectou.';
        planner = { ...planner, modo_execucao: 'responder_direto', subtarefas: [], exige_confirmacao_humana: false, orientacao_resposta_direta: orient,
          entrega_text_chat: { fatos_autorizados: ['O passo a passo e o código de pareamento já foram enviados nesta conversa.'], proibido_afirmar: ['código ainda válido', 'novo código gerado', 'reenvio', 'conexão concluída sem confirmação real'], perguntas: [],
            valores_para_copiar: [], ordem_semantica: ['informar que as instruções já foram enviadas'], acao_se_contexto_mudou: 'descartar_fala', pedidos_tratados: [], ofertas: [] } };
      } else {
        if (!comprovante) checkpointer.registrarPedidoSemResposta(threadId, turno.mensagens_acumuladas.at(-1)?.message_id ?? `${threadId}:pareamento`, turno.texto_consolidado);
        checkpointer.registrarEtapa(threadId, {
          turno: 1, node_id: 'planner', titulo: comprovante ? 'Execução pulada: entrega já respondeu a esta mensagem, silêncio' : 'Execução pulada sem comprovante de entrega: silêncio',
          timestamp: new Date().toISOString(), duracao_ms: 0,
          dados_estruturados: { oferta_ref_id: interpretacao.oferta_ref_id, estado_oferta: ofertaReferenciada.estado, comprovante_em: comprovante?.em ?? null }
        });
        return { ok: true, interrompidoPorContexto: false, planner, aprovadoNaRubrica: true };
      }
    } else {
      // Confirmação sem pedido explícito e sem oferta identificável: não inicia a conexão e não reapresenta
      // oferta por obrigação. Responde ao que a pessoa disse; esclarecer sobre conexão só se o assunto for esse.
      const orient = 'Não ficou claro se o contratante quer conectar o WhatsApp Web agora. Responda ao que ele disse, sem iniciar nada e sem reapresentar oferta por obrigação; só pergunte sobre conectar se o assunto atual dele for conexão.';
      planner = { ...planner, modo_execucao: 'responder_direto', subtarefas: [], exige_confirmacao_humana: false, orientacao_resposta_direta: orient,
        entrega_text_chat: { fatos_autorizados: [], proibido_afirmar: ['conexão iniciada', 'código enviado'], perguntas: [],
          valores_para_copiar: [], ordem_semantica: ['responder ao que o contratante disse sem iniciar conexão'], acao_se_contexto_mudou: 'replanejar', pedidos_tratados: [], ofertas: [] } };
    }
  }

  // Silêncio decidido pelo planner (julgamento do modelo). O código só garante a estrutura: silêncio
  // não vale com trabalho a despachar, conexão/conta em andamento ou confirmação humana pendente.
  // Lido e reação sim; "digitando" e fala não. Nenhum pedido é baixado nem criado.
  if (planner.responder === false && planner.subtarefas.length === 0 && !conexaoWhatsapp && !conexaoAmbigua
    && !planner.exige_confirmacao_humana && !checkpointer.aguardandoConfirmacaoConta(threadId)) {
    const refsSilencio = turno.mensagens_acumuladas.map(m => ({ id: m.message_id, remoteJid: m.remote_jid }));
    const ultimaSilencio = turno.mensagens_acumuladas.at(-1);
    const emojiSilencio = ultimaSilencio ? ({ nenhuma: null, olhos: '👀', coracao: '❤️' } as const)[interpretacao.reacao] : null;
    if (deps.canalEvolution && refsSilencio.length > 0) {
      await Promise.allSettled([
        deps.canalEvolution.marcarComoLido?.({ telefone: turno.remetente_whatsapp, mensagens: unirMensagens(refsSilencio, checkpointer.retirarRecebidasNaoLidas(threadId)) }),
        emojiSilencio && refsSilencio.at(-1) ? deps.canalEvolution.reagir?.({ telefone: turno.remetente_whatsapp, mensagem: refsSilencio.at(-1)!, emoji: emojiSilencio }) : undefined
      ]);
    }
    checkpointer.atualizarVisual(threadId, { planner, statusPorNo: { planner: 'done', harness: 'skipped', subagent: 'skipped', validador: 'skipped', text_chat: 'skipped', silencio: 'done', end: 'done' } });
    checkpointer.registrarEtapa(threadId, {
      turno: 1, node_id: 'silencio', titulo: 'Silêncio decidido pelo planner (sem fala)',
      timestamp: new Date().toISOString(), duracao_ms: Date.now() - tPlanner,
      dados_estruturados: { responder: false, motivo_silencio: planner.motivo_silencio, reacao: interpretacao.reacao }
    });
    return { ok: true, interrompidoPorContexto: false, planner, aprovadoNaRubrica: true };
  }

  // Silêncio total até aqui. O plano pronto é a transição para o text_chat: lido, reação e digitando.
  const refsTurno = turno.mensagens_acumuladas.map(m => ({ id: m.message_id, remoteJid: m.remote_jid }));
  const ultimaDoTurno = turno.mensagens_acumuladas.at(-1);
  const emojiReacao = ultimaDoTurno ? ({ nenhuma: null, olhos: '👀', coracao: '❤️' } as const)[interpretacao.reacao] : null;
  await sinalizarInicioResposta({
    canal: deps.canalEvolution,
    telefone: turno.remetente_whatsapp,
    // lido em TUDO que já chegou, não só neste turno
    mensagens: unirMensagens(refsTurno, checkpointer.retirarRecebidasNaoLidas(threadId)),
    reacao: emojiReacao && refsTurno.at(-1) ? { mensagem: refsTurno.at(-1)!, emoji: emojiReacao } : null
  });

  checkpointer.aplicarOperacoesAssuntos(threadId, planner.operacoes_assuntos ?? []);
  checkpointer.aplicarIdentidade(threadId, planner.identidade_usuario);
  checkpointer.aplicarOperacoesMemoria(threadId, planner.operacoes_memoria ?? []);
  checkpointer.aplicarPedidoApagar(threadId, planner.pedido_apagar_dados ?? 'nenhum', new Date());
  checkpointer.aplicarProativoDoPlanner(threadId, turno.remetente_whatsapp, planner.operacoes_seguimentos ?? [], planner.ajuste_seguimentos);
  const linkOnboarding = await executarEnvioLinkOnboarding({
    porta: deps.linksOnboarding, tipo: interpretacao.envio_link, nomeAgenda: interpretacao.nome_agenda,
    medicoNome: interpretacao.medico_alvo, contaContratanteExiste,
    contexto: {
      destinatario: turno.remetente_whatsapp,
      enviarTexto: async texto => deps.canalEvolution
        ? (await deps.canalEvolution.enviarTexto({ telefone: turno.remetente_whatsapp, texto, idempotencyKey: `${threadId}:link:${Date.now()}` })).ok
        : false
    }
  });
  const resultadoConta = await resolverContaContratante({ deps, threadId, turno, classificacao: planner.classificacao_assunto, interpretacao });

  if (!capacidadesTextChat.fontes_dominio.real_disponivel && planner.classificacao_assunto === 'fiscal_operacional' && planner.subtarefas.length === 0) {
    planner = {
      ...planner,
      orientacao_text_chat: ORIENTACAO_FISCAL_SEM_FONTE_REAL,
      orientacao_resposta_direta: ORIENTACAO_FISCAL_SEM_FONTE_REAL,
      entrega_text_chat: {
        fatos_autorizados: [ORIENTACAO_FISCAL_SEM_FONTE_REAL],
        proibido_afirmar: ['consulta de paciente disponível', 'consulta de notas por período disponível', 'dado fiscal visto em fonte real'],
        perguntas: [],
        valores_para_copiar: [],
        ordem_semantica: ['explicar a limitação real antes de redirecionar'],
        acao_se_contexto_mudou: 'replanejar',
        pedidos_tratados: [],
        ofertas: []
      },
      atribuicoes: (planner.atribuicoes ?? []).map(a => a.destino === 'text_chat_imediato' ? { ...a, orientacao_natural: ORIENTACAO_FISCAL_SEM_FONTE_REAL } : a)
    };
  }

  const respostaDireta = planner.modo_execucao === 'responder_direto' || planner.subtarefas.length === 0;
  const atribuicoesImediatas = (planner.atribuicoes ?? []).filter(a => a.destino === 'text_chat_imediato');
  const totalRubrics = planner.subtarefas.reduce((acc, s) => acc + s.rubrica.length, 0);
  checkpointer.atualizarVisual(threadId, {
    planner,
    totalRubrics,
    statusPorNo: respostaDireta
      ? { planner: 'done', harness: 'skipped', subagent: 'skipped', validador: 'skipped', text_chat: 'running' }
      : { planner: 'done', harness: 'running' }
  });
  checkpointer.registrarEtapa(threadId, {
    turno: 1,
    node_id: 'planner',
    titulo: 'Planner — Atribuições, Metas e Rubric',
    timestamp: new Date().toISOString(),
    duracao_ms: Date.now() - tPlanner,
    dados_estruturados: planner as unknown as Record<string, unknown>
  });

  // Ids únicos na conversa: várias rodadas (e turnos em paralelo) coexistem.
  const prefixoTurno = `t${checkpointer.proximoTurno(threadId)}`;
  const renomear = new Map<string, string>(planner.subtarefas.map(sub => [sub.id, `${prefixoTurno}-${sub.id}`]));
  planner = {
    ...planner,
    subtarefas: planner.subtarefas.map(sub => ({
      ...sub,
      id: renomear.get(sub.id)!,
      depende_de: (sub.depende_de ?? []).map(d => renomear.get(d) ?? d)
    })),
    atribuicoes: (planner.atribuicoes ?? []).map(a => ({
      ...a,
      subtarefa_id: a.subtarefa_id ? (renomear.get(a.subtarefa_id) ?? a.subtarefa_id) : a.subtarefa_id
    }))
  };
  const resolvedores = new Map<string, (r: unknown) => void>();
  checkpointer.registrarTrabalho(
    threadId,
    planner.subtarefas.map(sub => ({
      subtarefa_id: sub.id,
      titulo: sub.titulo,
      objetivo: sub.objetivo,
      permissoes: sub.permissoes,
      status: 'em_execucao' as const,
      resumo_resultado: null,
      iniciado_em: new Date().toISOString()
    }))
  );
  for (const sub of planner.subtarefas) {
    checkpointer.registrarPromessaTrabalho(
      threadId,
      sub.id,
      new Promise<unknown>(res => resolvedores.set(sub.id, res))
    );
  }

  const baseIdempotency = `${threadId}:${turno.mensagens_acumuladas.at(-1)?.message_id ?? Date.now()}`;
  // Contrato da fala de continuidade em curso (abertura ou resultado): capturado no
  // `gerar` e consumido pela porta de saída no `enviar`. A fila é serial.
  let contratoContinuidadeAtual: { orientacao: string | null; contrato: EntregaTextChat } | null = null;
  const continuidade = new ContinuidadeTextChat<ResultadoSubtarefa>({
    fila: checkpointer.filaFalas, thread: threadId,
    versaoContexto: () => versaoEfetiva(),
    id: r => r.subtarefaId,
    gerar: async (resultados, abertura) => {
      const validos = resultados.filter(r => !checkpointer.trabalhoCancelado(threadId, r.subtarefaId));
      const parteTextChat = abertura ? {
        falar: true,
        orientacao_text_chat: planner.orientacao_text_chat || planner.orientacao_resposta_direta || 'Converse com o contratante com base nas atribuições imediatas. Não invente conclusão.',
        fatos_autorizados: [],
        entrega_text_chat: planner.entrega_text_chat,
        resultados_utilizados_ids: [], motivo_silencio: null
      } : {
        // Sem nova chamada ao planner: o text_chat recebe o resultado bruto que o validador aprovou.
        // O que fica de fora é decidido pela porta de saída (semântica), não por regra de código.
        falar: true,
        orientacao_text_chat: 'Conte ao contratante o resultado validado abaixo, usando somente esses fatos. Leia a memória: não repita o que já foi dito. Resultado reprovado é lacuna, não fato concluído.',
        fatos_autorizados: validos.filter(x => x.aprovado).map(x => x.resumo),
        entrega_text_chat: EntregaTextChatSchema.parse({}),
        resultados_utilizados_ids: validos.map(x => x.subtarefaId), motivo_silencio: null as string | null
      };
      const resultadosParaTextChat = validos.map(x => x.aprovado
        ? { subtarefa_id: x.subtarefaId, aprovado: true, resumo: x.resumo,
            achados: [...x.estadoLoop.achadosAprovados.values()], evidencias: [...x.estadoLoop.evidenciasAprovadas.values()] }
        : { subtarefa_id: x.subtarefaId, aprovado: false, lacunas: x.ultimoValidador?.lacunas ?? [] });
      if (!parteTextChat.falar) return { silencio: true };
      contratoContinuidadeAtual = { orientacao: parteTextChat.orientacao_text_chat ?? null, contrato: parteTextChat.entrega_text_chat };
      const r = await modelo.gerarJson({ modelo: modeloTextChat, raciocinio: 'ativo', systemPrompt: prompts.text_chatMd,
        userPrompt: JSON.stringify({
          fase: abertura ? 'imediato_paralelo' : 'continuidade_resultado',
          parte_text_chat: parteTextChat,
          resultados_validados: abertura ? [] : resultadosParaTextChat,
          // Mesmo material que o planner vê, para o text_chat decidir o que dizer, o que não dizer e quando calar (fora segredos e dados além do já permitido).
          plano_do_turno: {
            interpretacao: planner.interpretacao,
            subtarefas: planner.subtarefas.map(t => ({ id: t.id, titulo: (t as { titulo?: string }).titulo ?? null, objetivo: t.objetivo, permissoes: t.permissoes })),
            orientacao_do_planner: planner.orientacao_text_chat || planner.orientacao_resposta_direta || null,
            leitura_do_momento: normalizarLeituraMomento(planner.leitura_do_momento),
            entrega_do_planner: planner.entrega_text_chat
          },
          estado_das_tasks: checkpointer.obterEstadoTrabalho(threadId),
          pedidos_sem_resposta: checkpointer.obterPedidosSemResposta(threadId),
          ofertas_em_aberto: checkpointer.obterOfertas(threadId).filter(o => o.estado === 'aberta'),
          catalogo_ferramentas: CATALOGO_TOOLS_HARNESS.map(t => ({ nome: t.nome, descricao: t.descricao, permissao: t.permissaoExigida })),
          ferramentas_executaveis: TOOLS_EXECUTAVEIS_HARNESS,
          atribuicoes_imediatas: abertura ? atribuicoesImediatas : [],
          contexto_comum: montarContextoComumAtual(conexaoWhatsapp),
          memoria_recente: checkpointer.obterOuCriar(threadId).memoria_recente,
          contexto_conta: contextoConta,
          estado_conta: checkpointer.obterOuCriar(threadId).estado_conta,
          capacidades_runtime: capacidadesTextChat,
          aguardando_confirmacao_hitl: planner.exige_confirmacao_humana,
          idempotency_key: `${baseIdempotency}:${abertura ? 'abertura' : validos.map(x => x.subtarefaId).join('+') || 'cancelamento'}`
        }), schema: abertura ? RespostaFinalSchema : RespostaContinuidadeSchema });
      if (abertura) return RespostaFinalSchema.parse(r.dados);
      const cont = RespostaContinuidadeSchema.parse(r.dados);
      // Decisão do modelo (sem regra de código): nada novo a dizer. Só vale na continuidade.
      if (cont.nada_novo_a_dizer) return { silencio: true, motivo_silencio: cont.motivo_silencio, origem: 'text_chat' };
      return RespostaFinalSchema.parse(cont);
    },
    enviar: async (raw, resultados, abertura) => {
      if (raw && typeof raw === 'object' && 'silencio' in raw) {
        checkpointer.marcarTrabalho(threadId, resultados.map(r => r.subtarefaId), 'finalizada');
        checkpointer.atualizarVisual(threadId, { statusPorNo: { silencio: 'done' } });
        checkpointer.registrarEtapa(threadId, { turno: 1, node_id: 'silencio', titulo: 'text_chat: nada novo a dizer (continuidade)',
          timestamp: new Date().toISOString(), duracao_ms: 0,
          dados_estruturados: { motivo_silencio: (raw as { motivo_silencio?: string | null }).motivo_silencio ?? null, evento_ids: resultados.map(r => r.subtarefaId) } });
        return;
      }
      const fala = RespostaFinalSchema.parse(raw);
      const ids = resultados.map(x => x.subtarefaId);
      const key = `${baseIdempotency}:${abertura ? 'abertura' : ids.join('+')}`;
      // Porta de saída também na continuidade (descarte apenas, sem reparo: o reparo
      // fica no caminho final, que é onde a resposta principal sai). Versão conferida
      // na entrada e depois da porta: turno irmão que fala nesse meio-tempo torna a fala obsoleta.
      const versaoNoEnvio = versaoEfetiva();
      if (fala.baloes_whatsapp.length > 0) {
        checkpointer.atualizarVisual(threadId, { statusPorNo: { porta_saida: 'running' } });
        const verificacao = await verificarFalaDeSaida({
          modelo, modeloTextChat: modeloPortaSaida,
          mensagemUsuario: turno.texto_consolidado,
          orientacao: contratoContinuidadeAtual?.orientacao ?? planner.orientacao_text_chat ?? planner.orientacao_resposta_direta ?? null,
          contrato: contratoContinuidadeAtual?.contrato ?? planner.entrega_text_chat,
          resultadosComprovados: resultados.filter(r => r.aprovado).map(r => JSON.stringify({
            resumo: r.resumo, achados: [...r.estadoLoop.achadosAprovados.values()], evidencias: [...r.estadoLoop.evidenciasAprovadas.values()] })),
          capacidades: capacidadesTextChat,
          memoria: checkpointer.obterOuCriar(threadId).memoria_recente,
          baloes: fala.baloes_whatsapp.map(b => b.texto)
        });
        fala.baloes_whatsapp = verificacao.erro ? [] : verificacao.baloesAprovados.map(i => fala.baloes_whatsapp[i]);
        checkpointer.atualizarVisual(threadId, { statusPorNo: { porta_saida: 'done' } });
        checkpointer.registrarEtapa(threadId, { turno: 1, node_id: 'porta_saida',
          titulo: abertura ? 'Porta de saída: abertura' : 'Porta de saída: continuação',
          timestamp: new Date().toISOString(), duracao_ms: 0,
          dados_estruturados: { descartados: verificacao.descartados, baloes_enviados: fala.baloes_whatsapp.length, erro: verificacao.erro ?? null } });
      }
      if (fala.baloes_whatsapp.length > 0 && versaoEfetiva() !== versaoNoEnvio) {
        fala.baloes_whatsapp = [];
        checkpointer.registrarEtapa(threadId, { turno: 1, node_id: 'porta_saida',
          titulo: 'Porta de saída: fala de continuidade descartada por contexto mudar durante a verificação',
          timestamp: new Date().toISOString(), duracao_ms: 0, dados_estruturados: { versao_antes: versaoNoEnvio, versao_depois: versaoEfetiva() } });
      }
      if (fala.baloes_whatsapp.length === 0) {
        // Nada saiu (porta descartou tudo ou contexto mudou). Resultado validado nunca some em silêncio:
        // com a versão do contexto igual, o pedido fica pendente no checkpoint (sem retomada automática).
        if ((abertura || ids.length) && versaoEfetiva() === versaoNoEnvio && fala.baloes_whatsapp.length === 0) {
          checkpointer.registrarPedidoSemResposta(threadId, `${baseIdempotency}:${ids.join('+')}`, turno.texto_consolidado);
          checkpointer.atualizarVisual(threadId, { statusPorNo: { pendente: 'done' } });
        }
        if (ids.length) checkpointer.marcarTrabalho(threadId, ids, 'finalizada');
        return;
      }
      const comprovantes = deps.canalEvolution
        ? await enviarBaloesWhatsapp({ canal: deps.canalEvolution, telefone: turno.remetente_whatsapp, baloes: fala.baloes_whatsapp, idempotencyBase: key })
        : [];
      for (const balao of fala.baloes_whatsapp) registrarFalaPropria(balao.texto);
      if (ids.length) checkpointer.marcarTrabalho(threadId, ids, 'finalizada');
      checkpointer.registrarEtapa(threadId, { turno: 1, node_id: 'text_chat',
        titulo: abertura ? 'text_chat: abertura' : 'text_chat: continuação', timestamp: new Date().toISOString(), duracao_ms: 0,
        dados_estruturados: { ...fala, evento_ids: ids, envio_confirmado: !!deps.canalEvolution, comprovantes_envio: comprovantes } });
    }
  });
  if (!respostaDireta) continuidade.iniciar();

  /**
   * Executa UMA subtarefa com estado, tools e aprovação próprios. Recebe os
   * resultados validados das dependências para alimentar o Subagente.
   */
  const executarSubtarefa = async (
    subtarefa: SubtarefaPlanejada,
    resultadosDependencias: ResultadoSubtarefa[]
  ): Promise<ResultadoSubtarefa> => {
    const estadoLoop = criarEstadoIncrementalLoop();
    if (checkpointer.trabalhoCancelado(threadId, subtarefa.id)) return { subtarefaId: subtarefa.id, aprovado: false, estadoLoop, ultimoValidador: null, resumo: 'Cancelado antes da execução.' };
    const tHarness = Date.now();
    const montagem = montarHarnessParaSubtarefa(subtarefa, {
      modeloExecutor: modeloPrincipal,
      modeloValidador
    });
    checkpointer.atualizarVisual(threadId, {
      harness: montagem.snapshot,
      statusPorNo: { harness: 'done', subagent: 'running' }
    });
    checkpointer.registrarEtapa(threadId, {
      turno: 1,
      node_id: 'harness',
      titulo: `Montar Harness — ${subtarefa.titulo}`,
      timestamp: new Date().toISOString(),
      duracao_ms: Date.now() - tHarness,
      dados_estruturados: montagem.snapshot as unknown as Record<string, unknown>
    });

    const alvoContato = subtarefa.contato_alvo ?? '';
    const contextoColetado = await coletarContextoPermitidoSubagente({
      alvoContato,
      toolsInjetadas: montagem.snapshot.tools_injetadas,
      fontes,
      cacheWpp
    });

    let followUpAnterior: string | null = null;
    let aprovado = false;
    let ultimoValidador: ValidadorResultado | null = null;
    let resumo = '';

    for (let tentativa = 1; tentativa <= subtarefa.max_tentativas; tentativa++) {
      checkpointer.atualizarVisual(threadId, {
        tentativasSubagent: tentativa,
        statusPorNo: { subagent: tentativa > 1 ? 'retry' : 'running' }
      });

      const ctxOrdenado = ordenarContextoEstavelParaVolatil({
        systemEstatico: formatarBriefingWorkflowSpec(montagem.snapshot.workflow_spec),
        skillDinamicaMd: prompts.skillTriagemWppMd,
        tools: montagem.toolsInjetadas,
        turnoAtual: JSON.stringify({
          tentativa,
          workflow_spec: montagem.snapshot.workflow_spec,
          resultados_dependencias: resultadosDependencias.map(r => ({
            subtarefa_id: r.subtarefaId,
            aprovado: r.aprovado,
            resumo: r.resumo,
            achados: [...r.estadoLoop.achadosAprovados.values()],
            evidencias: [...r.estadoLoop.evidenciasAprovadas.values()]
          })),
          ja_aprovados: [...estadoLoop.achadosAprovados.values()],
          evidencias_ja_validadas: [...estadoLoop.evidenciasAprovadas.values()],
          rubrics_ja_fechadas: [...estadoLoop.rubricsAprovadasIds],
          follow_up: followUpAnterior,
          dados_coletados_pelas_tools: contextoColetado
        })
      });

      const tSub = Date.now();
      const respSub = await modelo.gerarJson({
        modelo: modeloPrincipal,
        systemPrompt: `${ctxOrdenado.systemEstatico}\n\n${ctxOrdenado.skillDinamicaMd}\n\nTools permitidas: ${ctxOrdenado.especificacaoToolsJson}`,
        userPrompt: ctxOrdenado.turnoDinamico,
        schema: SubagentResultadoSchema
      });
      const resSubagent: SubagentResultado = SubagentResultadoSchema.parse(respSub.dados);
      resumo = resSubagent.resumo_execucao;
      checkpointer.registrarEtapa(threadId, {
        turno: tentativa,
        node_id: 'subagent',
        titulo: `Subagente Executor — ${subtarefa.id} (Tentativa ${tentativa})`,
        timestamp: new Date().toISOString(),
        duracao_ms: Date.now() - tSub,
        dados_estruturados: resSubagent as unknown as Record<string, unknown>
      });

      checkpointer.atualizarVisual(threadId, { statusPorNo: { subagent: 'done', validador: 'running' } });
      const auditoriaFonte = await auditarEvidenciasNaFonte({
        evidencias: resSubagent.evidencias,
        alvoContato,
        fontes,
        cacheWpp
      });

      const tVal = Date.now();
      const respVal = await modelo.gerarJson({
        modelo: modeloValidador,
        systemPrompt: prompts.validadorMd,
        userPrompt: JSON.stringify({
          rubrica: subtarefa.rubrica,
          entrega_subagente: resSubagent,
          auditoria_fonte_real: auditoriaFonte
        }),
        schema: ValidadorResultadoSchema
      });
      ultimoValidador = validarAncorasNaFonte({
        resultado: ValidadorResultadoSchema.parse(respVal.dados), rubrica: subtarefa.rubrica,
        evidencias: resSubagent.evidencias, cacheWpp
      });

      const consolidado = consolidarCommitParcial({
        estado: estadoLoop,
        resultadoSubagent: resSubagent,
        resultadoValidador: ultimoValidador
      });

      aprovado = todasRubricsObrigatoriasPassaram(subtarefa.rubrica, ultimoValidador.avaliacao_rubrica);
      checkpointer.atualizarVisual(threadId, {
        rubricsFechadas: consolidado.rubricsAprovadasIds.length,
        statusPorNo: { validador: aprovado ? 'done' : 'retry' }
      });
      checkpointer.registrarEtapa(threadId, {
        turno: tentativa,
        node_id: 'validador',
        titulo: `Validador — ${subtarefa.id} (${aprovado ? 'Aprovado' : 'Follow-up'})`,
        timestamp: new Date().toISOString(),
        duracao_ms: Date.now() - tVal,
        dados_estruturados: {
          ...ultimoValidador,
          aprovado_deterministico: aprovado,
          itens_commit_parcial: consolidado.itensAprovadosTotal.length
        }
      });

      if (aprovado) break;
      followUpAnterior = ultimoValidador.instrucao_follow_up;
    }

    return { subtarefaId: subtarefa.id, aprovado, estadoLoop, ultimoValidador, resumo };
  };

  /**
   * Escalonador por dependências (Kahn em ondas): subtarefas cujas
   * dependências já concluíram rodam EM PARALELO; as demais aguardam.
   * Dependência desconhecida é ignorada; em ciclo, o restante roda na ordem
   * declarada pelo Planner (sequencial defensivo).
   */
  const resultadosPorSubtarefa = new Map<string, ResultadoSubtarefa>();
  const concluir = (resultado: ResultadoSubtarefa): void => {
    resultadosPorSubtarefa.set(resultado.subtarefaId, resultado);
    checkpointer.marcarTrabalho(threadId, [resultado.subtarefaId], 'concluida', {
      [resultado.subtarefaId]: `${resultado.aprovado ? 'Aprovado' : 'Reprovado'}: ${resultado.resumo}`.slice(0, 500)
    });
    resolvedores.get(resultado.subtarefaId)?.(resultado);
    continuidade.resultado(resultado);
  };
  if (!respostaDireta) {
    try {
      const idsConhecidos = new Set(planner.subtarefas.map(s => s.id));
      // Dependências de trabalho de OUTROS turnos da mesma conversa (em paralelo):
      // espera a promessa e entrega o resultado como insumo.
      const externasPorSub = new Map<string, string[]>(
        planner.subtarefas.map(s => [
          s.id,
          (s.depende_de ?? []).filter(d => !idsConhecidos.has(d) && Boolean(checkpointer.obterPromessaTrabalho(threadId, d)))
        ])
      );
      const executarComExternas = async (s: SubtarefaPlanejada, internas: ResultadoSubtarefa[]) => {
        const externas = (
          await Promise.all(
            (externasPorSub.get(s.id) ?? []).map(d => checkpointer.obterPromessaTrabalho(threadId, d))
          )
        ).filter((r): r is ResultadoSubtarefa => Boolean(r));
        return executarSubtarefa(s, [...externas, ...internas]);
      };
      const pendentes = new Map<string, SubtarefaPlanejada>(
        planner.subtarefas.map(s => [
          s.id,
          { ...s, depende_de: (s.depende_de ?? []).filter(d => idsConhecidos.has(d) && d !== s.id) }
        ])
      );

      while (pendentes.size > 0) {
        const prontas = [...pendentes.values()].filter(s =>
          (s.depende_de ?? []).every(d => resultadosPorSubtarefa.has(d))
        );
        if (prontas.length === 0) {
          // Ciclo de dependências: roda o restante na ordem declarada.
          for (const restante of pendentes.values()) {
            const depsResolvidas = (restante.depende_de ?? [])
              .map(d => resultadosPorSubtarefa.get(d))
              .filter((r): r is ResultadoSubtarefa => Boolean(r));
            concluir(await executarComExternas(restante, depsResolvidas));
            pendentes.delete(restante.id);
          }
          break;
        }
        await Promise.all(
          prontas.map(async s => {
            const depsResolvidas = (s.depende_de ?? [])
              .map(d => resultadosPorSubtarefa.get(d))
              .filter((r): r is ResultadoSubtarefa => Boolean(r));
            const resultado = await executarComExternas(s, depsResolvidas);
            concluir(resultado);
            pendentes.delete(resultado.subtarefaId);
          })
        );

      }
    } finally {
      // Nunca deixa outro turno esperando para sempre por trabalho que falhou.
      for (const res of resolvedores.values()) res(undefined);
    }
  }

  const todosResultados = [...resultadosPorSubtarefa.values()];
  const aprovadoGeral = respostaDireta
    ? true
    : todosResultados.length > 0 && todosResultados.every(r => r.aprovado);
  const achadosValidadosGeral: AchadoNotaFiscal[] = todosResultados.flatMap(r => [
    ...r.estadoLoop.achadosAprovados.values()
  ]);
  const evidenciasValidadasGeral: EvidenciaAncora[] = todosResultados.flatMap(r => [
    ...r.estadoLoop.evidenciasAprovadas.values()
  ]);
  const lacunasGerais = todosResultados
    .filter(r => !r.aprovado)
    .flatMap(r => r.ultimoValidador?.lacunas ?? []);

  const exigeHitl = !respostaDireta && planner.exige_confirmacao_humana;
  if (exigeHitl) {
    checkpointer.registrarInterrupt(threadId, {
      interrupt_id: `hitl-${Date.now()}`,
      thread_id: threadId,
      motivo: 'Planner solicitou confirmação humana antes de executar ação de escrita.',
      acao_proposta: { achados: achadosValidadosGeral },
      status: 'pendente',
      criado_em: new Date().toISOString()
    });
    checkpointer.atualizarVisual(threadId, { statusPorNo: { validador: 'done', text_chat: 'interrupted' } });
  } else {
    checkpointer.atualizarVisual(threadId, {
      statusPorNo: respostaDireta ? { text_chat: 'running' } : { validador: 'done', text_chat: 'running' }
    });
  }

  if (!respostaDireta) {
    const raw = await continuidade.concluir();
    const ultimaFala = raw && typeof raw === 'object' && 'silencio' in raw ? undefined : RespostaFinalSchema.parse(raw);
    checkpointer.atualizarVisual(threadId, { statusPorNo: { text_chat: exigeHitl ? 'interrupted' : 'done', end: exigeHitl ? 'interrupted' : 'done' } });
    return { ok: true, aguardandoHitl: exigeHitl, planner, aprovadoNaRubrica: aprovadoGeral, resposta: ultimaFala };
  }

  const tSint = Date.now();
  const idempotencyKey = `${baseIdempotency}:final`;
  let versaoAntesTextChat = 0;
  let respSint: { dados: unknown };
  let respostaFinal: ReturnType<typeof RespostaFinalSchema.parse>;
  let payloadTextChat: Record<string, unknown> = {};
  let pareamentoEntreguePeloSistema = false;
  let retomadaPorta = false;
  let coberturaIncompleta = false;
  for (let tentativa = 0; ; tentativa += 1) {
  versaoAntesTextChat = versaoEfetiva();
  const contratanteAntes = checkpointer.versaoContratante(threadId);
  // Pareamento já entregue pelo sistema (instruções + código/QR em balões próprios): não há o que o text_chat acrescentar.
  pareamentoEntreguePeloSistema = Boolean(deps.canalEvolution && conexaoWhatsapp
    && ((conexaoWhatsapp.status === 'codigo' && conexaoWhatsapp.codigo) || (conexaoWhatsapp.status === 'qr' && conexaoWhatsapp.printBase64)));
  payloadTextChat = {
      fase: respostaDireta ? 'responder_direto' : 'resultado_final',
      pedido_original: turno.texto_consolidado,
      leitura_do_momento: normalizarLeituraMomento(planner.leitura_do_momento),
      limites_do_turno: limitesDoTurno,
      pendencias_sem_satisfacao: pendenciasSemSatisfacao,
      interpretacao_turno: interpretacao,
      conta_contratante: resultadoConta,
      link_onboarding: linkOnboarding,
      conexao_whatsapp: conexaoWhatsapp ? { ...conexaoWhatsapp, codigo: undefined, printBase64: undefined } : null,
      skill_onboarding: skillOnboardingSeNecessaria({ classificacao: planner.classificacao_assunto, conta: contextoConta, skillMd: prompts.skillOnboardingMd }),
      contexto_comum: montarContextoComumAtual(conexaoWhatsapp),
      entrega_text_chat: planner.entrega_text_chat,
      memoria_recente: checkpointer.obterOuCriar(threadId).memoria_recente,
      contexto_conta: contextoConta,
      estado_conta: checkpointer.obterOuCriar(threadId).estado_conta,
      capacidades_runtime: capacidadesTextChat,
      classificacao_assunto: planner.classificacao_assunto,
      modo_execucao: planner.modo_execucao,
      atribuicoes_imediatas: atribuicoesImediatas,
      orientacao_resposta_direta: planner.orientacao_resposta_direta ?? null,
      aprovado_na_rubrica: aprovadoGeral,
      achados_validados: achadosValidadosGeral,
      evidencias_validadas: evidenciasValidadasGeral,
      lacunas_restantes: aprovadoGeral ? [] : lacunasGerais,
      aguardando_confirmacao_hitl: exigeHitl,
      idempotency_key: idempotencyKey
  };
  respSint = pareamentoEntreguePeloSistema
    ? { dados: { baloes_whatsapp: [], aguardando_confirmacao_hitl: false, idempotency_key: idempotencyKey } as unknown }
    : await modelo.gerarJson({
    modelo: modeloTextChat, raciocinio: 'ativo',
    systemPrompt: prompts.text_chatMd,
    userPrompt: JSON.stringify(payloadTextChat),
    schema: RespostaFinalSchema
  });
  respostaFinal = pareamentoEntreguePeloSistema
    ? { baloes_whatsapp: [], aguardando_confirmacao_hitl: false, idempotency_key: idempotencyKey, mensagem_whatsapp: '', ofertas_feitas: [] } as unknown as ReturnType<typeof RespostaFinalSchema.parse>
    : RespostaFinalSchema.parse(respSint.dados);

  if (versaoEfetiva() === versaoAntesTextChat) break;
  // Só houve fala/entrega de outro turno (sem mensagem nova do contratante): refaz uma vez com o contexto atual.
  if (checkpointer.versaoContratante(threadId) === contratanteAntes && tentativa < 1) continue;
  {
    const acao = planner.entrega_text_chat.acao_se_contexto_mudou;
    // Nas duas ações a fala é descartada: `descartar_fala` porque só a forma ficou
    // obsoleta; `replanejar` porque a decisão pertence ao próximo planejamento.
    checkpointer.registrarPedidoSemResposta(threadId, turno.mensagens_acumuladas.at(-1)?.message_id ?? `${threadId}:${versaoAntesTextChat}`, turno.texto_consolidado);
    checkpointer.atualizarVisual(threadId, { statusPorNo: { text_chat: 'interrupted', end: 'interrupted' } });
    checkpointer.registrarEtapa(threadId, {
      turno: 1,
      node_id: 'text_chat',
      titulo: 'Resposta descartada: contexto mudou durante a geração',
      timestamp: new Date().toISOString(),
      duracao_ms: Date.now() - tSint,
      dados_estruturados: { acao_se_contexto_mudou: acao, versao_antes: versaoAntesTextChat, versao_depois: checkpointer.versaoContexto(threadId), resposta_descartada: respostaFinal }
    });
    return { ok: true, interrompidoPorContexto: true, planner, aprovadoNaRubrica: aprovadoGeral };
  }
  }

  // PORTA DE SAÍDA: julgamento semântico do que o text_chat REALMENTE escreveu,
  // aplicado estruturalmente por índice, antes de qualquer envio. O verificador vê
  // tudo o que a fala tinha de respeitar (contrato, orientação, resultados comprovados,
  // capacidades, memória) — um julgador sem esse material piora a saída a cada rodada
  // de reparo, então a reparação é UMA só, com contexto completo + motivos. Sem balões
  // aprovados ou com erro do verificador, nada sai (fail-closed) e o pedido fica
  // registrado para retomada; fail-open não é controle.
  if (!pareamentoEntreguePeloSistema && respostaFinal.baloes_whatsapp.length > 0) {
    const tPorta = Date.now();
    const baloesGerados = respostaFinal.baloes_whatsapp.length;
    checkpointer.atualizarVisual(threadId, { statusPorNo: { porta_saida: 'running' } });
    const argsPorta = {
      modelo, modeloTextChat: modeloPortaSaida,
      mensagemUsuario: turno.texto_consolidado,
      orientacao: planner.orientacao_text_chat ?? planner.orientacao_resposta_direta ?? null,
      contrato: planner.entrega_text_chat,
      resultadosComprovados: todosResultados.filter(r => r.aprovado).map(r => r.resumo),
      capacidades: capacidadesTextChat,
      limitesDoTurno,
      memoria: checkpointer.obterOuCriar(threadId).memoria_recente
    };
    const verificacao = await verificarFalaDeSaida({ ...argsPorta, baloes: respostaFinal.baloes_whatsapp.map(b => b.texto) });
    let reparada = false;
    let motivosDescarte = verificacao.descartados;
    // Cobertura do pedido: envio parcial não prova que o pedido foi respondido. Só descarte
    // 'indevido' dispensa resposta; faltante necessário não resolvido mantém o pedido em aberto.
    let faltaRespostaNecessaria = false;
    if (verificacao.erro) {
      respostaFinal.baloes_whatsapp = [];
      respostaFinal.ofertas_feitas = [];
    } else if (verificacao.descartados.length > 0 && verificacao.descartados.every(d => d.natureza === 'redundante')) {
      // Tudo o que foi descartado só repetia o que o usuário já recebeu: nada a reescrever (reescrever
      // só devolveria a repetição ou inventaria conteúdo). Os aprovados saem. Se não sobrar nenhum,
      // vale o descarte total: a porta nunca cala sozinha uma fala que o planner mandou dizer
      // (silêncio é decisão do planner, responder=false); o pedido fica pendente com retomada limitada.
      respostaFinal.baloes_whatsapp = verificacao.baloesAprovados.map(i => respostaFinal.baloes_whatsapp[i]);
      respostaFinal.ofertas_feitas = [];
    } else if (verificacao.descartados.length > 0) {
      faltaRespostaNecessaria = verificacao.descartados.some(d => d.natureza === 'resposta_necessaria');
      const aprovadosOriginais = verificacao.baloesAprovados.map(i => respostaFinal.baloes_whatsapp[i]);
      try {
        const respReparo = await modelo.gerarJson({
          modelo: modeloTextChat, raciocinio: 'ativo', systemPrompt: prompts.text_chatMd,
          userPrompt: JSON.stringify({
            ...payloadTextChat,
            feedback_porta_saida: {
              descartados: verificacao.descartados,
              avoid: [...new Set([
                ...verificacao.descartados.map(d => d.ja_dito).filter(x => x.length > 0),
                ...aprovadosOriginais.map(b => b.texto)
              ])],
              instrucao: 'Reescreva apenas os balões descartados, corrigindo os motivos. Não repita os balões aprovados nem nada da lista avoid (pontos que o usuário já recebeu). Não inclua nada fora do contrato e dos resultados comprovados.'
            }
          }),
          schema: RespostaFinalSchema
        });
        const falaReparo = RespostaFinalSchema.parse(respReparo.dados);
        const verificacaoReparo = await verificarFalaDeSaida({ ...argsPorta, baloes: falaReparo.baloes_whatsapp.map(b => b.texto) });
        if (verificacaoReparo.erro) {
          respostaFinal.baloes_whatsapp = [];
          respostaFinal.ofertas_feitas = [];
        } else {
          respostaFinal.baloes_whatsapp = [...aprovadosOriginais, ...verificacaoReparo.baloesAprovados.map(i => falaReparo.baloes_whatsapp[i])];
          respostaFinal.ofertas_feitas = falaReparo.ofertas_feitas ?? [];
          reparada = true;
          // Conjunto reparado: cobertura só se nenhum faltante necessário ficou sem reposição aprovada.
          const faltantesOriginais = verificacao.descartados.some(d => d.natureza === 'resposta_necessaria');
          const faltantesDoReparo = verificacaoReparo.descartados.some(d => d.natureza === 'resposta_necessaria');
          faltaRespostaNecessaria = faltantesDoReparo || (faltantesOriginais && verificacaoReparo.baloesAprovados.length === 0);
          // Auditoria completa: descartes da fala original E do reparo (índices do reparo deslocados).
          motivosDescarte = [...verificacao.descartados, ...verificacaoReparo.descartados.map(d => ({ ...d, indice: d.indice + aprovadosOriginais.length }))];
        }
      } catch {
        // Reparo falhou: ficam só os aprovados originais; ofertas podem ter morrido com os balões descartados.
        respostaFinal.baloes_whatsapp = aprovadosOriginais;
        respostaFinal.ofertas_feitas = [];
      }
    }
    if (respostaFinal.baloes_whatsapp.length > 0 && faltaRespostaNecessaria) {
      // Envio parcial sem cobertura comprovada: o que sai é entregue, mas o pedido segue pendente
      // (durável no checkpoint, visível ao planner do próximo turno). Sem retomada automática:
      // repetir agora reenviaria o que já foi dito. Turno irmão que falou já respondeu: sem pendência fantasma.
      if (versaoEfetiva() === versaoInicioTurno) {
        checkpointer.registrarPedidoSemResposta(threadId, turno.mensagens_acumuladas.at(-1)?.message_id ?? `${threadId}:${versaoEfetiva()}`, turno.texto_consolidado);
        coberturaIncompleta = true;
      }
    }
    if (respostaFinal.baloes_whatsapp.length === 0) {
      // Turno irmão que falou/entregou durante este turno já respondeu: pendência aqui seria fantasma.
      const irmaoAtuou = versaoEfetiva() !== versaoInicioTurno;
      if (!irmaoAtuou) {
        const pedidoId = turno.mensagens_acumuladas.at(-1)?.message_id ?? `${threadId}:${versaoEfetiva()}`;
        checkpointer.registrarPedidoSemResposta(threadId, pedidoId, turno.texto_consolidado);
        // Continuidade durável com próximo passo limitado: UMA retomada automática, marcada
        // no checkpoint (sobrevive a restart); turno de retomada não agenda outra (sem loop).
        if (!turno.retomada_porta) {
          checkpointer.marcarRetomadaPorta(threadId, pedidoId, { remetente: turno.remetente_whatsapp, tenant: turno.tenant_id, texto: turno.texto_consolidado });
          retomadaPorta = true;
        }
      }
    }
    checkpointer.atualizarVisual(threadId, { statusPorNo: { porta_saida: 'done', ...(coberturaIncompleta || retomadaPorta || (respostaFinal.baloes_whatsapp.length === 0 && versaoEfetiva() === versaoInicioTurno) ? { pendente: 'done' as const } : {}) } });
    checkpointer.registrarEtapa(threadId, {
      turno: 1,
      node_id: 'porta_saida',
      titulo: 'Porta de saída',
      timestamp: new Date().toISOString(),
      duracao_ms: Date.now() - tPorta,
      dados_estruturados: {
        baloes_gerados: baloesGerados,
        descartados: motivosDescarte,
        reparada,
        baloes_enviados: respostaFinal.baloes_whatsapp.length,
        retomada_porta_agendada: retomadaPorta,
        cobertura_incompleta_pedido_pendente: coberturaIncompleta,
        erro: verificacao.erro ?? null
      }
    });
  }

  // Garantia 1: o contexto pode mudar DURANTE a porta/reparo/reverificação (até 3 chamadas
  // de modelo). Revalida a versão imediatamente antes do envio; se mudou, a fala verificada
  // ficou obsoleta e é descartada como no caminho de mudança durante a geração.
  if (!pareamentoEntreguePeloSistema && respostaFinal.baloes_whatsapp.length > 0 && versaoEfetiva() !== versaoAntesTextChat) {
    checkpointer.registrarPedidoSemResposta(threadId, turno.mensagens_acumuladas.at(-1)?.message_id ?? `${threadId}:${versaoEfetiva()}`, turno.texto_consolidado);
    checkpointer.atualizarVisual(threadId, { statusPorNo: { text_chat: 'interrupted', end: 'interrupted' } });
    checkpointer.registrarEtapa(threadId, {
      turno: 1,
      node_id: 'porta_saida',
      titulo: 'Resposta descartada: contexto mudou durante a porta de saída',
      timestamp: new Date().toISOString(),
      duracao_ms: Date.now() - tSint,
      dados_estruturados: { versao_antes: versaoAntesTextChat, versao_depois: versaoEfetiva(), resposta_descartada: respostaFinal }
    });
    return { ok: true, interrompidoPorContexto: true, planner, aprovadoNaRubrica: aprovadoGeral };
  }

  let comprovantesPareamento: unknown[] = [];
  let comprovantesFala: unknown[] = [];
  if (deps.canalEvolution) {
    if (conexaoWhatsapp?.status === 'codigo' && conexaoWhatsapp.codigo) {
      comprovantesPareamento = await enviarBaloesWhatsapp({
        canal: deps.canalEvolution,
        telefone: turno.remetente_whatsapp,
        baloes: [
          { texto: 'No WhatsApp, abra Aparelhos conectados > Conectar um aparelho > Conectar com número de telefone. Use o código enquanto estiver válido.', papel: 'instrucao' },
          { texto: conexaoWhatsapp.codigo, papel: 'valor_para_copiar' }
        ],
        idempotencyBase: `${baseIdempotency}:pareamento-codigo`
      });
      registrarFalaPropria('Instruções de pareamento entregues em um balão e código em balão separado. Ainda aguarda parear em Aparelhos conectados. Conexão não confirmada.');
      checkpointer.registrarEntregaPareamento(threadId, 'codigo');
    }
    if (conexaoWhatsapp?.status === 'qr' && conexaoWhatsapp.printBase64) {
      const entrega = await deps.canalEvolution.enviarMidiaBase64({ telefone: turno.remetente_whatsapp,
        base64: conexaoWhatsapp.printBase64, legenda: 'Escaneie o QR Code para conectar a sessão de teste.', idempotencyKey: `${baseIdempotency}:pareamento-print` });
      if (!entrega.ok) throw new Error('Falha ao entregar print de pareamento.');
      registrarFalaPropria('Print do QR Code entregue. Ainda aguarda escanear em Aparelhos conectados. Conexão não confirmada.');
      checkpointer.registrarEntregaPareamento(threadId, 'qr');
    }
    comprovantesFala = await enviarBaloesWhatsapp({
      canal: deps.canalEvolution,
      telefone: turno.remetente_whatsapp,
      baloes: respostaFinal.baloes_whatsapp,
      idempotencyBase: idempotencyKey
    });
    // mensagens que chegaram enquanto o text_chat escrevia: também ficam lidas quando a resposta sai
    const chegaramNoMeio = checkpointer.retirarRecebidasNaoLidas(threadId);
    if (chegaramNoMeio.length > 0) {
      await deps.canalEvolution.marcarComoLido?.({ telefone: turno.remetente_whatsapp, mensagens: chegaramNoMeio }).catch(() => undefined);
    }
  }

  checkpointer.marcarTrabalho(threadId, planner.subtarefas.map(sub => sub.id), 'finalizada');
  for (const balao of respostaFinal.baloes_whatsapp) registrarFalaPropria(balao.texto);
  // Baixa só do que o planner declarou tratado e que existe; envio parcial/falho lança antes e preserva tudo.
  // Sem cobertura comprovada (envio parcial com faltante necessário), não dá baixa: preserva pendências.
  if (!coberturaIncompleta) checkpointer.baixarPedidosSemResposta(threadId, planner.entrega_text_chat.pedidos_tratados ?? []);
  // Oferta só fica pendente se o planner a previu e a fala entregue realmente a fez.
  // Ação executada neste turno não vira oferta: oferecer e executar a mesma ação num turno são contraditórios.
  const acoesPrevistas = new Set((planner.entrega_text_chat.ofertas ?? []).map(o => o.acao));
  for (const acao of new Set(respostaFinal.ofertas_feitas ?? [])) {
    if (!acoesPrevistas.has(acao)) continue;
    if (acao === 'conectar_whatsapp_web' && conexaoWhatsapp) continue;
    checkpointer.registrarOferta(threadId, acao);
  }

  checkpointer.atualizarVisual(threadId, {
    statusPorNo: {
      text_chat: exigeHitl ? 'interrupted' : 'done',
      end: exigeHitl ? 'interrupted' : 'done'
    }
  });
  checkpointer.registrarEtapa(threadId, {
    turno: 1,
    node_id: 'text_chat',
    titulo: 'Resposta Final (Evolution)',
    timestamp: new Date().toISOString(),
    duracao_ms: Date.now() - tSint,
    dados_estruturados: {
      ...respostaFinal,
      comprovantes_pareamento: comprovantesPareamento,
      comprovantes_envio: comprovantesFala
    } as unknown as Record<string, unknown>
  });

  return {
    ok: true,
    aguardandoHitl: exigeHitl,
    retomadaPorta: retomadaPorta || undefined,
    coberturaIncompleta: coberturaIncompleta || undefined,
    planner,
    aprovadoNaRubrica: aprovadoGeral,
    resposta: respostaFinal
  };
}
