/**
 * Orquestrador principal do Harness: conecta Buffer → Guardrails → Planner
 * (com Rubric) → Montagem determinística → Loop Subagente ↔ Validador (modelo
 * distinto + commit parcial) → Sintetizador → Evolution, emitindo cada etapa
 * para o Checkpointer e Studio React Flow.
 */

import {
  MODELO_NVIDIA_ULTRA,
  MODELO_SINTETIZADOR_PADRAO,
  MODELO_VALIDADOR_PADRAO
} from '../regras/harness-config.js';
import {
  GuardrailResultadoSchema,
  PlannerDecisaoSchema,
  RespostaFinalSchema,
  SubagentResultadoSchema,
  ValidadorResultadoSchema,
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
  todasRubricsObrigatoriasPassaram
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

export interface DependenciasExecutarHarness {
  readonly modelo: PortaModeloJson;
  readonly checkpointer: CheckpointerHarness;
  readonly fontes: PortaFontesDominioHarness;
  readonly prompts: PromptsHarness;
  readonly canalEvolution?: PortaCanalEvolution;
  readonly cacheWpp?: RepositorioHistoricoWppCache;
  readonly opcoesGuardrails?: OpcoesGuardrailEntrada;
  readonly whatsappWebConectadoPadrao?: boolean;
  readonly modeloPlannerExecutor?: string;
  readonly modeloValidador?: string;
  readonly modeloSintetizador?: string;
}

export interface ResultadoExecutarHarness {
  readonly ok: boolean;
  readonly bloqueadoPorGuardrail?: boolean;
  readonly aguardandoHitl?: boolean;
  readonly planner?: PlannerDecisao;
  readonly aprovadoNaRubrica?: boolean;
  readonly resposta?: RespostaFinal;
}

function extrairAlvoContato(texto: string, subtarefa: SubtarefaPlanejada): string {
  const combinado = `${subtarefa.objetivo} ${texto}`;
  const matchNome = /(?:da|do|de|paciente|cliente)\s+([A-ZÁÉÍÓÚÂÊÔÃÕÇ][a-záéíóúâêôãõç]+(?:\s+[A-ZÁÉÍÓÚÂÊÔÃÕÇ][a-záéíóúâêôãõç]+)?)/
    .exec(combinado);
  return matchNome?.[1] ?? 'Ana';
}

export async function executarHarnessFluxo(
  turno: TurnoEntrada,
  deps: DependenciasExecutarHarness
): Promise<ResultadoExecutarHarness> {
  const { checkpointer, modelo, fontes, prompts } = deps;
  const cacheWpp = deps.cacheWpp ?? new RepositorioHistoricoWppCache();
  const threadId = turno.thread_id;
  const modeloPrincipal = deps.modeloPlannerExecutor ?? MODELO_NVIDIA_ULTRA;
  const modeloValidador = deps.modeloValidador ?? MODELO_VALIDADOR_PADRAO;
  const modeloSintetizador = deps.modeloSintetizador ?? MODELO_SINTETIZADOR_PADRAO;

  checkpointer.atualizarVisual(threadId, {
    mensagensAcumuladas: turno.mensagens_acumuladas.length,
    statusPorNo: { start: 'done', guardrails: 'running' }
  });

  const t0 = Date.now();
  const { resultado: guardrail, textoSeguroLog } = avaliarGuardrailsEntrada(turno, deps.opcoesGuardrails);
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
  const estadoConta = checkpointer.obterOuCriar(threadId).estado_conta;
  const tPlanner = Date.now();
  const respPlanner = await modelo.gerarJson({
    modelo: modeloPrincipal,
    systemPrompt: prompts.plannerMd,
    userPrompt: JSON.stringify({
      agora_iso: new Date().toISOString(),
      tenant_id: turno.tenant_id,
      mensagens_acumuladas: turno.mensagens_acumuladas.length,
      estado_conta: estadoConta,
      skills_disponiveis: [
        {
          id: 'triagem-whatsapp-nf',
          descricao: 'Localiza conversa no WhatsApp Web, extrai histórico e cruza pedidos de NF com registros fiscais.'
        }
      ],
      memoria_recente: memoriaRecente,
      pedido_consolidado: turno.texto_consolidado
    }),
    schema: PlannerDecisaoSchema
  });

  const planner = respPlanner.dados;
  const respostaDireta = planner.modo_execucao === 'responder_direto' || planner.subtarefas.length === 0;
  const atribuicoesImediatas = (planner.atribuicoes ?? []).filter(a => a.destino === 'sintetizador_imediato');
  const totalRubrics = planner.subtarefas.reduce((acc, s) => acc + s.rubrica.length, 0);
  checkpointer.atualizarVisual(threadId, {
    planner,
    totalRubrics,
    statusPorNo: respostaDireta
      ? { planner: 'done', harness: 'skipped', subagent: 'skipped', validador: 'skipped', sintetizador: 'running' }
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

  const baseIdempotency = `${threadId}:${turno.mensagens_acumuladas.at(-1)?.message_id ?? Date.now()}`;
  if (!respostaDireta && atribuicoesImediatas.length > 0) {
    const tAck = Date.now();
    const ackKey = `${baseIdempotency}:ack`;
    const respAck = await modelo.gerarJson({
      modelo: modeloSintetizador,
      systemPrompt: prompts.sintetizadorMd,
      userPrompt: JSON.stringify({
        fase: 'imediato_paralelo',
        pedido_original: turno.texto_consolidado,
        memoria_recente: memoriaRecente,
        atribuicoes_imediatas: atribuicoesImediatas,
        subtarefas_em_andamento: planner.subtarefas.map(s => s.titulo),
        aguardando_confirmacao_hitl: false,
        idempotency_key: ackKey
      }),
      schema: RespostaFinalSchema
    });
    if (deps.canalEvolution) {
      await deps.canalEvolution.enviarTexto({
        telefone: turno.remetente_whatsapp,
        texto: respAck.dados.mensagem_whatsapp,
        idempotencyKey: ackKey
      });
    }
    checkpointer.registrarMensagemMemoria(threadId, 'noto', respAck.dados.mensagem_whatsapp);
    checkpointer.registrarEtapa(threadId, {
      turno: 1,
      node_id: 'sintetizador',
      titulo: 'Sintetizador — Retorno Imediato (Paralelo)',
      timestamp: new Date().toISOString(),
      duracao_ms: Date.now() - tAck,
      dados_estruturados: respAck.dados as unknown as Record<string, unknown>
    });
  }

  const estadoLoop = criarEstadoIncrementalLoop();
  let aprovado = respostaDireta;
  let ultimoValidador: ValidadorResultado | null = null;
  let ultimaMontagemTools = new Set<string>();

  if (!respostaDireta) for (const subtarefa of planner.subtarefas) {
    const tHarness = Date.now();
    const montagem = montarHarnessParaSubtarefa(subtarefa, {
      modeloExecutor: modeloPrincipal,
      modeloValidador
    });
    montagem.snapshot.tools_injetadas.forEach(t => ultimaMontagemTools.add(t));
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

    const alvoContato = extrairAlvoContato(turno.texto_consolidado, subtarefa);
    const contextoColetado = await coletarContextoPermitidoSubagente({
      alvoContato,
      toolsInjetadas: [...ultimaMontagemTools],
      fontes,
      cacheWpp
    });

    let followUpAnterior: string | null = null;
    aprovado = false;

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
      const resSubagent: SubagentResultado = respSub.dados;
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
      ultimoValidador = respVal.dados;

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
  }

  const exigeHitl = !respostaDireta && planner.exige_confirmacao_humana;
  if (exigeHitl) {
    checkpointer.registrarInterrupt(threadId, {
      interrupt_id: `hitl-${Date.now()}`,
      thread_id: threadId,
      motivo: 'Planner solicitou confirmação humana antes de executar ação de escrita.',
      acao_proposta: { achados: [...estadoLoop.achadosAprovados.values()] },
      status: 'pendente',
      criado_em: new Date().toISOString()
    });
    checkpointer.atualizarVisual(threadId, { statusPorNo: { validador: 'done', sintetizador: 'interrupted' } });
  } else {
    checkpointer.atualizarVisual(threadId, {
      statusPorNo: respostaDireta ? { sintetizador: 'running' } : { validador: 'done', sintetizador: 'running' }
    });
  }

  const tSint = Date.now();
  const idempotencyKey = `${baseIdempotency}:final`;
  const respSint = await modelo.gerarJson({
    modelo: modeloSintetizador,
    systemPrompt: prompts.sintetizadorMd,
    userPrompt: JSON.stringify({
      fase: respostaDireta ? 'responder_direto' : 'resultado_final',
      pedido_original: turno.texto_consolidado,
      memoria_recente: memoriaRecente,
      classificacao_assunto: planner.classificacao_assunto,
      modo_execucao: planner.modo_execucao,
      atribuicoes_imediatas: atribuicoesImediatas,
      orientacao_resposta_direta: planner.orientacao_resposta_direta ?? null,
      aprovado_na_rubrica: aprovado,
      achados_validados: [...estadoLoop.achadosAprovados.values()],
      evidencias_validadas: [...estadoLoop.evidenciasAprovadas.values()],
      lacunas_restantes: aprovado ? [] : ultimoValidador?.lacunas ?? [],
      aguardando_confirmacao_hitl: exigeHitl,
      idempotency_key: idempotencyKey
    }),
    schema: RespostaFinalSchema
  });
  const respostaFinal = respSint.dados;

  if (deps.canalEvolution) {
    await deps.canalEvolution.enviarTexto({
      telefone: turno.remetente_whatsapp,
      texto: respostaFinal.mensagem_whatsapp,
      idempotencyKey
    });
  }

  checkpointer.registrarMensagemMemoria(threadId, 'contratante', turno.texto_consolidado);
  checkpointer.registrarMensagemMemoria(threadId, 'noto', respostaFinal.mensagem_whatsapp);

  checkpointer.atualizarVisual(threadId, {
    statusPorNo: {
      sintetizador: exigeHitl ? 'interrupted' : 'done',
      end: exigeHitl ? 'interrupted' : 'done'
    }
  });
  checkpointer.registrarEtapa(threadId, {
    turno: 1,
    node_id: 'sintetizador',
    titulo: 'Resposta Final (Evolution)',
    timestamp: new Date().toISOString(),
    duracao_ms: Date.now() - tSint,
    dados_estruturados: respostaFinal as unknown as Record<string, unknown>
  });

  return {
    ok: true,
    aguardandoHitl: exigeHitl,
    planner,
    aprovadoNaRubrica: aprovado,
    resposta: respostaFinal
  };
}
