/**
 * Encapsula os subagentes read-only (`pesquisador_whatsapp` e `pesquisador_agenda`)
 * como ferramentas do Orquestrador no `@openai/agents`. Inclui proteção contra
 * estouro de tempo no webhook (~24s): se a varredura demorar mais, entrega a
 * promessa em segundo plano ao loop durável para acordar o Orquestrador ao fim.
 */

import { OpenAIProvider, Runner, tool, type Model } from '@openai/agents';
import OpenAI from 'openai';
import { z } from 'zod';
import {
  DossiePesquisaAgendaSchema,
  DossiePesquisaPacienteSchema,
  DossiePesquisaWhatsappSchema,
  PROXIMA_ACAO_NENHUMA,
  type DossiePesquisaAgenda,
  type DossiePesquisaWhatsapp,
  type OportunidadeRelacionada,
  type ProximaAcaoAutomatica
} from './subagentes/contratos-pesquisa.js';
import { sanitizarDossieEphemeroWweb } from '../whatsapp-web/regras/higienizar-leitura-wweb.js';
import {
  criarSubagentePesquisadorWhatsapp,
  type PesquisadorWhatsappDeps
} from './subagentes/pesquisador-whatsapp.js';
import {
  criarSubagentePesquisadorAgenda,
  type PesquisadorAgendaDeps
} from './subagentes/pesquisador-agenda.js';
import type { CodigoFerramenta, FerramentaNoto } from './diagnostico.js';
import {
  avaliarCompletudeDossie,
  type CompletudePesquisa
} from './regras/validar-completude-pesquisa.js';
import {
  construirResultadoInvestigacaoAgenda,
  construirResultadoInvestigacaoWhatsapp
} from './regras/resultado-investigacao.js';
import {
  extrairDataIsoCurta,
  lerBooleanoFlexivel,
  limparCercaJsonMarkdown,
  schemaBooleanoTool
} from './regras/schemas-ferramentas-flexiveis.js';
import { instrumentar } from './harness-eventos.js';

export interface DependenciasPesquisaSubagentes {
  readonly habilitarSubagentesPesquisa?: boolean;
  readonly apiKeyPesquisa?: string;
  readonly modeloPesquisador?: string | Model;
  readonly pesquisadorWhatsappDeps?: PesquisadorWhatsappDeps;
  readonly pesquisadorAgendaDeps?: PesquisadorAgendaDeps;
  readonly timeoutSincronoPesquisaMs?: number;
  readonly timeoutTotalPesquisaMs?: number;
  readonly aoProgresso?: (texto: string) => Promise<void> | void;
  readonly aoIniciarBackground?: () => void;
  readonly aoCompletudePesquisa?: (completude: CompletudePesquisa) => void;
  readonly aoRegistrarDossieOperacional?: (dossie: DossiePesquisaWhatsapp) => Promise<void> | void;
  readonly cancelarPesquisaEmAndamento?: (motivo?: string) => Promise<boolean> | boolean;
  readonly consultarPesquisaEmAndamento?: () => Promise<{
    emAndamento: boolean;
    iniciadoHaSeg?: number;
    ultimoPasso?: string | null;
    conversasAbertas?: number;
  } | null> | {
    emAndamento: boolean;
    iniciadoHaSeg?: number;
    ultimoPasso?: string | null;
    conversasAbertas?: number;
  } | null;
  readonly aoContinuarPesquisaBackground?: (entrada: {
    promptPesquisa: string;
    promessa: Promise<DossiePesquisaWhatsapp>;
    abortController?: AbortController;
  }) => Promise<void> | void;
  readonly aoDetectarProximaAcaoAutomatica?: (entrada: {
    origem: 'pesquisador_whatsapp' | 'pesquisador_agenda';
    proximaAcao: ProximaAcaoAutomatica;
    oportunidades: readonly OportunidadeRelacionada[];
  }) => Promise<void> | void;
}

function criarRunnerPesquisa(apiKey?: string, temModeloObjeto?: boolean): Runner {
  if (temModeloObjeto || !apiKey) {
    return new Runner({ tracingDisabled: true, traceIncludeSensitiveData: false, workflowName: 'Noto Pesquisa' });
  }
  const baseUrlCustom = process.env['NOTO_LLM_BASE_URL']?.trim();
  const apiKeyEfetiva = baseUrlCustom
    ? (process.env['NOTO_PESQUISA_API_KEY']?.trim() || process.env['NOTO_LLM_API_KEY']?.trim() || apiKey)
    : apiKey;
  return new Runner({
    modelProvider: new OpenAIProvider({
      openAIClient: new OpenAI({
        apiKey: apiKeyEfetiva,
        ...(baseUrlCustom ? { baseURL: baseUrlCustom } : {}),
        maxRetries: /groq\.com/i.test(baseUrlCustom ?? '') ? 3 : 1
      }),
      useResponses: !baseUrlCustom
    }),
    tracingDisabled: true,
    traceIncludeSensitiveData: false,
    workflowName: 'Noto Pesquisa'
  });
}

function resumirErroDossie(motivo: string): DossiePesquisaWhatsapp {
  return {
    ok: false,
    emAndamentoSegundoPlano: false,
    resumoExecutivo: motivo,
    casos: [],
    oportunidadesRelacionadas: [],
    proximaAcaoAutomatica: PROXIMA_ACAO_NENHUMA
  };
}

function normalizarObjetoWhatsapp(bruto: Record<string, unknown>): Record<string, unknown> {
  return {
    ...bruto,
    printsCapturados: Array.isArray(bruto['printsCapturados']) ? bruto['printsCapturados'] : [],
    oportunidadesRelacionadas: Array.isArray(bruto['oportunidadesRelacionadas']) ? bruto['oportunidadesRelacionadas'] : [],
    proximaAcaoAutomatica: bruto['proximaAcaoAutomatica'] && typeof bruto['proximaAcaoAutomatica'] === 'object'
      ? bruto['proximaAcaoAutomatica']
      : PROXIMA_ACAO_NENHUMA
  };
}

function recuperarDossieFlexivel(obj: Record<string, unknown>): DossiePesquisaWhatsapp | null {
  const resumoBase = typeof obj['resumoExecutivo'] === 'string' ? obj['resumoExecutivo'].trim() : '';
  const casosBrutos = Array.isArray(obj['casos']) ? obj['casos'] : [];
  const casosValidos = casosBrutos
    .map(c => DossiePesquisaPacienteSchema.safeParse(c))
    .filter(r => r.success)
    .map(r => r.data);
  const extrasInvalidos = casosBrutos.length > casosValidos.length
    ? `\nDados levantados: ${JSON.stringify(casosBrutos).slice(0, 4000)}`
    : '';
  const resumoFinal = `${resumoBase}${extrasInvalidos}`.trim();
  if (!resumoFinal && casosValidos.length === 0) return null;
  return {
    ok: obj['ok'] !== false,
    emAndamentoSegundoPlano: Boolean(obj['emAndamentoSegundoPlano']),
    resumoExecutivo: resumoFinal || 'Leitura concluída.',
    casos: casosValidos,
    printsCapturados: [],
    oportunidadesRelacionadas: [],
    proximaAcaoAutomatica: PROXIMA_ACAO_NENHUMA
  };
}

function parseDossieWhatsapp(bruto: unknown): DossiePesquisaWhatsapp {
  if (bruto && typeof bruto === 'object' && !Array.isArray(bruto)) {
    const parsed = DossiePesquisaWhatsappSchema.safeParse(bruto);
    if (parsed.success) return parsed.data;
    const compat = DossiePesquisaWhatsappSchema.safeParse(normalizarObjetoWhatsapp(bruto as Record<string, unknown>));
    if (compat.success) return compat.data;
    const flex = recuperarDossieFlexivel(bruto as Record<string, unknown>);
    if (flex) return flex;
  }
  if (typeof bruto === 'string') {
    const textoLimpo = bruto.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
    try {
      const obj = JSON.parse(limparCercaJsonMarkdown(textoLimpo)) as unknown;
      if (obj && typeof obj === 'object' && !Array.isArray(obj)) {
        const parsed = DossiePesquisaWhatsappSchema.safeParse(obj);
        if (parsed.success) return parsed.data;
        const compat = DossiePesquisaWhatsappSchema.safeParse(normalizarObjetoWhatsapp(obj as Record<string, unknown>));
        if (compat.success) return compat.data;
        const flex = recuperarDossieFlexivel(obj as Record<string, unknown>);
        if (flex) return flex;
      }
    } catch { /* fallback textual abaixo */ }
    if (textoLimpo.length >= 8) {
      return {
        ok: true,
        emAndamentoSegundoPlano: false,
        resumoExecutivo: textoLimpo.slice(0, 2800),
        casos: [],
        printsCapturados: [],
        oportunidadesRelacionadas: [],
        proximaAcaoAutomatica: PROXIMA_ACAO_NENHUMA
      };
    }
  }
  return resumirErroDossie('Não foi possível estruturar o dossiê da pesquisa de WhatsApp.');
}

function parseDossieAgenda(bruto: unknown): DossiePesquisaAgenda {
  const tentar = (obj: unknown): DossiePesquisaAgenda | null => {
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return null;
    const parsed = DossiePesquisaAgendaSchema.safeParse(obj);
    if (parsed.success) return parsed.data;
    const rec = obj as Record<string, unknown>;
    const compat = DossiePesquisaAgendaSchema.safeParse({
      ...rec,
      oportunidadesRelacionadas: Array.isArray(rec['oportunidadesRelacionadas']) ? rec['oportunidadesRelacionadas'] : [],
      proximaAcaoAutomatica: rec['proximaAcaoAutomatica'] && typeof rec['proximaAcaoAutomatica'] === 'object'
        ? rec['proximaAcaoAutomatica']
        : PROXIMA_ACAO_NENHUMA
    });
    return compat.success ? compat.data : null;
  };
  if (typeof bruto === 'string') {
    try {
      const parsedJson = tentar(JSON.parse(limparCercaJsonMarkdown(bruto)));
      if (parsedJson) return parsedJson;
    } catch { /* fallback abaixo */ }
  }
  const parsedObj = tentar(bruto);
  if (parsedObj) return parsedObj;
  return {
    ok: false,
    agendaConectada: false,
    usaAgendaFisica: false,
    provedor: null,
    atendimentos: [],
    observacao: 'Leitura estruturada de agenda indisponível no momento.',
    oportunidadesRelacionadas: [],
    proximaAcaoAutomatica: PROXIMA_ACAO_NENHUMA
  };
}

const executarSubagentePesquisadorWhatsappImpl = instrumentar(
  'tools-pesquisa-prints',
  async function executarSubagenteWhatsappBase(
    deps: PesquisadorWhatsappDeps & {
      apiKey?: string;
      signal?: AbortSignal;
      timeoutTotalMs?: number;
    },
    objetivo: string
  ): Promise<DossiePesquisaWhatsapp> {
  const resolvido = deps.resolverModoCanal ? await deps.resolverModoCanal() : undefined;
  const passosExecutados: string[] = [];
  const conversasAbertas: string[] = [];
  const printsCapturadosNaExecucao: Array<{ printId: string; legenda: string }> = [];
  const depsBase: PesquisadorWhatsappDeps & { apiKey?: string } = resolvido
    ? { ...deps, ...resolvido, modelo: deps.modelo, apiKey: deps.apiKey }
    : deps;
  const depsEfetivo: PesquisadorWhatsappDeps & { apiKey?: string } = {
    ...depsBase,
    aoCapturarPrint: print => {
      if (!printsCapturadosNaExecucao.some(p => p.printId === print.printId)) {
        printsCapturadosNaExecucao.push(print);
      }
      depsBase.aoCapturarPrint?.(print);
    },
    aoProgresso: async texto => {
      const limpo = texto.trim();
      if (limpo) {
        if (passosExecutados.length < 160) passosExecutados.push(limpo);
        const m = /^Abri a conversa de (.+?) pra /.exec(limpo);
        if (m?.[1] && !conversasAbertas.includes(m[1])) conversasAbertas.push(m[1]);
      }
      await deps.aoProgresso?.(texto);
    }
  };
  const agente = criarSubagentePesquisadorWhatsapp(depsEfetivo);
  const runner = criarRunnerPesquisa(depsEfetivo.apiKey, typeof depsEfetivo.modelo === 'object' && depsEfetivo.modelo !== null);
  const maxTurns = depsEfetivo.navegadorWhatsappWeb ? 36 : 20;
  const timeoutTotalMs = deps.timeoutTotalMs
    ?? (depsEfetivo.navegadorWhatsappWeb ? 210_000 : (process.env['NOTO_LLM_BASE_URL']?.trim() ? 210_000 : 120_000));

  const rodarTentativa = async (prompt: string, limiteMs: number, turnos: number): Promise<{ ok: true; dossie: DossiePesquisaWhatsapp } | { ok: false; canceladaPeloUsuario: boolean }> => {
    const abortLocal = new AbortController();
    let canceladaPeloUsuario = false;
    const aoAbortarExterno = () => {
      canceladaPeloUsuario = true;
      abortLocal.abort(deps.signal?.reason ?? 'CANCELADO');
    };
    if (deps.signal) {
      if (deps.signal.aborted) {
        canceladaPeloUsuario = true;
        abortLocal.abort(deps.signal.reason);
      } else {
        deps.signal.addEventListener('abort', aoAbortarExterno, { once: true });
      }
    }
    const timerLimite = setTimeout(() => abortLocal.abort('TIMEOUT_PESQUISA'), limiteMs);
    timerLimite.unref?.();
    try {
      const res = await runner.run(agente, prompt, { maxTurns: turnos, signal: abortLocal.signal });
      const dossieBruto = parseDossieWhatsapp(res.finalOutput);
      const printsFinais = [...(dossieBruto.printsCapturados ?? [])];
      for (const p of printsCapturadosNaExecucao) {
        if (!printsFinais.some(x => x.printId === p.printId)) printsFinais.push(p);
      }
      const dossieComPrints: DossiePesquisaWhatsapp = { ...dossieBruto, printsCapturados: printsFinais };
      return { ok: true, dossie: depsEfetivo.navegadorWhatsappWeb ? sanitizarDossieEphemeroWweb(dossieComPrints) : dossieComPrints };
    } catch {
      return { ok: false, canceladaPeloUsuario };
    } finally {
      clearTimeout(timerLimite);
      deps.signal?.removeEventListener('abort', aoAbortarExterno);
    }
  };

  const primeira = await rodarTentativa(objetivo, timeoutTotalMs, maxTurns);
  if (primeira.ok) return primeira.dossie;

  // Auto-ajuste: se falhou ou demorou demais sem cancelar pelo usuário e sem capturar nada ainda,
  // tenta 1 recuperação rápida e cirúrgica antes de encerrar.
  if (!primeira.canceladaPeloUsuario && printsCapturadosNaExecucao.length === 0 && depsEfetivo.navegadorWhatsappWeb) {
    const objetivoCirurgico = `${objetivo}\n\n[AJUSTE INTERNO]: A tentativa anterior travou ou abriu passos demais. Seja direto e econômico: abra apenas a conversa pedida (com diasHistorico=1 se for print/perfil, ou ateDataAlvoIso se for data antiga), capture o print ou leia o essencial em no máximo 4 ações e devolva o dossiê imediatamente.`;
    const segunda = await rodarTentativa(objetivoCirurgico, Math.min(55_000, timeoutTotalMs), 10);
    if (segunda.ok) return segunda.dossie;
  }

  const temPrints = printsCapturadosNaExecucao.length > 0;
  const resumoSeguro = temPrints
    ? `Capturei ${printsCapturadosNaExecucao.length} print(s) da conversa${conversasAbertas.length ? ` (${conversasAbertas.slice(-3).join(', ')})` : ''}.`
    : conversasAbertas.length > 0
      ? `Consegui abrir ${conversasAbertas.slice(-4).join(', ')}, mas não deu para carregar tudo agora.`
      : depsEfetivo.navegadorWhatsappWeb
        ? 'Não consegui carregar essa tela no WhatsApp agora.'
        : 'A leitura das conversas no WhatsApp demorou demais e não fechou a tempo agora.';
    return {
      ok: temPrints,
      emAndamentoSegundoPlano: false,
      resumoExecutivo: resumoSeguro,
      casos: [],
      printsCapturados: printsCapturadosNaExecucao,
      oportunidadesRelacionadas: [],
      proximaAcaoAutomatica: PROXIMA_ACAO_NENHUMA
    };
  },
  { tipo: 'ferramenta', resumirEntrada: (_d, obj) => ({ objetivo: obj.slice(0, 140) }) }
);

export async function executarSubagentePesquisadorWhatsapp(
  deps: Parameters<typeof executarSubagentePesquisadorWhatsappImpl>[0],
  objetivo: string
): Promise<DossiePesquisaWhatsapp> {
  return executarSubagentePesquisadorWhatsappImpl(deps, objetivo);
}

export function criarFerramentasPesquisaSubagentes(
  deps: DependenciasPesquisaSubagentes,
  registrar: (nome: FerramentaNoto, codigo: CodigoFerramenta, inicio: number) => void
): ReturnType<typeof tool>[] {
  if (!deps.habilitarSubagentesPesquisa) return [];
  const tools: ReturnType<typeof tool>[] = [];
  let pesquisaEmBackgroundNoTurno = false;

  if (deps.pesquisadorWhatsappDeps) {
    tools.push(tool({
      name: 'pesquisar_contexto_whatsapp',
      description: 'Delega ao operário do WhatsApp (somente leitura) para abrir conversas, perfil, comprovantes (imagem/PDF, mesmo expirados), pagador terceiro, acordos de valor, CPF/dados e notas emitidas no ADN.',
      parameters: z.object({
        modo: z.enum(['paciente_especifico', 'varredura_geral', 'print_ou_perfil']).nullable().optional().describe('Ordem estruturada: paciente_especifico (1 paciente), varredura_geral (período/todos) ou print_ou_perfil (captura rápida).'),
        pacienteAlvo: z.string().max(160).nullable().optional().describe('Nome/telefone quando modo="paciente_especifico" ou "print_ou_perfil"; null em varredura_geral.'),
        dataInicioIso: z.string().nullable().optional().describe('Data inicial YYYY-MM-DD do período pedido, ou null.'),
        objetivo: z.string().min(4).max(800).describe('Ordem objetiva do que levantar no WhatsApp/ADN.'),
        ateDataCorteIso: z.string().nullable().optional().describe('Passe SEMPRE null em operação normal; só YYYY-MM-DD em simulação cega.'),
        forcarNovaBusca: schemaBooleanoTool().optional().describe('true em pedido de print ou foco imediato num paciente; senão null ou false.')
      }),
      async execute({ modo, pacienteAlvo, dataInicioIso, objetivo, ateDataCorteIso: corteBruto, forcarNovaBusca: forcarBruto }) {
        const ateDataCorteIso = extrairDataIsoCurta(corteBruto);
        const dataIniNorm = extrairDataIsoCurta(dataInicioIso);
        const forcarNovaBusca = lerBooleanoFlexivel(forcarBruto);
        const ordemEstruturada = modo || pacienteAlvo || dataIniNorm
          ? `[ORDEM ESTRUTURADA: modo=${modo ?? (pacienteAlvo ? 'paciente_especifico' : 'varredura_geral')}${pacienteAlvo ? `, pacienteAlvo="${pacienteAlvo}"` : ''}${dataIniNorm ? `, dataInicioIso="${dataIniNorm}"` : ''}]\n${objetivo}`
          : objetivo;
        const inicio = Date.now();
        if (pesquisaEmBackgroundNoTurno) {
          registrar('pesquisar_contexto_whatsapp', 'PESQUISA_WHATSAPP_CONCLUIDA', inicio);
          const dossieEmBg: DossiePesquisaWhatsapp = {
            ok: true,
            emAndamentoSegundoPlano: true,
            resumoExecutivo: 'Já existe uma pesquisa completa em andamento em segundo plano neste turno. Não faça outra busca agora nem pergunte datas ao usuário; aguarde o resultado.',
            casos: [],
            printsCapturados: [],
            oportunidadesRelacionadas: [],
            proximaAcaoAutomatica: PROXIMA_ACAO_NENHUMA
          };
          return {
            ...dossieEmBg,
            resultadoInvestigacao: construirResultadoInvestigacaoWhatsapp(dossieEmBg, {
              periodoConsultado: { inicio: null, fim: ateDataCorteIso ?? null },
              emAndamentoSegundoPlano: true
            })
          };
        }
        const andamentoAtivo = await deps.consultarPesquisaEmAndamento?.();
        const pedidoDePrintOuFoco = /\b(?:print|captura|screenshot|foto\s+da\s+tela|perfil\s+d[oa])\b/i.test(objetivo);
        const deveSubstituirAtiva = Boolean(
          andamentoAtivo?.emAndamento &&
          deps.cancelarPesquisaEmAndamento &&
          (forcarNovaBusca || pedidoDePrintOuFoco || (andamentoAtivo.iniciadoHaSeg ?? 0) >= 45)
        );
        if (deveSubstituirAtiva) {
          await Promise.resolve(deps.cancelarPesquisaEmAndamento!('SUBSTITUIDA_POR_NOVO_PEDIDO')).catch(() => false);
        } else if (andamentoAtivo?.emAndamento) {
          registrar('pesquisar_contexto_whatsapp', 'PESQUISA_WHATSAPP_CONCLUIDA', inicio);
          const haSeg = andamentoAtivo.iniciadoHaSeg ?? 0;
          const abertas = andamentoAtivo.conversasAbertas
            ? `${andamentoAtivo.conversasAbertas} conversa(s) aberta(s) até agora`
            : 'leitura em execução';
          const passo = andamentoAtivo.ultimoPasso ? ` Último passo: ${andamentoAtivo.ultimoPasso}` : '';
          const dossieAtivo: DossiePesquisaWhatsapp = {
            ok: true,
            emAndamentoSegundoPlano: true,
            resumoExecutivo: `Já existe uma varredura em execução em segundo plano há ${haSeg}s (${abertas}).${passo} Só responda se o contratante perguntou; se ele mudou o pedido ou pediu um print específico, chame novamente com forcarNovaBusca=true.`,
            casos: [],
            printsCapturados: [],
            oportunidadesRelacionadas: [],
            proximaAcaoAutomatica: PROXIMA_ACAO_NENHUMA
          };
          return {
            ...dossieAtivo,
            resultadoInvestigacao: construirResultadoInvestigacaoWhatsapp(dossieAtivo, {
              periodoConsultado: { inicio: null, fim: ateDataCorteIso ?? null },
              emAndamentoSegundoPlano: true
            })
          };
        }
        try {
          const abortController = new AbortController();
          const promessa = executarSubagentePesquisadorWhatsapp(
            {
              ...deps.pesquisadorWhatsappDeps!,
              ...(ateDataCorteIso ? { ateDataCorteIso } : {}),
              signal: abortController.signal,
              ...(deps.timeoutTotalPesquisaMs ? { timeoutTotalMs: deps.timeoutTotalPesquisaMs } : {}),
              aoProgresso: async msg => {
                await deps.aoProgresso?.(msg);
                if (deps.pesquisadorWhatsappDeps?.aoProgresso && deps.pesquisadorWhatsappDeps.aoProgresso !== deps.aoProgresso) {
                  await deps.pesquisadorWhatsappDeps.aoProgresso(msg);
                }
              },
              modelo: deps.modeloPesquisador ?? deps.pesquisadorWhatsappDeps!.modelo,
              apiKey: deps.apiKeyPesquisa
            },
            ordemEstruturada
          );
          const esperaMs = deps.timeoutSincronoPesquisaMs ?? 45_000;
          if (!deps.aoContinuarPesquisaBackground) {
            const dossie = await promessa;
            const av = avaliarCompletudeDossie(dossie, { interrompida: !dossie.ok });
            const resultadoInvestigacao = construirResultadoInvestigacaoWhatsapp(dossie, {
              periodoConsultado: { inicio: null, fim: ateDataCorteIso ?? null },
              interrompidaPorErro: !dossie.ok
            });
            deps.aoCompletudePesquisa?.(av.completude);
            void Promise.resolve(deps.aoRegistrarDossieOperacional?.(dossie)).catch(() => undefined);
            if (dossie.proximaAcaoAutomatica.deveAgendar || dossie.oportunidadesRelacionadas.length > 0) {
              await Promise.resolve(deps.aoDetectarProximaAcaoAutomatica?.({
                origem: 'pesquisador_whatsapp',
                proximaAcao: dossie.proximaAcaoAutomatica,
                oportunidades: dossie.oportunidadesRelacionadas
              })).catch(() => undefined);
            }
            registrar('pesquisar_contexto_whatsapp', dossie.ok ? 'PESQUISA_WHATSAPP_CONCLUIDA' : 'FERRAMENTA_INDISPONIVEL', inicio);
            return { ...dossie, completude: av.completude, motivoCompletude: av.motivo, resultadoInvestigacao };
          }

          const limite = Symbol('timeout');
          const corrida = await Promise.race([
            promessa,
            new Promise<typeof limite>(r => {
              const t = setTimeout(() => r(limite), esperaMs);
              t.unref();
            })
          ]);
          if (corrida !== limite) {
            const av = avaliarCompletudeDossie(corrida, { interrompida: !corrida.ok });
            const resultadoInvestigacao = construirResultadoInvestigacaoWhatsapp(corrida, {
              periodoConsultado: { inicio: null, fim: ateDataCorteIso ?? null },
              interrompidaPorErro: !corrida.ok
            });
            deps.aoCompletudePesquisa?.(av.completude);
            void Promise.resolve(deps.aoRegistrarDossieOperacional?.(corrida)).catch(() => undefined);
            if (corrida.proximaAcaoAutomatica.deveAgendar || corrida.oportunidadesRelacionadas.length > 0) {
              await Promise.resolve(deps.aoDetectarProximaAcaoAutomatica?.({
                origem: 'pesquisador_whatsapp',
                proximaAcao: corrida.proximaAcaoAutomatica,
                oportunidades: corrida.oportunidadesRelacionadas
              })).catch(() => undefined);
            }
            registrar('pesquisar_contexto_whatsapp', corrida.ok ? 'PESQUISA_WHATSAPP_CONCLUIDA' : 'FERRAMENTA_INDISPONIVEL', inicio);
            return { ...corrida, completude: av.completude, motivoCompletude: av.motivo, resultadoInvestigacao };
          }

          pesquisaEmBackgroundNoTurno = true;
          deps.aoIniciarBackground?.();
          void deps.aoContinuarPesquisaBackground({ promptPesquisa: objetivo, promessa, abortController });
          registrar('pesquisar_contexto_whatsapp', 'PESQUISA_WHATSAPP_CONCLUIDA', inicio);
          const dossieBackground: DossiePesquisaWhatsapp = {
            ok: true,
            emAndamentoSegundoPlano: true,
            resumoExecutivo: 'Pesquisa completa em andamento em segundo plano; ao concluir, o resultado volta para mim para responder sem suposições.',
            casos: [],
            printsCapturados: [],
            oportunidadesRelacionadas: [],
            proximaAcaoAutomatica: PROXIMA_ACAO_NENHUMA
          };
          return {
            ...dossieBackground,
            resultadoInvestigacao: construirResultadoInvestigacaoWhatsapp(dossieBackground, {
              periodoConsultado: { inicio: null, fim: ateDataCorteIso ?? null },
              emAndamentoSegundoPlano: true
            })
          };
        } catch {
          registrar('pesquisar_contexto_whatsapp', 'FERRAMENTA_INDISPONIVEL', inicio);
          const dossieErro = resumirErroDossie('Falha ao acionar o pesquisador de WhatsApp.');
          return {
            ...dossieErro,
            resultadoInvestigacao: construirResultadoInvestigacaoWhatsapp(dossieErro, {
              periodoConsultado: { inicio: null, fim: ateDataCorteIso ?? null },
              interrompidaPorErro: true,
              motivoInterrupcao: 'FALHA_ACIONAMENTO_WHATSAPP'
            })
          };
        }
      }
    }));
  }

  if (deps.pesquisadorAgendaDeps) {
    tools.push(tool({
      name: 'pesquisar_contexto_agenda',
      description: 'Delega ao operário de Agenda (somente leitura) para listar atendimentos, valores e CPFs na agenda digital conectada.',
      parameters: z.object({
        objetivo: z.string().min(4).max(600).describe('Período YYYY-MM-DD, paciente ou pedido amplo (ex.: "últimos 30 dias").'),
        ateDataCorteIso: z.string().nullable().optional().describe('Passe SEMPRE null em operação normal; só YYYY-MM-DD em simulação cega.')
      }),
      async execute({ objetivo, ateDataCorteIso: corteBruto }) {
        const ateDataCorteIso = extrairDataIsoCurta(corteBruto);
        const inicio = Date.now();
        if (pesquisaEmBackgroundNoTurno) {
          registrar('pesquisar_contexto_agenda', 'PESQUISA_AGENDA_CONCLUIDA', inicio);
          const dossieBgAgenda = {
            ...parseDossieAgenda(null),
            ok: true,
            resumoExecutivo: 'A pesquisa principal já está em segundo plano; aguarde o resultado dela antes de pedir dados ao usuário.'
          };
          return {
            ...dossieBgAgenda,
            resultadoInvestigacao: construirResultadoInvestigacaoAgenda(dossieBgAgenda, {
              periodoConsultado: { inicio: null, fim: ateDataCorteIso ?? null },
              emAndamentoSegundoPlano: true
            })
          };
        }
        try {
          const estadoConta = await deps.pesquisadorAgendaDeps!.consultarEstadoConta?.().catch(() => null);
          if (estadoConta && (estadoConta.agenda.provedor === 'agenda_fisica' || !estadoConta.agenda.conectada)) {
            const usaAgendaFisica = estadoConta.agenda.provedor === 'agenda_fisica';
            const dossieSemAgenda: DossiePesquisaAgenda = {
              ok: true,
              agendaConectada: false,
              usaAgendaFisica,
              provedor: usaAgendaFisica ? 'agenda_fisica' : estadoConta.agenda.provedor,
              atendimentos: [],
              observacao: usaAgendaFisica
                ? 'Conta configurada apenas com agenda física / WhatsApp (sem agenda digital). Consulte `pesquisar_contexto_whatsapp` para atendimentos, comprovantes e notas.'
                : 'Nenhuma agenda digital conectada nesta conta no momento. Consulte `pesquisar_contexto_whatsapp`.',
              oportunidadesRelacionadas: [],
              proximaAcaoAutomatica: PROXIMA_ACAO_NENHUMA
            };
            registrar('pesquisar_contexto_agenda', 'PESQUISA_AGENDA_CONCLUIDA', inicio);
            return {
              ...dossieSemAgenda,
              resultadoInvestigacao: construirResultadoInvestigacaoAgenda(dossieSemAgenda, {
                periodoConsultado: { inicio: null, fim: ateDataCorteIso ?? null }
              })
            };
          }

          const chavesAtendimentosReais = new Set<string>();
          let leitorAgendaAcionado = false;
          const consultarAgendaReal = deps.pesquisadorAgendaDeps!.consultarAgendaAtendimentos;
          const agente = criarSubagentePesquisadorAgenda({
            ...deps.pesquisadorAgendaDeps!,
            ...(consultarAgendaReal
              ? {
                  consultarAgendaAtendimentos: async filtro => {
                    leitorAgendaAcionado = true;
                    const res = await consultarAgendaReal(filtro);
                    if (res.ok && !res.emAndamento) {
                      for (const a of res.resumo.atendimentos) {
                        const dataCurta = String(a.data ?? '').slice(0, 10);
                        const nomeNorm = String(a.paciente ?? '').trim().toLowerCase();
                        if (a.atendimentoId) chavesAtendimentosReais.add(`id:${a.atendimentoId}`);
                        chavesAtendimentosReais.add(`dp:${dataCurta}|${nomeNorm}`);
                      }
                    }
                    return res;
                  }
                }
              : {}),
            ...(ateDataCorteIso ? { ateDataCorteIso } : {}),
            aoProgresso: deps.aoProgresso ?? deps.pesquisadorAgendaDeps!.aoProgresso,
            modelo: deps.modeloPesquisador ?? deps.pesquisadorAgendaDeps!.modelo
          });
          const runner = criarRunnerPesquisa(deps.apiKeyPesquisa, typeof deps.modeloPesquisador === 'object' && deps.modeloPesquisador !== null);
          const res = await runner.run(agente, objetivo, { maxTurns: 8 });
          const dossieBruto = parseDossieAgenda(res.finalOutput);
          const dossie: DossiePesquisaAgenda = consultarAgendaReal
            ? {
                ...dossieBruto,
                atendimentos: leitorAgendaAcionado
                  ? dossieBruto.atendimentos.filter(a => {
                      const chaveId = a.atendimentoId ? `id:${a.atendimentoId}` : null;
                      const chaveDp = `dp:${a.dataIso.slice(0, 10)}|${a.paciente.trim().toLowerCase()}`;
                      return (chaveId !== null && chavesAtendimentosReais.has(chaveId)) || chavesAtendimentosReais.has(chaveDp);
                    })
                  : []
              }
            : dossieBruto;
          if (dossie.proximaAcaoAutomatica.deveAgendar || dossie.oportunidadesRelacionadas.length > 0) {
            await Promise.resolve(deps.aoDetectarProximaAcaoAutomatica?.({
              origem: 'pesquisador_agenda',
              proximaAcao: dossie.proximaAcaoAutomatica,
              oportunidades: dossie.oportunidadesRelacionadas
            })).catch(() => undefined);
          }
          registrar('pesquisar_contexto_agenda', dossie.ok ? 'PESQUISA_AGENDA_CONCLUIDA' : 'FERRAMENTA_INDISPONIVEL', inicio);
          return {
            ...dossie,
            resultadoInvestigacao: construirResultadoInvestigacaoAgenda(dossie, {
              periodoConsultado: { inicio: null, fim: ateDataCorteIso ?? null },
              interrompidaPorErro: !dossie.ok
            })
          };
        } catch {
          registrar('pesquisar_contexto_agenda', 'FERRAMENTA_INDISPONIVEL', inicio);
          const erroAgenda = parseDossieAgenda(null);
          return {
            ...erroAgenda,
            resultadoInvestigacao: construirResultadoInvestigacaoAgenda(erroAgenda, {
              periodoConsultado: { inicio: null, fim: ateDataCorteIso ?? null },
              interrompidaPorErro: true,
              motivoInterrupcao: 'FALHA_ACIONAMENTO_AGENDA'
            })
          };
        }
      }
    }));
  }

  return tools;
}
