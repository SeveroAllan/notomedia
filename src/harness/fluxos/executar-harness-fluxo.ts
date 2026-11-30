/**
 * Orquestrador principal do Harness: conecta Buffer → Guardrails → Planner
 * (com Rubric) → Montagem determinística → Loop Subagente ↔ Validador (modelo
 * distinto + commit parcial) → Sintetizador → Evolution, emitindo cada etapa
 * para o Checkpointer e Studio React Flow.
 *
 * As subtarefas do Planner respeitam `depende_de`: independentes rodam em
 * paralelo (Promise.all por onda) e dependentes aguardam o resultado validado
 * das suas dependências, que é injetado no contexto do Subagente. Cada
 * subtarefa tem estado de loop, tools e aprovação PRÓPRIOS — nada vaza entre
 * contextos.
 */

import { montarContextoContaParaSintetizador, montarContextoUsuarioParaPlanner } from '../regras/contexto-usuario.js';
import { feedbackParaPrompt, planejarComValidacao } from '../regras/validador-plano.js';
import { criarEnvioHumano } from '../io/envio-humano.js';
import { agendarAvisoDemora, type AvisoDemora } from './aviso-demora.js';
import { montarPromptPlannerJson } from '../regras/prompt-planner.js';
import {
  MODELO_NVIDIA_ULTRA,
  MODELO_SINTETIZADOR_PADRAO,
  MODELO_VALIDADOR_PADRAO
} from '../regras/harness-config.js';
import {
  GuardrailResultadoSchema,
  PlannerDecisaoSchema,
  RespostaFinalSchema,
  TriagemSintetizadorSchema,
  SubagentResultadoSchema,
  ValidadorResultadoSchema,
  type AchadoNotaFiscal,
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

/** Passado esse tempo sem resultado, o sintetizador avisa uma vez que ainda está trabalhando. */
const AVISO_DEMORA_MS_PADRAO = 90_000;

export interface DependenciasExecutarHarness {
  readonly avisoDemoraMs?: number;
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

interface ResultadoSubtarefa {
  readonly subtarefaId: string;
  readonly aprovado: boolean;
  readonly estadoLoop: EstadoIncrementalLoop;
  readonly ultimoValidador: ValidadorResultado | null;
  readonly resumo: string;
}

function extrairAlvoContato(texto: string, subtarefa: SubtarefaPlanejada): string {
  const combinado = `${subtarefa.objetivo} ${texto}`;
  const matchNome = /(?:da|do|de|paciente|cliente)\s+([A-ZÁÉÍÓÚÂÊÔÃÕÇ][a-záéíóúâêôãõç]+(?:\s+[A-ZÁÉÍÓÚÂÊÔÃÕÇ][a-záéíóúâêôãõç]+)?)/
    .exec(combinado);
  // Sem nome identificável, retorna vazio: a coleta simplesmente não abre
  // conversa nenhuma. Nunca inventar um contato padrão.
  return matchNome?.[1] ?? '';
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

  const contextoUsuario = montarContextoUsuarioParaPlanner(checkpointer.obterOuCriar(threadId).contexto_usuario);
  const estadoTrabalho = checkpointer.obterEstadoTrabalho(threadId);
  checkpointer.registrarMensagemMemoria(threadId, 'contratante', turno.texto_consolidado);
  const contextoConta = montarContextoContaParaSintetizador(contextoUsuario);
  const montarPromptPlanner = (baloesFaltantes: string[]) =>
    montarPromptPlannerJson({ turno, estadoConta, contextoUsuario, memoriaRecente, estadoTrabalho, baloesFaltantes });

  const envioHumano = criarEnvioHumano({
    canal: deps.canalEvolution,
    telefone: turno.remetente_whatsapp,
    messageIdsRecebidos: turno.mensagens_acumuladas.map(m => m.message_id)
  });
  const baseIdempotency = `${threadId}:${turno.mensagens_acumuladas.at(-1)?.message_id ?? Date.now()}`;

  const triarNaChegada = async (): Promise<ResultadoExecutarHarness | null> => {
    const tTriagem = Date.now();
    try {
      const r = await modelo.gerarJson({
        modelo: modeloSintetizador,
        systemPrompt: prompts.sintetizadorMd,
        userPrompt: JSON.stringify({
          fase: 'triagem',
          pedido_original: turno.texto_consolidado,
          memoria_recente: memoriaRecente,
          contexto_conta: contextoConta,
          aguardando_confirmacao_hitl: false,
          idempotency_key: `${baseIdempotency}:triagem`
        }),
        schema: TriagemSintetizadorSchema
      });
      const texto = r.dados.mensagem_whatsapp?.trim();
      if (r.dados.decisao !== 'responder_ja' || !texto) return null;
      await envioHumano.enviar({ texto, idempotencyKey: `${baseIdempotency}:triagem` });
      checkpointer.registrarMensagemMemoria(threadId, 'noto', texto);
      checkpointer.atualizarVisual(threadId, {
        statusPorNo: { planner: 'skipped', harness: 'skipped', subagent: 'skipped', validador: 'skipped', sintetizador: 'done', end: 'done' }
      });
      const resposta = { mensagem_whatsapp: texto, aguardando_confirmacao_hitl: false, idempotency_key: `${baseIdempotency}:triagem` };
      checkpointer.registrarEtapa(threadId, {
        turno: 1,
        node_id: 'sintetizador',
        titulo: 'Sintetizador — Resposta imediata (óbvio)',
        timestamp: new Date().toISOString(),
        duracao_ms: Date.now() - tTriagem,
        dados_estruturados: resposta as unknown as Record<string, unknown>
      });
      return { ok: true, aguardandoHitl: false, resposta };
    } catch {
      return null; // Sem triagem, o planner decide como sempre.
    }
  };

  // Triagem: o sintetizador responde já só o que é óbvio; o resto fica em silêncio até o plano.
  const respostaImediata = await triarNaChegada();
  if (respostaImediata) return respostaImediata;

  const tPlanner = Date.now();
  const externos = [
    ...estadoTrabalho.em_andamento.map(t => ({ ...t, pronto: false })),
    ...estadoTrabalho.concluido_aguardando_resposta.map(t => ({ ...t, pronto: true })),
    ...estadoTrabalho.finalizado.map(t => ({ ...t, pronto: true }))
  ].map(t => ({ subtarefa_id: t.subtarefa_id, permissoes: t.permissoes, titulo: t.titulo, objetivo: t.objetivo, pronto: t.pronto }));
  const ctxValidacao = { baloes: turno.mensagens_acumuladas.map(m => m.texto), externos, contexto: contextoUsuario };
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
  let planner = planejado.plano;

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
      resumo_resultado: null
    }))
  );
  for (const sub of planner.subtarefas) {
    checkpointer.registrarPromessaTrabalho(
      threadId,
      sub.id,
      new Promise<unknown>(res => resolvedores.set(sub.id, res))
    );
  }

  const avisosEnviados: string[] = [];
  const planoParaSintetizador = {
    estrategia: planner.estrategia,
    subtarefas: planner.subtarefas.map(s => ({ titulo: s.titulo, objetivo: s.objetivo, permissoes: s.permissoes, depende_de: s.depende_de ?? [] })),
    exige_confirmacao_humana: planner.exige_confirmacao_humana
  };
  /** Sintetizador fala entre planner e resultado: sempre a partir do plano real. */
  const falarDuranteExecucao = async (fase: 'plano_definido' | 'andamento_demorado', sufixo: string, tInicio: number) => {
    const key = `${baseIdempotency}:${sufixo}`;
    const resp = await modelo.gerarJson({
      modelo: modeloSintetizador,
      systemPrompt: prompts.sintetizadorMd,
      userPrompt: JSON.stringify({
        fase,
        pedido_original: turno.texto_consolidado,
        memoria_recente: memoriaRecente,
        avisos_ja_enviados: avisosEnviados,
        contexto_conta: contextoConta,
        atribuicoes_imediatas: atribuicoesImediatas,
        plano: planoParaSintetizador,
        segundos_desde_o_pedido: Math.round((Date.now() - tInicio) / 1000),
        aguardando_confirmacao_hitl: false,
        idempotency_key: key
      }),
      schema: RespostaFinalSchema
    });
    const texto = resp.dados.mensagem_whatsapp;
    await envioHumano.enviar({ texto, idempotencyKey: key });
    avisosEnviados.push(texto);
    checkpointer.registrarMensagemMemoria(threadId, 'noto', texto);
    checkpointer.registrarEtapa(threadId, {
      turno: 1,
      node_id: 'sintetizador',
      titulo: fase === 'plano_definido' ? 'Sintetizador — Conta o plano' : 'Sintetizador — Andamento (demora)',
      timestamp: new Date().toISOString(),
      duracao_ms: Date.now() - tInicio,
      dados_estruturados: resp.dados as unknown as Record<string, unknown>
    });
  };
  const tInicioExecucao = Date.now();
  let avisoDemora: AvisoDemora | null = null;
  if (!respostaDireta) {
    await falarDuranteExecucao('plano_definido', 'plano', tInicioExecucao);
    avisoDemora = agendarAvisoDemora({
      aposMs: deps.avisoDemoraMs ?? AVISO_DEMORA_MS_PADRAO,
      avisar: () => falarDuranteExecucao('andamento_demorado', 'demora', tInicioExecucao)
    });
  }

  /**
   * Executa UMA subtarefa com estado, tools e aprovação próprios. Recebe os
   * resultados validados das dependências para alimentar o Subagente.
   */
  const executarSubtarefa = async (
    subtarefa: SubtarefaPlanejada,
    resultadosDependencias: ResultadoSubtarefa[]
  ): Promise<ResultadoSubtarefa> => {
    const estadoLoop = criarEstadoIncrementalLoop();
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

    const alvoContato = extrairAlvoContato(turno.texto_consolidado, subtarefa);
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
      const resSubagent: SubagentResultado = respSub.dados;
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
        const resultadosOnda = await Promise.all(
          prontas.map(s => {
            const depsResolvidas = (s.depende_de ?? [])
              .map(d => resultadosPorSubtarefa.get(d))
              .filter((r): r is ResultadoSubtarefa => Boolean(r));
            return executarComExternas(s, depsResolvidas);
          })
        );
        for (const resultado of resultadosOnda) {
          concluir(resultado);
          pendentes.delete(resultado.subtarefaId);
        }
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

  await avisoDemora?.cancelar();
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
      avisos_ja_enviados: avisosEnviados,
      contexto_conta: contextoConta,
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
    }),
    schema: RespostaFinalSchema
  });
  const respostaFinal = respSint.dados;

  await envioHumano.enviar({ texto: respostaFinal.mensagem_whatsapp, idempotencyKey });

  checkpointer.marcarTrabalho(threadId, planner.subtarefas.map(sub => sub.id), 'finalizada');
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
    aprovadoNaRubrica: aprovadoGeral,
    resposta: respostaFinal
  };
}
