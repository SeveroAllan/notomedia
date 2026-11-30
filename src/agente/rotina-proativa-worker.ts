/**
 * Motor assíncrono de proatividade do Noto:
 * - Pela manhã mapeia os horários agendados do dia das contas com
 *   `revisao_diaria_agenda = true` e agenda verificações 10 minutos após cada
 *   atendimento;
 * - Ao vencer o horário (+10 min), verifica se a consulta foi marcada como
 *   finalizada e prepara/emite automaticamente conforme as preferências;
 * - Em horário comercial faz follow-up gentil de CPFs pedidos a pacientes há >24h.
 */

import type pg from 'pg';
import type { AtendimentoAgendaResumo } from '../agenda/filtrar-atendimentos-agenda.js';
import type { CasoEmissaoRegistro, CasoEmissaoRepositorio } from '../emissao/caso-emissao-repositorio.js';
import { chaveAtendimentoSemNota } from '../emissao/cruzar-comprovante-agenda.js';
import type { ResultadoOperacaoEmissao } from '../emissao/orquestrar-emissao-conta.js';
import { nomeProfissionalValido } from '../conta/validar-dados-emissao.js';
import {
  decidirAcompanhamentoSemAgenda,
  decidirLembretePendenciaOnboarding,
  ESTADOS_CASO_FOLLOWUP_TRAVADO,
  formatarAvisoProativoConsultas,
  formatarFollowupCasoTravado,
  HORA_INICIO_MAPEAMENTO_MANHA_SP,
  HORA_LIMITE_MAPEAMENTO_SP,
  identificarCasosTravados,
  obterRelogioSp,
  planejarHorariosDoDia,
  reagendarSlotNaoFinalizado,
  selecionarSlotsParaVerificarAgora,
  type HorarioConsultaAgenda,
  type ResumoItemProativo,
  type SlotConsultaMonitorado
} from './rotina-proativa-regras.js';
import { instrumentar } from './harness-eventos.js';

export interface MotorRotinaProativaDeps {
  pool: Pick<pg.Pool, 'query'>;
  repositorioCasos: Pick<CasoEmissaoRepositorio, 'listarChavesConsultasComNota' | 'listarAbertosOuRecentes'>;
  lerHorariosDoDia: (contaId: string, diaIso: string, agora: Date) => Promise<HorarioConsultaAgenda[]>;
  lerFinalizadosDoDiaDetalhado: (contaId: string, diaIso: string, agora: Date) => Promise<AtendimentoAgendaResumo[]>;
  prepararEmissaoProativa: (entrada: {
    contaId: string;
    pacienteNome: string;
    dataConsulta: string;
    valorCentavos?: number | null;
    pacienteCpf?: string | null;
    pacienteTelefone?: string | null;
    atendimentoExternoId?: string | null;
    jaDetalhado: true;
    aprovadoAgora: false;
  }) => Promise<ResultadoOperacaoEmissao>;
  retomarProntidaoFiscal?: (contaId: string) => Promise<{
    retomados: number;
    enfileirados: number;
    pacientesEnfileirados: string[];
  }>;
  enviarTextoMedico: (contaId: string, telefone: string, texto: string) => Promise<boolean>;
  /** Acompanhamento periódico (a cada 45 min entre 08h e 20h SP) para contas sem agenda digital conectada. */
  dispararVarreduraSemAgenda?: (contaId: string, telefone: string, opcoes?: { dias: number }) => Promise<void>;
  possuiAgendaDigitalConectada?: (contaId: string) => Promise<boolean>;
  intervaloAcompanhamentoSemAgendaMs?: number;
  intervaloMs?: number;
  agora?: () => Date;
}

interface AgendaMonitoradaConta {
  diaIso: string;
  slots: SlotConsultaMonitorado[];
}

export function criarMotorRotinaProativa(deps: MotorRotinaProativaDeps) {
  const agoraFn = deps.agora ?? (() => new Date());
  const agendaPorConta = new Map<string, AgendaMonitoradaConta>();
  const followupsEnviados = new Set<string>();
  const ultimoLembretePendenciaPorConta = new Map<string, number>();
  const ultimaVarreduraSemAgendaMsPorConta = new Map<string, number>();
  let emExecucao = false;
  let ultimoCheckFollowupMs = 0;

  async function listarContasComRotinaAtiva(): Promise<Array<{ contaId: string; telefone: string }>> {
    const { rows } = await deps.pool.query(
      `select p.conta_id,
              (select u.telefone from public.usuarios u
                where u.conta_id = p.conta_id and u.ativo = true and u.telefone is not null
                order by u.criado_em asc limit 1) as telefone
         from public.conta_preferencias_emissao p
        where p.revisao_diaria_agenda = true`
    ).catch(() => ({ rows: [] as any[] }));
    return rows
      .filter((r: any) => Boolean(r.conta_id && r.telefone))
      .map((r: any) => ({ contaId: String(r.conta_id), telefone: String(r.telefone) }));
  }

  async function processarContaNoCiclo(
    conta: { contaId: string; telefone: string },
    relogio: { diaIso: string; hora: number },
    agora: Date
  ): Promise<void> {
    const agoraMs = agora.getTime();
    let monitor = agendaPorConta.get(conta.contaId);

    // 1. Mapeamento matinal dos horários agendados de hoje (1x por dia após 07h).
    if ((!monitor || monitor.diaIso !== relogio.diaIso) &&
        relogio.hora >= HORA_INICIO_MAPEAMENTO_MANHA_SP &&
        relogio.hora <= HORA_LIMITE_MAPEAMENTO_SP) {
      const [horariosHoje, jaEmitidas] = await Promise.all([
        deps.lerHorariosDoDia(conta.contaId, relogio.diaIso, agora).catch(() => []),
        deps.repositorioCasos.listarChavesConsultasComNota(conta.contaId).catch(() => new Set<string>())
      ]);
      monitor = {
        diaIso: relogio.diaIso,
        slots: planejarHorariosDoDia({
          horariosHoje,
          chavesJaEmitidas: jaEmitidas,
          diaIso: relogio.diaIso,
          agoraMs
        })
      };
      agendaPorConta.set(conta.contaId, monitor);
    }

    if (!monitor || !monitor.slots.length) return;

    // 2. Verifica apenas slots que já passaram de 10 minutos após o atendimento.
    const devidos = selecionarSlotsParaVerificarAgora(monitor.slots, agoraMs);
    if (!devidos.length) return;

    const [finalizadosHoje, jaEmitidas] = await Promise.all([
      deps.lerFinalizadosDoDiaDetalhado(conta.contaId, relogio.diaIso, agora).catch(() => []),
      deps.repositorioCasos.listarChavesConsultasComNota(conta.contaId).catch(() => new Set<string>())
    ]);

    const avisos: ResumoItemProativo[] = [];
    for (const slot of devidos) {
      const chaveNomeDia = chaveAtendimentoSemNota(slot.paciente, relogio.diaIso);
      if (jaEmitidas.has(slot.chave) || jaEmitidas.has(chaveNomeDia)) {
        slot.concluido = true;
        continue;
      }

      const match = finalizadosHoje.find(a =>
        (slot.atendimentoId && a.atendimentoId === slot.atendimentoId)
        || chaveAtendimentoSemNota(a.paciente, a.data.slice(0, 10)) === chaveNomeDia
      );
      if (!match) {
        const atualizado = reagendarSlotNaoFinalizado(slot, agoraMs);
        Object.assign(slot, atualizado);
        continue;
      }

      slot.concluido = true;
      const res = await deps.prepararEmissaoProativa({
        contaId: conta.contaId,
        pacienteNome: match.paciente,
        dataConsulta: relogio.diaIso,
        valorCentavos: match.valorCentavos ?? null,
        pacienteCpf: match.cpf ?? null,
        pacienteTelefone: match.telefone ?? null,
        atendimentoExternoId: match.atendimentoId ?? slot.atendimentoId,
        jaDetalhado: true,
        aprovadoAgora: false
      }).catch(() => null);

      if (res && res.acao !== 'duplicado' && res.acao !== 'erro' && res.acao !== 'cancelada') {
        avisos.push({
          paciente: res.caso?.pacienteNome || match.paciente,
          valorCentavos: res.caso?.valorCentavos ?? match.valorCentavos ?? null,
          acao: res.acao,
          ambiente: res.caso?.ambiente,
          valorSugeridoFormatado: res.valorSugeridoFormatado
        });
      }
    }

    const texto = formatarAvisoProativoConsultas(avisos);
    if (texto) {
      await deps.enviarTextoMedico(conta.contaId, conta.telefone, texto).catch(() => false);
    }
  }

  async function verificarFollowupsTravados(agoraMs: number, hora: number): Promise<void> {
    if (hora < 9 || hora > 19 || agoraMs - ultimoCheckFollowupMs < 3_600_000) return;
    ultimoCheckFollowupMs = agoraMs;

    const { rows } = await deps.pool.query(
      `select distinct c.conta_id,
              (select u.telefone from public.usuarios u
                where u.conta_id = c.conta_id and u.ativo = true and u.telefone is not null
                order by u.criado_em asc limit 1) as telefone
         from public.noto_casos_emissao c
        where c.estado = any($1::text[])
          and c.atualizado_em < now() - interval '24 hours'`,
      [[...ESTADOS_CASO_FOLLOWUP_TRAVADO]]
    ).catch(() => ({ rows: [] as any[] }));

    for (const r of rows as Array<{ conta_id: string; telefone: string | null }>) {
      if (!r.conta_id || !r.telefone) continue;
      const contaId = String(r.conta_id);

      if (deps.retomarProntidaoFiscal) {
        const retomada = await deps.retomarProntidaoFiscal(contaId).catch(() => null);
        if (retomada && retomada.enfileirados > 0) {
          const msg = `Retomei agora ${retomada.enfileirados === 1 ? 'a nota' : 'as notas'} de ${retomada.pacientesEnfileirados.join(', ')} que ${retomada.enfileirados === 1 ? 'estava esperando' : 'estavam esperando'} dados fiscais e já coloquei na fila.`;
          await deps.enviarTextoMedico(contaId, r.telefone, msg).catch(() => false);
        }
      }

      const recentes: CasoEmissaoRegistro[] = await deps.repositorioCasos
        .listarAbertosOuRecentes(contaId, 20)
        .catch(() => []);
      const travados = identificarCasosTravados({
        casos: recentes,
        agoraMs,
        jaAvisados: followupsEnviados
      });
      for (const caso of travados.slice(0, 2)) {
        const ok = await deps.enviarTextoMedico(contaId, r.telefone, formatarFollowupCasoTravado(caso))
          .catch(() => false);
        if (ok) followupsEnviados.add(caso.id);
      }
    }

    await verificarLembretesPendenciasOnboarding(agoraMs, hora);
  }

  async function verificarLembretesPendenciasOnboarding(agoraMs: number, horaSp: number): Promise<void> {
    if (horaSp < 9 || horaSp > 18) return;
    const { rows } = await deps.pool.query(
      `select u.conta_id,
              u.telefone,
              (select m.nome_completo from public.medicos m
                where m.conta_id = u.conta_id
                  and not exists(
                    select 1 from public.medico_certificados c
                     where c.medico_id = m.id and c.status = 'ativo'
                       and (c.valido_ate is null or c.valido_ate >= current_date)
                  )
                order by m.criado_em asc limit 1) as profissional_sem_cert,
              not exists(
                select 1 from public.conta_preferencias_emissao p
                 where p.conta_id = u.conta_id
                   and p.emitir_apenas_com_comprovante is not null
                   and p.pedir_aprovacao_antes_de_emitir is not null
                   and p.enviar_nota_para_paciente is not null
                   and p.solicitar_cpf_direto_paciente is not null
              ) as preferencias_incompletas,
              (select max(mm.criado_em)::text from public.noto_memoria_mensagens mm
                where mm.conta_id = u.conta_id) as ultima_interacao_iso
         from (
           select distinct on (u2.conta_id) u2.conta_id, u2.telefone
             from public.usuarios u2
            where u2.ativo = true and u2.auth_user_id is not null and u2.telefone is not null
            order by u2.conta_id, u2.criado_em asc
         ) u
        where exists (
          select 1 from public.whatsapp_instancias w
           where w.conta_id = u.conta_id and w.oficial = false and w.status = 'conectado'
        ) or exists (
          select 1 from public.noto_memoria_mensagens mm
           where mm.conta_id = u.conta_id
        )`
    ).catch(() => ({ rows: [] as any[] }));

    for (const r of rows as Array<Record<string, unknown>>) {
      const contaId = r.conta_id ? String(r.conta_id) : '';
      const telefone = r.telefone ? String(r.telefone) : '';
      if (!contaId || !telefone) continue;
      const nomeCru = r.profissional_sem_cert ? String(r.profissional_sem_cert).trim() : '';
      const profissionalSemCertificado = nomeProfissionalValido(nomeCru) ? nomeCru : null;
      const texto = decidirLembretePendenciaOnboarding({
        pendencia: {
          contaId,
          telefone,
          profissionalSemCertificado,
          preferenciasIncompletas: Boolean(r.preferencias_incompletas),
          ultimaInteracaoIso: r.ultima_interacao_iso ? String(r.ultima_interacao_iso) : null
        },
        horaSp,
        agoraMs,
        ultimoLembreteMs: ultimoLembretePendenciaPorConta.get(contaId) ?? null
      });
      if (!texto) continue;
      const ok = await deps.enviarTextoMedico(contaId, telefone, texto).catch(() => false);
      if (ok) ultimoLembretePendenciaPorConta.set(contaId, agoraMs);
    }
  }

  async function verificarVarreduraSemAgenda(
    relogio: { diaIso: string; hora: number; minuto: number },
    agoraMs: number
  ): Promise<void> {
    if (!deps.dispararVarreduraSemAgenda) return;
    const preChecagem = decidirAcompanhamentoSemAgenda({
      relogio,
      agoraMs,
      ultimaExecucaoMs: null,
      intervaloMs: deps.intervaloAcompanhamentoSemAgendaMs
    });
    if (!preChecagem.disparar) return;

    const { rows } = await deps.pool.query(
      `select w.conta_id,
              (select u.telefone from public.usuarios u
                where u.conta_id = w.conta_id and u.ativo = true and u.telefone is not null
                order by u.criado_em asc limit 1) as telefone
         from public.whatsapp_instancias w
         left join public.conta_preferencias_emissao p on p.conta_id = w.conta_id
        where w.oficial = false
          and w.status = 'conectado'
          and w.conta_id is not null
          and (p.emitir_apenas_com_comprovante is null or p.emitir_apenas_com_comprovante = true)`
    ).catch(() => ({ rows: [] as any[] }));

    for (const r of rows as Array<{ conta_id: string; telefone: string | null }>) {
      const contaId = String(r.conta_id || '');
      const telefone = r.telefone ? String(r.telefone) : '';
      if (!contaId || !telefone) continue;
      const decisao = decidirAcompanhamentoSemAgenda({
        relogio,
        agoraMs,
        ultimaExecucaoMs: ultimaVarreduraSemAgendaMsPorConta.get(contaId) ?? null,
        intervaloMs: deps.intervaloAcompanhamentoSemAgendaMs
      });
      if (!decisao.disparar) continue;
      const temAgendaDigital = deps.possuiAgendaDigitalConectada
        ? await deps.possuiAgendaDigitalConectada(contaId).catch(() => false)
        : false;
      if (temAgendaDigital) continue;
      ultimaVarreduraSemAgendaMsPorConta.set(contaId, agoraMs);
      await deps.dispararVarreduraSemAgenda(contaId, telefone, { dias: decisao.diasJanela }).catch(() => undefined);
    }
  }

  const executarCiclo = instrumentar('acompanhamento-proativo', async function executarCicloBase(): Promise<void> {
    if (emExecucao) return;
    emExecucao = true;
    try {
      const agora = agoraFn();
      const relogio = obterRelogioSp(agora);
      const contas = await listarContasComRotinaAtiva();
      for (const conta of contas) {
        await processarContaNoCiclo(conta, relogio, agora).catch(() => undefined);
      }
      await verificarVarreduraSemAgenda(relogio, agora.getTime()).catch(() => undefined);
      await verificarFollowupsTravados(agora.getTime(), relogio.hora).catch(() => undefined);
    } finally {
      emExecucao = false;
    }
  });

  function iniciar() {
    let ativo = true;
    const inicial = setTimeout(() => {
      if (ativo) void executarCiclo();
    }, 5_000);
    inicial.unref();
    const timer = setInterval(() => {
      if (!ativo) return;
      void executarCiclo();
    }, deps.intervaloMs ?? 60_000);
    timer.unref();
    return {
      parar() {
        ativo = false;
        clearTimeout(inicial);
        clearInterval(timer);
      }
    };
  }

  return { executarCiclo, iniciar, obterAgendaPlanejada: (contaId: string) => agendaPorConta.get(contaId) ?? null };
}
