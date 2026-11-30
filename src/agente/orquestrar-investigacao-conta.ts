/**
 * Orquestrador e worker durável das investigações em segundo plano
 * (`noto_trabalhos_investigacao`). Garante que, quando uma pesquisa excede o
 * turno HTTP, chega via webhook de mídia ou roda na rotina 17h-17h55, o dossiê
 * completo SEMPRE volta ao Agente Orquestrador (em vez de mandar texto fixo).
 */

import type pg from 'pg';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { EvolutionApiClient } from '../io/evolution/evolution-api-client.js';
import type { AdnNfseClient } from '../io/fiscal/adn-nfse-client.js';
import type { PortaLerComprovante } from '../midia/midia-tipos.js';
import { buscarDadosConhecidosPacienteConta } from '../emissao/buscar-historico-paciente-conta.js';
import { executarBuscaDadosPacienteWhatsappConta } from '../emissao/executar-busca-dados-paciente-conta.js';
import { executarVerificacaoComprovantesConta } from '../emissao/executar-verificacao-comprovantes-conta.js';
import { buscarTomadorNosXmlsEmitidosConta } from '../fiscal/sincronizar-indice-adn-conta.js';
import type { AtendimentoAgendaResumo } from '../agenda/filtrar-atendimentos-agenda.js';
import { salvarPacienteExtraidoDePdfPostgres } from '../emissao/salvar-paciente-pdf-postgres.js';
import { extrairTextoPdf } from '../midia/extrair-texto-pdf.js';
import type { PortaAgenteNavegadorWweb } from '../whatsapp-web/porta-agente-navegador-wweb.js';
import { ehInstanciaWhatsappWeb } from '../whatsapp-web/whatsapp-web-parser.js';
import type { PesquisadorWhatsappDeps } from './subagentes/pesquisador-whatsapp.js';
import type { PortaObservabilidade } from './regras/observabilidade-harness.js';
import { executarSubagentePesquisadorWhatsapp } from './ferramentas-pesquisa-subagentes.js';
import {
  PROXIMA_ACAO_NENHUMA,
  type DossiePesquisaWhatsapp
} from './subagentes/contratos-pesquisa.js';
import {
  PostgresTrabalhosInvestigacaoRepositorio,
  type GatilhoInvestigacao,
  type TrabalhoInvestigacaoRegistro
} from './trabalhos-investigacao-repositorio.js';
import { instrumentar } from './harness-eventos.js';

export interface OrquestradorInvestigacaoDeps {
  readonly pool: pg.Pool;
  readonly evolution: Pick<
    EvolutionApiClient,
    'listarMensagensMidia' | 'listarContatosChats' | 'listarHistoricoCompletoConversa' | 'obterBase64MensagemMidia'
  >;
  readonly lerComprovante?: PortaLerComprovante['ler'] | null;
  readonly obterNavegadorWweb?: (
    instancia: string,
    extrairTextoPdfFn: (buffer: Buffer) => Promise<string>
  ) => PortaAgenteNavegadorWweb;
  readonly salvarPrintTemporario?: (entrada: {
    readonly contaId: string;
    readonly base64Jpeg: string;
    readonly legendaSugerida: string;
  }) => string;
  readonly chaveCriptografia: string;
  readonly pepper: string;
  readonly supabase?: SupabaseClient | null;
  readonly adnClient?: Pick<AdnNfseClient, 'listarNfsesDesdeNsu'> | null;
  readonly obterAtendimentosAgenda?: (contaId: string, ini: string, fim: string) => Promise<readonly AtendimentoAgendaResumo[]>;
  readonly apiKey?: string;
  readonly modeloPesquisador?: string;
  readonly aoConcluirParaOrquestrador: (entrada: {
    contaId: string;
    telefoneContratante: string | null;
    gatilho: GatilhoInvestigacao;
    dossie: DossiePesquisaWhatsapp;
    promptOriginal?: string | null;
  }) => Promise<void>;
  readonly aoEventoObservabilidade?: PortaObservabilidade;
  readonly intervaloWorkerMs?: number;
}

function construirDepsPesquisador(deps: OrquestradorInvestigacaoDeps, contaId: string) {
  return {
    modelo: deps.modeloPesquisador ?? 'gpt-6-luna',
    apiKey: deps.apiKey,
    resolverModoCanal: async (): Promise<Partial<PesquisadorWhatsappDeps>> => {
      if (!deps.obterNavegadorWweb) return {};
      const [instRes, medRes, perfilRes] = await Promise.all([
        deps.pool.query(
          `select nome_instancia
             from public.whatsapp_instancias
            where conta_id = $1 and oficial = false and status = 'conectado' and nome_instancia is not null
            order by conectado_em desc nulls last, criado_em desc
            limit 1`,
          [contaId]
        ).catch(() => ({ rows: [] as any[] })),
        deps.pool.query(
          'select id from public.medicos where conta_id = $1 order by criado_em asc limit 1',
          [contaId]
        ).catch(() => ({ rows: [] as any[] })),
        deps.pool.query(
          `select conteudo from public.noto_memoria_blocos where conta_id = $1 and rotulo = 'perfil_medico' limit 1`,
          [contaId]
        ).catch(() => ({ rows: [] as any[] }))
      ]);
      const instancia = instRes.rows[0]?.nome_instancia ? String(instRes.rows[0].nome_instancia) : '';
      const regrasAprendidasConsultorio = perfilRes.rows[0]?.conteudo ? String(perfilRes.rows[0].conteudo).trim() : null;
      if (!instancia || !ehInstanciaWhatsappWeb(instancia)) {
        return regrasAprendidasConsultorio ? { regrasAprendidasConsultorio } : {};
      }
      const medicoId = medRes.rows[0]?.id ? String(medRes.rows[0].id) : null;
      return {
        ...(regrasAprendidasConsultorio ? { regrasAprendidasConsultorio } : {}),
        navegadorWhatsappWeb: deps.obterNavegadorWweb(instancia, extrairTextoPdf),
        ...(deps.salvarPrintTemporario
          ? {
              salvarPrintTemporario: (dados: { base64Jpeg: string; legendaSugerida: string }) =>
                deps.salvarPrintTemporario!({ contaId, ...dados })
            }
          : {}),
        varrerComprovantes: undefined,
        lerHistoricoPaciente: undefined,
        ...(medicoId
          ? {
              salvarPacienteFiscal: async (dados: {
                nome: string;
                cpf: string;
                telefone: string;
                email?: string | null;
                cep?: string | null;
                dataEmissaoIso?: string | null;
                valorCentavos?: number | null;
              }) => {
                await salvarPacienteExtraidoDePdfPostgres(
                  deps.pool,
                  { chaveCriptografia: deps.chaveCriptografia, pepper: deps.pepper },
                  {
                    contaId,
                    medicoId,
                    telefone: dados.telefone,
                    nome: dados.nome,
                    cpf: dados.cpf,
                    email: dados.email ?? null,
                    cep: dados.cep ?? null,
                    valorPadraoCentavos: dados.valorCentavos ?? null,
                    ultimaEmissaoPdfEm: dados.dataEmissaoIso ?? null
                  }
                );
              }
            }
          : {})
      };
    },
    ...(deps.lerComprovante ? {
      varrerComprovantes: (e?: { dias?: number }) => executarVerificacaoComprovantesConta({
        pool: deps.pool,
        evolution: deps.evolution,
        lerComprovante: deps.lerComprovante!,
        chaveCriptografia: deps.chaveCriptografia,
        pepper: deps.pepper,
        supabase: deps.supabase,
        adnClient: deps.adnClient,
        obterAtendimentosAgenda: deps.obterAtendimentosAgenda,
        // Sem corte prematuro de 20s aqui: o worker já roda fora do webhook HTTP.
        timeoutSincronoMs: 180_000
      }, { contaId, dias: e?.dias })
    } : {}),
    lerHistoricoPaciente: (e: { remoteJid?: string | null; telefone?: string | null; nomeBusca?: string | null }) =>
      executarBuscaDadosPacienteWhatsappConta({
        pool: deps.pool,
        evolution: deps.evolution,
        chaveCriptografia: deps.chaveCriptografia,
        pepper: deps.pepper,
        supabase: deps.supabase,
        adnClient: deps.adnClient
      }, { contaId, ...e }),
    consultarCadastroInterno: (e: { nome?: string | null; telefone?: string | null }) =>
      buscarDadosConhecidosPacienteConta(deps.pool, deps.chaveCriptografia, {
        contaId,
        pacienteNome: e.nome,
        pacienteTelefone: e.telefone
      }),
    consultarXmlsEmitidosAdn: async (e: { nomeBusca?: string | null; telefone?: string | null }) => {
      const m = await deps.pool.query(
        'select id from public.medicos where conta_id = $1 order by criado_em asc limit 1',
        [contaId]
      ).catch(() => ({ rows: [] as any[] }));
      const medicoId = m.rows[0]?.id ? String(m.rows[0].id) : null;
      return buscarTomadorNosXmlsEmitidosConta({
        pool: deps.pool,
        supabase: deps.supabase,
        adnClient: deps.adnClient,
        chaveCriptografia: deps.chaveCriptografia,
        pepper: deps.pepper
      }, { contaId, medicoId, nomeBusca: e.nomeBusca, telefone: e.telefone });
    }
  };
}

function montarObjetivoTrabalho(trabalho: TrabalhoInvestigacaoRegistro): string {
  if (trabalho.escopo.promptOriginal?.trim()) return trabalho.escopo.promptOriginal.trim();
  if (trabalho.gatilho === 'webhook_midia') {
    const alvo = trabalho.escopo.remoteJidPaciente || trabalho.escopo.nomeBusca || 'remetente recente';
    return `Investigar comprovante recebido de ${alvo} no WhatsApp conectado, ler conversa completa, conciliar valor e levantar todos os dados do tomador antes de decidir.`;
  }
  const dias = trabalho.escopo.dias ?? 30;
  return `Varrer pagamentos dos últimos ${dias} dias no WhatsApp sem nota emitida depois, levantar dossiê completo de cada paciente (data combinada vs atrasada, valor combinado na conversa, PDFs/XMLs e ADN).`;
}

export function criarOrquestradorInvestigacaoConta(deps: OrquestradorInvestigacaoDeps) {
  const repo = new PostgresTrabalhosInvestigacaoRepositorio(deps.pool);
  const MAX_VIDA_PESQUISA_ATIVA_MS = 250_000;
  const ativosPorConta = new Map<string, {
    inicioMs: number;
    ultimoPasso: string | null;
    conversasAbertas: string[];
    abortController?: AbortController;
    cancelada: boolean;
  }>();
  let ocupado = false;

  function registrarPassoAtivo(contaId: string, texto: string): void {
    const estado = ativosPorConta.get(contaId);
    const limpo = texto.trim();
    if (!limpo) return;
    deps.aoEventoObservabilidade?.({
      traceId: `sub-${contaId.slice(0, 8)}`,
      tag: 'SUBAGENTE',
      status: 'processando',
      titulo: 'Passo do Pesquisador WhatsApp',
      detalhe: limpo
    });
    if (!estado || estado.cancelada) return;
    estado.ultimoPasso = limpo;
    const m = /^Abri a conversa de (.+?) pra /.exec(limpo);
    if (m?.[1] && !estado.conversasAbertas.includes(m[1])) {
      estado.conversasAbertas.push(m[1]);
    }
  }

  function cancelarPesquisaAtiva(contaId: string, motivo = 'CANCELADO_PELO_USUARIO'): boolean {
    const estado = ativosPorConta.get(contaId);
    if (!estado) return false;
    estado.cancelada = true;
    try {
      estado.abortController?.abort(motivo);
    } catch { /* ignorar erro de abort */ }
    ativosPorConta.delete(contaId);
    void deps.pool.query(
      `update public.noto_trabalhos_investigacao
          set estado = 'concluido', erro_motivo = $2, atualizado_em = now()
        where conta_id = $1 and estado in ('pendente', 'em_execucao') and gatilho = 'pedido_usuario'`,
      [contaId, motivo.slice(0, 180)]
    ).catch(() => undefined);
    return true;
  }

  function consultarAndamentoConta(contaId: string): {
    emAndamento: boolean;
    iniciadoHaSeg: number;
    ultimoPasso: string | null;
    conversasAbertas: number;
  } | null {
    const estado = ativosPorConta.get(contaId);
    if (!estado || estado.cancelada) return null;
    const decorridoMs = Date.now() - estado.inicioMs;
    if (decorridoMs > MAX_VIDA_PESQUISA_ATIVA_MS) {
      cancelarPesquisaAtiva(contaId, 'TIMEOUT_LIMITE_PESQUISA');
      return null;
    }
    return {
      emAndamento: true,
      iniciadoHaSeg: Math.max(1, Math.round(decorridoMs / 1000)),
      ultimoPasso: estado.ultimoPasso,
      conversasAbertas: estado.conversasAbertas.length
    };
  }

  async function resolverTelefoneContratante(contaId: string): Promise<string | null> {
    const { rows } = await deps.pool.query(
      `select telefone from public.usuarios where conta_id = $1 and ativo = true and telefone is not null order by criado_em asc limit 1`,
      [contaId]
    ).catch(() => ({ rows: [] as any[] }));
    return rows[0]?.telefone ? String(rows[0].telefone) : null;
  }

  async function registrarPromessaOverflow(entrada: {
    contaId: string;
    telefoneContratante: string | null;
    promptPesquisa: string;
    promessa: Promise<DossiePesquisaWhatsapp>;
    abortController?: AbortController;
  }): Promise<void> {
    const id = await repo.enfileirar({
      contaId: entrada.contaId,
      gatilho: 'pedido_usuario',
      escopo: { promptOriginal: entrada.promptPesquisa, telefoneContratante: entrada.telefoneContratante },
      estadoInicial: 'em_execucao'
    });
    const estadoVivo = {
      inicioMs: Date.now(),
      ultimoPasso: null as string | null,
      conversasAbertas: [] as string[],
      abortController: entrada.abortController,
      cancelada: false
    };
    ativosPorConta.set(entrada.contaId, estadoVivo);

    try {
      const dossie = await entrada.promessa;
      if (estadoVivo.cancelada) return;
      await repo.concluir(id, dossie, true);
      deps.aoEventoObservabilidade?.({
        traceId: `job-${id.slice(0, 8)}`,
        tag: 'SUBAGENTE',
        status: dossie.ok ? 'concluido' : 'erro',
        titulo: `Pesquisa background ${dossie.ok ? 'concluída' : 'falhou'}`,
        detalhe: dossie.resumoExecutivo.slice(0, 300),
        duracaoMs: Date.now() - estadoVivo.inicioMs,
        telefone: entrada.telefoneContratante ?? undefined
      });
      const tel = entrada.telefoneContratante ?? await resolverTelefoneContratante(entrada.contaId);
      await deps.aoConcluirParaOrquestrador({
        contaId: entrada.contaId,
        telefoneContratante: tel,
        gatilho: 'pedido_usuario',
        dossie,
        promptOriginal: entrada.promptPesquisa
      });
    } catch (err) {
      if (estadoVivo.cancelada) return;
      const msg = err instanceof Error ? err.message : 'ERRO_PESQUISA_BACKGROUND';
      deps.aoEventoObservabilidade?.({
        traceId: `job-${id.slice(0, 8)}`,
        tag: 'SUBAGENTE',
        status: 'erro',
        titulo: 'Pesquisa background interrompida',
        detalhe: msg,
        duracaoMs: Date.now() - estadoVivo.inicioMs,
        telefone: entrada.telefoneContratante ?? undefined
      });
      const dossieFalha: DossiePesquisaWhatsapp = {
        ok: false,
        emAndamentoSegundoPlano: false,
        resumoExecutivo: estadoVivo.conversasAbertas.length > 0
          ? `Consegui conferir ${estadoVivo.conversasAbertas.length} conversa(s), mas a leitura atingiu o limite de tempo (${msg}).`
          : `A leitura atingiu o limite de tempo antes de fechar (${msg}).`,
        casos: [],
        printsCapturados: [],
        oportunidadesRelacionadas: [],
        proximaAcaoAutomatica: PROXIMA_ACAO_NENHUMA
      };
      await repo.concluir(id, dossieFalha, true);
      const tel = entrada.telefoneContratante ?? await resolverTelefoneContratante(entrada.contaId);
      await deps.aoConcluirParaOrquestrador({
        contaId: entrada.contaId,
        telefoneContratante: tel,
        gatilho: 'pedido_usuario',
        dossie: dossieFalha,
        promptOriginal: entrada.promptPesquisa
      }).catch(() => undefined);
    } finally {
      if (ativosPorConta.get(entrada.contaId) === estadoVivo) {
        ativosPorConta.delete(entrada.contaId);
      }
    }
  }

  const processarProximoTrabalho = instrumentar('orquestrador-investigacao', async function processarProximoBase(): Promise<boolean> {
    if (ocupado) return false;
    ocupado = true;
    try {
      const trabalho = await repo.reservarProximoDisponivel();
      if (!trabalho) return false;
      const inicioJob = Date.now();
      deps.aoEventoObservabilidade?.({
        traceId: `job-${trabalho.id.slice(0, 8)}`,
        tag: 'JOB',
        status: 'processando',
        titulo: `Trabalho de investigação (${trabalho.gatilho})`,
        detalhe: montarObjetivoTrabalho(trabalho).slice(0, 220)
      });
      try {
        const dossie = await executarSubagentePesquisadorWhatsapp(
          {
            ...construirDepsPesquisador(deps, trabalho.contaId),
            aoProgresso: async texto => { registrarPassoAtivo(trabalho.contaId, texto); }
          },
          montarObjetivoTrabalho(trabalho)
        );
        await repo.concluir(trabalho.id, dossie, true);
        deps.aoEventoObservabilidade?.({
          traceId: `job-${trabalho.id.slice(0, 8)}`,
          tag: 'JOB',
          status: dossie.ok ? 'concluido' : 'erro',
          titulo: `Trabalho ${dossie.ok ? 'concluído' : 'retornou erro'} (${trabalho.gatilho})`,
          detalhe: dossie.resumoExecutivo.slice(0, 280),
          duracaoMs: Date.now() - inicioJob
        });
        const deveAcordarOrquestrador =
          trabalho.gatilho === 'pedido_usuario'
          || dossie.casos.length > 0
          || dossie.oportunidadesRelacionadas.length > 0
          || dossie.proximaAcaoAutomatica.deveAgendar;
        if (deveAcordarOrquestrador) {
          const tel = trabalho.escopo.telefoneContratante ?? await resolverTelefoneContratante(trabalho.contaId);
          await deps.aoConcluirParaOrquestrador({
            contaId: trabalho.contaId,
            telefoneContratante: tel,
            gatilho: trabalho.gatilho,
            dossie,
            promptOriginal: trabalho.escopo.promptOriginal
          });
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'FALHA_TRANSITORIA_PESQUISA';
        const estadoFinal = await repo.agendarRetentativaOuFalhar(trabalho.id, trabalho.tentativas, msg);
        deps.aoEventoObservabilidade?.({
          traceId: `job-${trabalho.id.slice(0, 8)}`,
          tag: 'JOB',
          status: 'erro',
          titulo: `Trabalho ${estadoFinal === 'falhou' ? 'falhou definitivo' : 'reagendado após erro'}`,
          detalhe: msg,
          duracaoMs: Date.now() - inicioJob
        });
        if (estadoFinal === 'falhou' && trabalho.gatilho === 'pedido_usuario') {
          const tel = trabalho.escopo.telefoneContratante ?? await resolverTelefoneContratante(trabalho.contaId);
          await deps.aoConcluirParaOrquestrador({
            contaId: trabalho.contaId,
            telefoneContratante: tel,
            gatilho: trabalho.gatilho,
            dossie: {
              ok: false,
              emAndamentoSegundoPlano: false,
              resumoExecutivo: `A pesquisa foi interrompida após novas tentativas (${msg}).`,
              casos: [],
              oportunidadesRelacionadas: [],
              proximaAcaoAutomatica: PROXIMA_ACAO_NENHUMA
            },
            promptOriginal: trabalho.escopo.promptOriginal
          }).catch(() => undefined);
        }
      }
      return true;
    } finally {
      ocupado = false;
    }
  });

  function iniciarWorker() {
    void repo.encerrarPedidosAntigosPorReinicio();
    const timer = setInterval(() => {
      void processarProximoTrabalho();
    }, deps.intervaloWorkerMs ?? 8_000);
    timer.unref();
    return { parar: () => clearInterval(timer) };
  }

  return {
    repositorio: repo,
    construirDepsPesquisador: (contaId: string) => construirDepsPesquisador(deps, contaId),
    registrarPassoAtivo,
    consultarAndamentoConta,
    cancelarPesquisaAtiva,
    registrarPromessaOverflow,
    processarProximoTrabalho,
    iniciarWorker,
    enfileirarInvestigacao: async (entrada: {
      contaId: string;
      gatilho: GatilhoInvestigacao;
      telefoneContratante?: string | null;
      remoteJidPaciente?: string | null;
      nomeBusca?: string | null;
      dias?: number;
      promptOriginal?: string | null;
    }) => {
      if (entrada.gatilho === 'rotina_agendada') {
        if (ativosPorConta.has(entrada.contaId) || await repo.possuiInvestigacaoAtivaConta(entrada.contaId)) {
          return 'ignorado_ja_ativo';
        }
      }
      return repo.enfileirar({
        contaId: entrada.contaId,
        gatilho: entrada.gatilho,
        escopo: {
          telefoneContratante: entrada.telefoneContratante ?? null,
          remoteJidPaciente: entrada.remoteJidPaciente ?? null,
          nomeBusca: entrada.nomeBusca ?? null,
          dias: entrada.dias,
          promptOriginal: entrada.promptOriginal ?? null
        }
      });
    }
  };
}
