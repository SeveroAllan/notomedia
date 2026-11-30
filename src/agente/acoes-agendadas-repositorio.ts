/**
 * Repositório PostgreSQL para ações autônomas e verificações periódicas
 * (`public.noto_acoes_agendadas`). Permite agendar sem duplicidade por
 * `chave_dedup`, reservar atomicamente com `SKIP LOCKED`, concluir e reagendar.
 */

import type pg from 'pg';
import type { OportunidadeRelacionada } from './subagentes/contratos-pesquisa.js';
import {
  calcularProximoHorarioExecucaoMs,
  normalizarChaveDedupAcao,
  type EntradaNormalizadaAcaoAgendada,
  type TipoAcaoAgendada
} from './regras/normalizar-acao-agendada.js';
import { instrumentar } from './harness-eventos.js';

type Banco = Pick<pg.Pool, 'query'>;

export interface AcaoAgendadaRegistro {
  readonly id: string;
  readonly contaId: string;
  readonly telefoneContratante: string | null;
  readonly origem: string;
  readonly tipo: TipoAcaoAgendada;
  readonly motivo: string;
  readonly objetivo: string;
  readonly alvo: string | null;
  readonly chaveDedup: string;
  readonly oportunidades: readonly OportunidadeRelacionada[];
  readonly estado: 'agendada' | 'em_execucao' | 'concluida' | 'cancelada' | 'falhou';
  readonly executarEmIso: string;
  readonly repetirACadaMin: number | null;
  readonly execucoes: number;
  readonly maxExecucoes: number;
  readonly requerContato: boolean;
  readonly condicaoParada: string | null;
}

function mapearLinha(row: Record<string, unknown>): AcaoAgendadaRegistro {
  return {
    id: String(row['id']),
    contaId: String(row['conta_id']),
    telefoneContratante: row['telefone_contratante'] ? String(row['telefone_contratante']) : null,
    origem: String(row['origem'] ?? 'orquestrador'),
    tipo: (row['tipo'] as TipoAcaoAgendada) ?? 'agendar_retorno_unico',
    motivo: String(row['motivo'] ?? ''),
    objetivo: String(row['objetivo'] ?? ''),
    alvo: row['alvo'] ? String(row['alvo']) : null,
    chaveDedup: String(row['chave_dedup'] ?? ''),
    oportunidades: Array.isArray(row['oportunidades']) ? (row['oportunidades'] as OportunidadeRelacionada[]) : [],
    estado: (row['estado'] as AcaoAgendadaRegistro['estado']) ?? 'agendada',
    executarEmIso: row['executar_em'] ? new Date(String(row['executar_em'])).toISOString() : new Date().toISOString(),
    repetirACadaMin: row['repetir_a_cada_min'] != null ? Number(row['repetir_a_cada_min']) : null,
    execucoes: Number(row['execucoes'] ?? 0),
    maxExecucoes: Number(row['max_execucoes'] ?? 1),
    requerContato: Boolean(row['requer_contato']),
    condicaoParada: row['condicao_parada'] ? String(row['condicao_parada']) : null
  };
}

export class PostgresAcoesAgendadasRepositorio {
  constructor(private readonly pool: Banco) {}

  async agendar(entrada: EntradaNormalizadaAcaoAgendada & {
    readonly contaId: string;
    readonly telefoneContratante?: string | null;
  }): Promise<{ ok: boolean; id: string | null; acao: 'criada' | 'atualizada'; executarEmIso: string }> {
    const existente = await this.pool.query(
      `select id
         from public.noto_acoes_agendadas
        where conta_id = $1
          and chave_dedup = $2
          and estado in ('agendada', 'em_execucao')
        order by criado_em desc
        limit 1`,
      [entrada.contaId, entrada.chaveDedup]
    ).catch(() => ({ rows: [] as Array<{ id: string }> }));

    const idExistente = existente.rows[0]?.id ? String(existente.rows[0].id) : null;
    if (idExistente) {
      await this.pool.query(
        `update public.noto_acoes_agendadas
            set telefone_contratante = coalesce($2, telefone_contratante),
                origem = $3,
                tipo = $4,
                objetivo = $5,
                alvo = coalesce($6, alvo),
                oportunidades = $7::jsonb,
                executar_em = case when estado = 'agendada' then $8::timestamptz else executar_em end,
                repetir_a_cada_min = $9,
                max_execucoes = greatest(max_execucoes, $10),
                requer_contato = $11,
                condicao_parada = coalesce($12, condicao_parada),
                atualizado_em = now()
          where id = $1`,
        [
          idExistente,
          entrada.telefoneContratante ?? null,
          entrada.origem,
          entrada.tipo,
          entrada.objetivo,
          entrada.alvo,
          JSON.stringify(entrada.oportunidades),
          entrada.executarEmIso,
          entrada.repetirACadaMin,
          entrada.maxExecucoes,
          entrada.requerContato,
          entrada.condicaoParada
        ]
      );
      return { ok: true, id: idExistente, acao: 'atualizada', executarEmIso: entrada.executarEmIso };
    }

    const { rows } = await this.pool.query(
      `insert into public.noto_acoes_agendadas (
         conta_id, telefone_contratante, origem, tipo, motivo, objetivo, alvo,
         chave_dedup, oportunidades, estado, executar_em, repetir_a_cada_min,
         execucoes, max_execucoes, requer_contato, condicao_parada
       )
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, 'agendada', $10::timestamptz, $11, 0, $12, $13, $14)
       returning id`,
      [
        entrada.contaId,
        entrada.telefoneContratante ?? null,
        entrada.origem,
        entrada.tipo,
        entrada.motivo,
        entrada.objetivo,
        entrada.alvo,
        entrada.chaveDedup,
        JSON.stringify(entrada.oportunidades),
        entrada.executarEmIso,
        entrada.repetirACadaMin,
        entrada.maxExecucoes,
        entrada.requerContato,
        entrada.condicaoParada
      ]
    );
    return {
      ok: true,
      id: rows[0]?.id ? String(rows[0].id) : null,
      acao: 'criada',
      executarEmIso: entrada.executarEmIso
    };
  }

  listarPendentesConta = instrumentar(
    'repositorios-operacionais',
    async (contaId: string, limite = 12): Promise<AcaoAgendadaRegistro[]> => {
      const { rows } = await this.pool.query(
        `select id, conta_id, telefone_contratante, origem, tipo, motivo, objetivo, alvo,
                chave_dedup, oportunidades, estado, executar_em, repetir_a_cada_min,
                execucoes, max_execucoes, requer_contato, condicao_parada
           from public.noto_acoes_agendadas
          where conta_id = $1
            and estado in ('agendada', 'em_execucao')
          order by executar_em asc
          limit $2`,
        [contaId, Math.max(1, Math.min(30, limite))]
      ).catch(() => ({ rows: [] as Record<string, unknown>[] }));
      return rows.map(mapearLinha);
    },
    { resumirEntrada: contaId => ({ contaId: contaId.slice(0, 8) }) }
  );

  async cancelar(contaId: string, filtro: { id?: string | null; alvo?: string | null; motivo?: string | null }): Promise<number> {
    if (filtro.id) {
      const r = await this.pool.query(
        `update public.noto_acoes_agendadas
            set estado = 'cancelada', atualizado_em = now()
          where conta_id = $1 and id = $2 and estado in ('agendada', 'em_execucao')`,
        [contaId, filtro.id]
      );
      return r.rowCount ?? 0;
    }
    if (filtro.alvo || filtro.motivo) {
      const chaveAlvo = normalizarChaveDedupAcao({
        motivo: filtro.motivo ?? '',
        alvo: filtro.alvo ?? null,
        objetivo: filtro.alvo ?? ''
      });
      const r = await this.pool.query(
        `update public.noto_acoes_agendadas
            set estado = 'cancelada', atualizado_em = now()
          where conta_id = $1
            and estado in ('agendada', 'em_execucao')
            and (
              ($2::text is not null and lower(coalesce(alvo, '')) like '%' || lower($2) || '%')
              or ($3::text is not null and motivo = $3)
              or chave_dedup = $4
            )`,
        [contaId, filtro.alvo?.trim() || null, filtro.motivo?.trim() || null, chaveAlvo]
      );
      return r.rowCount ?? 0;
    }
    return 0;
  }

  async reservarProximaVencida(): Promise<AcaoAgendadaRegistro | null> {
    const { rows } = await this.pool.query(
      `with proximo as (
         select id
           from public.noto_acoes_agendadas
          where (estado = 'agendada' and executar_em <= now())
             or (estado = 'em_execucao' and atualizado_em < now() - interval '10 minutes')
          order by executar_em asc
          limit 1
          for update skip locked
       )
       update public.noto_acoes_agendadas a
          set estado = 'em_execucao',
              atualizado_em = now()
         from proximo
        where a.id = proximo.id
       returning a.id, a.conta_id, a.telefone_contratante, a.origem, a.tipo, a.motivo,
                 a.objetivo, a.alvo, a.chave_dedup, a.oportunidades, a.estado,
                 a.executar_em, a.repetir_a_cada_min, a.execucoes, a.max_execucoes,
                 a.requer_contato, a.condicao_parada`
    ).catch(() => ({ rows: [] as Record<string, unknown>[] }));

    const r = rows[0];
    return r ? mapearLinha(r) : null;
  }

  async concluirOuReagendar(
    registro: Pick<AcaoAgendadaRegistro, 'id' | 'tipo' | 'repetirACadaMin' | 'execucoes' | 'maxExecucoes' | 'requerContato'>,
    resultado: { concluirDefinitivo?: boolean; erro?: string | null; agoraMs?: number }
  ): Promise<'concluida' | 'reagendada' | 'falhou'> {
    const proxExecucoes = registro.execucoes + 1;
    const deveParar =
      Boolean(resultado.concluirDefinitivo)
      || proxExecucoes >= registro.maxExecucoes
      || registro.tipo !== 'verificar_periodicamente'
      || !registro.repetirACadaMin;

    if (resultado.erro && proxExecucoes >= Math.max(3, registro.maxExecucoes)) {
      await this.pool.query(
        `update public.noto_acoes_agendadas
            set estado = 'falhou',
                execucoes = $2,
                ultimo_erro = $3,
                ultima_execucao_em = now(),
                atualizado_em = now()
          where id = $1`,
        [registro.id, proxExecucoes, resultado.erro.slice(0, 300)]
      ).catch(() => undefined);
      return 'falhou';
    }

    if (deveParar && !resultado.erro) {
      await this.pool.query(
        `update public.noto_acoes_agendadas
            set estado = 'concluida',
                execucoes = $2,
                ultimo_erro = null,
                ultima_execucao_em = now(),
                atualizado_em = now()
          where id = $1`,
        [registro.id, proxExecucoes]
      ).catch(() => undefined);
      return 'concluida';
    }

    const atrasoMin = resultado.erro
      ? 10
      : (registro.repetirACadaMin ?? 120);
    const proximoMs = calcularProximoHorarioExecucaoMs({
      atrasoMinutos: atrasoMin,
      requerContato: registro.requerContato && !resultado.erro,
      agoraMs: resultado.agoraMs
    });

    await this.pool.query(
      `update public.noto_acoes_agendadas
          set estado = 'agendada',
              execucoes = $2,
              executar_em = $3::timestamptz,
              ultimo_erro = $4,
              ultima_execucao_em = now(),
              atualizado_em = now()
        where id = $1`,
      [registro.id, proxExecucoes, new Date(proximoMs).toISOString(), resultado.erro ? resultado.erro.slice(0, 300) : null]
    ).catch(() => undefined);
    return 'reagendada';
  }
}
