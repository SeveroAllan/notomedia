/**
 * Repositório PostgreSQL da fila durável de investigações (`noto_trabalhos_investigacao`).
 * Garante que pedidos pesados, webhooks de mídia e a varredura agendada 17h-17h55
 * sobrevivam a timeouts e reinícios, devolvendo o dossiê completo ao Orquestrador.
 */

import type pg from 'pg';

export type GatilhoInvestigacao = 'pedido_usuario' | 'webhook_midia' | 'rotina_agendada' | 'retentativa';
export type EstadoTrabalhoInvestigacao = 'pendente' | 'em_execucao' | 'aguardando_retentativa' | 'concluido' | 'falhou';

export interface EscopoInvestigacao {
  readonly promptOriginal?: string | null;
  readonly telefoneContratante?: string | null;
  readonly remoteJidPaciente?: string | null;
  readonly nomeBusca?: string | null;
  readonly dias?: number;
  readonly ciclo?: number;
}

export interface TrabalhoInvestigacaoRegistro {
  readonly id: string;
  readonly contaId: string;
  readonly gatilho: GatilhoInvestigacao;
  readonly escopo: EscopoInvestigacao;
  readonly estado: EstadoTrabalhoInvestigacao;
  readonly tentativas: number;
  readonly resultado: unknown;
  readonly erroMotivo: string | null;
}

const BACKOFF_RETENTATIVA_SEG = [60, 300, 900] as const;

export class PostgresTrabalhosInvestigacaoRepositorio {
  constructor(private readonly pool: Pick<pg.Pool, 'query'>) {}

  async enfileirar(entrada: {
    contaId: string;
    gatilho: GatilhoInvestigacao;
    escopo: EscopoInvestigacao;
    estadoInicial?: 'pendente' | 'em_execucao';
  }): Promise<string> {
    const estado = entrada.estadoInicial ?? 'pendente';
    const { rows } = await this.pool.query(
      `insert into public.noto_trabalhos_investigacao (conta_id, gatilho, escopo, estado)
       values ($1, $2, $3::jsonb, $4)
       returning id`,
      [entrada.contaId, entrada.gatilho, JSON.stringify(entrada.escopo), estado]
    );
    return String(rows[0]!.id);
  }

  async reservarProximoDisponivel(): Promise<TrabalhoInvestigacaoRegistro | null> {
    const { rows } = await this.pool.query(
      `with proximo as (
         select id from public.noto_trabalhos_investigacao
          where (
            estado in ('pendente', 'aguardando_retentativa') and proxima_execucao_em <= now()
          ) or (
            estado = 'em_execucao' and atualizado_em < now() - interval '15 minutes'
          )
          order by criado_em asc
          limit 1
          for update skip locked
       )
       update public.noto_trabalhos_investigacao t
          set estado = 'em_execucao', atualizado_em = now()
         from proximo
        where t.id = proximo.id
       returning t.id, t.conta_id, t.gatilho, t.escopo, t.estado, t.tentativas, t.resultado, t.erro_motivo`
    ).catch(() => ({ rows: [] as any[] }));

    const r = rows[0];
    if (!r) return null;
    return {
      id: String(r.id),
      contaId: String(r.conta_id),
      gatilho: r.gatilho as GatilhoInvestigacao,
      escopo: (r.escopo ?? {}) as EscopoInvestigacao,
      estado: r.estado as EstadoTrabalhoInvestigacao,
      tentativas: Number(r.tentativas ?? 0),
      resultado: r.resultado ?? null,
      erroMotivo: r.erro_motivo ? String(r.erro_motivo) : null
    };
  }

  async concluir(id: string, resultado: unknown, notificado = false): Promise<void> {
    await this.pool.query(
      `update public.noto_trabalhos_investigacao
          set estado = 'concluido',
              resultado = $2::jsonb,
              notificado_em = case when $3 then now() else notificado_em end,
              atualizado_em = now()
        where id = $1`,
      [id, JSON.stringify(resultado), notificado]
    ).catch(() => undefined);
  }

  async agendarRetentativaOuFalhar(id: string, tentativasAtuais: number, motivo: string): Promise<'aguardando_retentativa' | 'falhou'> {
    const proxTentativa = tentativasAtuais + 1;
    if (proxTentativa > BACKOFF_RETENTATIVA_SEG.length) {
      await this.pool.query(
        `update public.noto_trabalhos_investigacao
            set estado = 'falhou', tentativas = $2, erro_motivo = $3, atualizado_em = now()
          where id = $1`,
        [id, proxTentativa, motivo.slice(0, 200)]
      ).catch(() => undefined);
      return 'falhou';
    }
    const atrasoSeg = BACKOFF_RETENTATIVA_SEG[proxTentativa - 1] ?? 300;
    await this.pool.query(
      `update public.noto_trabalhos_investigacao
          set estado = 'aguardando_retentativa',
              tentativas = $2,
              erro_motivo = $3,
              proxima_execucao_em = now() + ($4 || ' seconds')::interval,
              atualizado_em = now()
        where id = $1`,
      [id, proxTentativa, motivo.slice(0, 200), atrasoSeg]
    ).catch(() => undefined);
    return 'aguardando_retentativa';
  }

  async possuiInvestigacaoAtivaConta(contaId: string): Promise<boolean> {
    const { rows } = await this.pool.query(
      `select 1
         from public.noto_trabalhos_investigacao
        where conta_id = $1
          and (
            estado in ('pendente', 'aguardando_retentativa')
            or (estado = 'em_execucao' and atualizado_em >= now() - interval '15 minutes')
          )
        limit 1`,
      [contaId]
    ).catch(() => ({ rows: [] as any[] }));
    return rows.length > 0;
  }

  async encerrarPedidosAntigosPorReinicio(): Promise<void> {
    await this.pool.query(
      `update public.noto_trabalhos_investigacao
          set estado = 'falhou',
              erro_motivo = 'INTERROMPIDO_POR_REINICIO',
              atualizado_em = now()
        where estado = 'em_execucao' and gatilho = 'pedido_usuario'`
    ).catch(() => undefined);
  }
}
