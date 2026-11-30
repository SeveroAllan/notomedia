/**
 * Worker durável que acorda o Agente Orquestrador quando uma ação planejada em
 * `public.noto_acoes_agendadas` atinge seu horário, executa a checagem ou
 * follow-up autônomo e conclui/reagenda até o objetivo ser fechado.
 */

import type pg from 'pg';
import type { Model } from '@openai/agents';
import type { ContextoMemoriaAgente } from './memoria/memoria-repositorio.js';
import type { MemoriaNucleoPrompt } from './memoria/blocos-memoria-config.js';
import { lerEstadoConversa } from './estado-conversa.js';
import { responderAgente, type DependenciasAgente, type ProfissionalAgente } from './agente.js';
import type { DependenciasOnboardingAutonomo } from './ferramentas-onboarding-autonomo.js';
import {
  adaptarTextoAoTratamento,
  analisarEmocaoMensagem
} from './regras/analisar-emocao-mensagem.js';
import { humanizarSaidaWhatsApp } from './humanizar-saida-whatsapp.js';
import { simplificarFalhaFinal } from './regras/simplificar-falha-final.js';
import {
  PostgresAcoesAgendadasRepositorio,
  type AcaoAgendadaRegistro
} from './acoes-agendadas-repositorio.js';
import { ehEstadoAssuntoEncerrado, MAX_FOLLOWUPS_ASSUNTO } from './memoria/assuntos-conversa-regras.js';
import { PostgresAssuntosConversaRepositorio } from './memoria/assuntos-conversa-repositorio.js';
import type { PortaObservabilidade } from './regras/observabilidade-harness.js';

export const TOKEN_SILENCIO_SEM_NOVIDADE = '[[SILENCIO_SEM_NOVIDADE]]';

export interface WorkerAcoesAgendadasDeps {
  readonly pool: Pick<pg.Pool, 'query'>;
  readonly painelUrl: string;
  readonly apiKey?: string;
  readonly modeloNome?: string;
  readonly modeloTeste?: Model;
  readonly consultarStatusAgendas: DependenciasAgente['consultarStatus'];
  readonly carregarContextoMemoria: (contaId: string) => Promise<ContextoMemoriaAgente | null>;
  readonly carregarMemoriaNucleo: (contaId: string) => Promise<MemoriaNucleoPrompt | null>;
  readonly criarOnboardingAutonomo: (contaId: string, telefone: string) => DependenciasOnboardingAutonomo;
  readonly enviarWhatsappContratante: (contaId: string, telefone: string, texto: string) => Promise<boolean>;
  readonly registrarMensagemSaida: (contaId: string, texto: string) => Promise<void>;
  readonly aoEventoObservabilidade?: PortaObservabilidade;
  readonly intervaloMs?: number;
}

export function limparRespostaAcaoAgendada(texto: string): { silencio: boolean; textoLimpo: string } {
  if (texto.includes(TOKEN_SILENCIO_SEM_NOVIDADE)) {
    const restante = texto.replace(/\[\[SILENCIO_SEM_NOVIDADE\]\]/g, '').trim();
    return { silencio: !restante, textoLimpo: restante };
  }
  return { silencio: false, textoLimpo: texto.trim() };
}

export function criarWorkerAcoesAgendadas(deps: WorkerAcoesAgendadasDeps) {
  const repo = new PostgresAcoesAgendadasRepositorio(deps.pool);
  let ocupado = false;

  async function resolverTelefoneContratante(acao: AcaoAgendadaRegistro): Promise<string | null> {
    if (acao.telefoneContratante) return acao.telefoneContratante;
    const { rows } = await deps.pool.query(
      `select telefone
         from public.usuarios
        where conta_id = $1 and ativo = true and telefone is not null
        order by criado_em asc
        limit 1`,
      [acao.contaId]
    ).catch(() => ({ rows: [] as Array<{ telefone?: string }> }));
    return rows[0]?.telefone ? String(rows[0].telefone) : null;
  }

  async function processarAcaoReservada(acao: AcaoAgendadaRegistro): Promise<'concluida' | 'reagendada' | 'falhou'> {
    if (!deps.apiKey && !deps.modeloTeste) {
      return repo.concluirOuReagendar(acao, { erro: 'OPENAI_API_KEY_AUSENTE' });
    }
    const telefone = await resolverTelefoneContratante(acao);
    if (!telefone) {
      return repo.concluirOuReagendar(acao, { concluirDefinitivo: true });
    }

    const assuntosRepo = new PostgresAssuntosConversaRepositorio(deps.pool);
    const [medRes, estadoConversa, memoriaCarregada, memoriaNucleo, agendamentosAtivos, assuntosConversa] = await Promise.all([
      deps.pool.query(
        'select id, nome_completo from public.medicos where conta_id = $1 order by criado_em asc limit 20',
        [acao.contaId]
      ).catch(() => ({ rows: [] as Array<{ id: string; nome_completo: string }> })),
      lerEstadoConversa(deps.pool, acao.contaId).catch(() => undefined),
      deps.carregarContextoMemoria(acao.contaId).catch(() => null),
      deps.carregarMemoriaNucleo(acao.contaId).catch(() => null),
      repo.listarPendentesConta(acao.contaId, 10),
      assuntosRepo.listarPorConta(acao.contaId, 20).catch(() => [])
    ]);

    if (acao.motivo === 'followup_assunto_aberto' && acao.alvo) {
      const alvoNorm = acao.alvo.trim().toLowerCase();
      const assunto = assuntosConversa.find(a => a.assuntoChave === alvoNorm);
      const bloqueado = !assunto
        || ehEstadoAssuntoEncerrado(assunto.estado)
        || assunto.followUpsEnviados >= MAX_FOLLOWUPS_ASSUNTO;
      if (bloqueado) {
        return repo.concluirOuReagendar(acao, { concluirDefinitivo: true });
      }
    }

    const profissionais: ProfissionalAgente[] = (medRes.rows as Array<{ id: string; nome_completo: string }>).map(r => ({
      id: String(r.id),
      nome: String(r.nome_completo)
    }));
    const contextoTurnos = memoriaCarregada?.turnosCurtoPrazo ?? [];
    const ultimaFalaMedico = [...contextoTurnos].reverse().find(l => l.startsWith('Médico: '))?.slice(8).trim() ?? '';
    const leituraEmocional = analisarEmocaoMensagem(ultimaFalaMedico, contextoTurnos);

    const instrucaoTurno = acao.requerContato
      ? `Retorno automático programado (${acao.motivo}${acao.alvo ? ` — alvo: ${acao.alvo}` : ''}). Objetivo: ${acao.objetivo}. Confira o estado atual primeiro com as ferramentas certas; se já estiver resolvido, cancele ou atualize e responda só se ainda precisar algo do contratante. Nunca cite número de tentativa nem falhas intermediárias.`
      : `Verificação silenciosa programada em segundo plano (${acao.motivo}${acao.alvo ? ` — alvo: ${acao.alvo}` : ''}). Objetivo: ${acao.objetivo}. Verifique pelos sistemas/subagentes primeiro. Nunca narre tentativas ou falhas parciais; se ainda não concluiu ou nada mudou dentro do ciclo, responda exatamente ${TOKEN_SILENCIO_SEM_NOVIDADE}.`;

    const inicioAcao = Date.now();
    const traceJob = `ag-${acao.id.slice(0, 8)}`;
    deps.aoEventoObservabilidade?.({
      traceId: traceJob,
      tag: 'JOB',
      status: 'processando',
      titulo: `Ação agendada (${acao.motivo} ${acao.execucoes + 1}/${acao.maxExecucoes})`,
      detalhe: acao.objetivo.slice(0, 200),
      telefone
    });

    try {
      const bruto = await responderAgente(
        {
          texto: instrucaoTurno,
          profissionais,
          semConta: false,
          painelUrl: deps.painelUrl,
          contexto: contextoTurnos,
          ...(memoriaNucleo ? { memoriaNucleo } : {}),
          ...(assuntosConversa.length ? { assuntosConversa } : {}),
          estadoConversa,
          leituraEmocional,
          acaoAgendadaRecebida: {
            id: acao.id,
            tipo: acao.tipo,
            motivo: acao.motivo,
            objetivo: acao.objetivo,
            alvo: acao.alvo,
            execucaoAtual: acao.execucoes + 1,
            maxExecucoes: acao.maxExecucoes,
            requerContato: acao.requerContato,
            condicaoParada: acao.condicaoParada,
            oportunidades: acao.oportunidades
          },
          agendamentosAtivos,
          ...(memoriaCarregada?.ultimaInteracaoEm ? { ultimaInteracaoIso: memoriaCarregada.ultimaInteracaoEm } : {})
        },
        {
          apiKey: deps.apiKey,
          modeloNome: deps.modeloNome,
          ...(deps.modeloTeste ? { modeloTeste: deps.modeloTeste } : {}),
          consultarStatus: () => deps.consultarStatusAgendas(acao.contaId),
          aoEventoObservabilidade: ev => deps.aoEventoObservabilidade?.({ ...ev, traceId: traceJob, telefone }),
          onboardingAutonomo: deps.criarOnboardingAutonomo(acao.contaId, telefone)
        }
      );

      const { silencio, textoLimpo } = limparRespostaAcaoAgendada(bruto);
      if (silencio || !textoLimpo) {
        deps.aoEventoObservabilidade?.({
          traceId: traceJob,
          tag: 'JOB',
          status: 'concluido',
          titulo: `Ação agendada silenciada (${acao.motivo})`,
          duracaoMs: Date.now() - inicioAcao,
          telefone
        });
        return repo.concluirOuReagendar(acao, { concluirDefinitivo: false });
      }

      const respostaFinal = adaptarTextoAoTratamento(textoLimpo, leituraEmocional.tratamento);
      const enviado = await deps.enviarWhatsappContratante(acao.contaId, telefone, respostaFinal);
      deps.aoEventoObservabilidade?.({
        traceId: traceJob,
        tag: 'ENVIO',
        status: enviado ? 'concluido' : 'erro',
        titulo: `Retorno agendado ${enviado ? 'enviado' : 'falhou'}`,
        detalhe: respostaFinal.slice(0, 180),
        duracaoMs: Date.now() - inicioAcao,
        telefone
      });
      if (enviado) {
        await deps.registrarMensagemSaida(acao.contaId, respostaFinal).catch(() => undefined);
        if (acao.motivo === 'followup_assunto_aberto' && acao.alvo) {
          await assuntosRepo.registrarFollowUpEnviado(acao.contaId, acao.alvo.trim().toLowerCase()).catch(() => undefined);
        }
      }
      return repo.concluirOuReagendar(acao, { concluirDefinitivo: false });
    } catch (err) {
      const erro = err instanceof Error ? err.message : 'FALHA_EXECUCAO_ACAO_AGENDADA';
      deps.aoEventoObservabilidade?.({
        traceId: traceJob,
        tag: 'JOB',
        status: 'erro',
        titulo: `Erro em ação agendada (${acao.motivo})`,
        detalhe: erro,
        duracaoMs: Date.now() - inicioAcao,
        telefone
      });
      if (acao.execucoes + 1 >= acao.maxExecucoes) {
        const avisoFinal = adaptarTextoAoTratamento(
          humanizarSaidaWhatsApp(simplificarFalhaFinal('', true)),
          leituraEmocional.tratamento
        );
        const enviadoFinal = await deps.enviarWhatsappContratante(acao.contaId, telefone, avisoFinal).catch(() => false);
        if (enviadoFinal) {
          await deps.registrarMensagemSaida(acao.contaId, avisoFinal).catch(() => undefined);
        }
      }
      return repo.concluirOuReagendar(acao, { erro });
    }
  }

  async function processarProxima(): Promise<boolean> {
    if (ocupado) return false;
    ocupado = true;
    try {
      const acao = await repo.reservarProximaVencida();
      if (!acao) return false;
      await processarAcaoReservada(acao);
      return true;
    } finally {
      ocupado = false;
    }
  }

  function iniciarWorker() {
    const timer = setInterval(() => {
      void processarProxima();
    }, deps.intervaloMs ?? 15_000);
    timer.unref();
    return { parar: () => clearInterval(timer) };
  }

  return { repositorio: repo, processarProxima, processarAcaoReservada, iniciarWorker };
}
