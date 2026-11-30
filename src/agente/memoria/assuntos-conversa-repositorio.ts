/**
 * Repositório PostgreSQL do ciclo de vida de Assuntos da conversa
 * (`public.noto_assuntos_conversa`). Separa pendências vivas de assuntos já
 * encerrados para o harness impedir retomadas indevidas pelo histórico bruto.
 */

import type pg from 'pg';
import {
  ehEstadoAssuntoEncerrado,
  normalizarChaveAssunto,
  type AssuntoConversaRegistro,
  type CategoriaAssuntoConversa,
  type EstadoAssuntoConversa
} from './assuntos-conversa-regras.js';

type Banco = Pick<pg.Pool, 'query'>;

export class PostgresAssuntosConversaRepositorio {
  private tabelaGarantida = false;

  constructor(private readonly pool: Banco) {}

  private async garantirTabela(): Promise<void> {
    if (this.tabelaGarantida) return;
    await this.pool.query(`
      CREATE TABLE IF NOT EXISTS public.noto_assuntos_conversa (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        conta_id uuid NOT NULL,
        assunto_chave text NOT NULL,
        titulo text NOT NULL,
        categoria text NOT NULL CHECK (categoria IN ('assunto_usuario', 'tarefa_interna')),
        estado text NOT NULL CHECK (estado IN (
          'em_tratamento_agente',
          'aguardando_usuario',
          'aguardando_externo',
          'adiado',
          'encerrado_resolvido',
          'encerrado_sem_resultado',
          'encerrado_pelo_usuario'
        )),
        resumo_curto text NOT NULL DEFAULT '',
        follow_ups_enviados integer NOT NULL DEFAULT 0,
        ultimo_follow_up_em timestamptz,
        ultima_mencao_em timestamptz NOT NULL DEFAULT now(),
        encerrado_em timestamptz,
        motivo_encerramento text,
        atualizado_em timestamptz NOT NULL DEFAULT now(),
        criado_em timestamptz NOT NULL DEFAULT now(),
        UNIQUE (conta_id, assunto_chave)
      )
    `);
    this.tabelaGarantida = true;
  }

  private mapRow(row: Record<string, unknown>): AssuntoConversaRegistro {
    return {
      id: String(row['id']),
      contaId: String(row['conta_id']),
      assuntoChave: String(row['assunto_chave']),
      titulo: String(row['titulo']),
      categoria: String(row['categoria']) as CategoriaAssuntoConversa,
      estado: String(row['estado']) as EstadoAssuntoConversa,
      resumoCurto: String(row['resumo_curto'] ?? ''),
      followUpsEnviados: Number(row['follow_ups_enviados'] ?? 0),
      ultimoFollowUpEm: row['ultimo_follow_up_em'] ? new Date(String(row['ultimo_follow_up_em'])).toISOString() : null,
      ultimaMencaoEm: row['ultima_mencao_em'] ? new Date(String(row['ultima_mencao_em'])).toISOString() : new Date().toISOString(),
      encerradoEm: row['encerrado_em'] ? new Date(String(row['encerrado_em'])).toISOString() : null,
      motivoEncerramento: row['motivo_encerramento'] ? String(row['motivo_encerramento']) : null,
      atualizadoEm: row['atualizado_em'] ? new Date(String(row['atualizado_em'])).toISOString() : new Date().toISOString()
    };
  }

  async listarPorConta(contaId: string, limite = 20): Promise<AssuntoConversaRegistro[]> {
    await this.garantirTabela();
    const { rows } = await this.pool.query(
      `SELECT id, conta_id, assunto_chave, titulo, categoria, estado, resumo_curto,
              follow_ups_enviados, ultimo_follow_up_em, ultima_mencao_em,
              encerrado_em, motivo_encerramento, atualizado_em
         FROM public.noto_assuntos_conversa
        WHERE conta_id = $1
        ORDER BY atualizado_em DESC
        LIMIT $2`,
      [contaId, Math.max(1, Math.min(50, limite))]
    );
    return rows.map(r => this.mapRow(r as Record<string, unknown>));
  }

  async registrarOuAtualizar(entrada: {
    readonly contaId: string;
    readonly titulo: string;
    readonly categoria?: CategoriaAssuntoConversa;
    readonly estado: EstadoAssuntoConversa;
    readonly resumoCurto: string;
    readonly motivoEncerramento?: string | null;
  }): Promise<AssuntoConversaRegistro | null> {
    const chave = normalizarChaveAssunto(entrada.titulo);
    if (!chave) return null;
    await this.garantirTabela();

    const encerrado = ehEstadoAssuntoEncerrado(entrada.estado);
    const categoria: CategoriaAssuntoConversa = entrada.categoria ?? 'assunto_usuario';
    const { rows } = await this.pool.query(
      `INSERT INTO public.noto_assuntos_conversa (
         conta_id, assunto_chave, titulo, categoria, estado, resumo_curto,
         ultima_mencao_em, encerrado_em, motivo_encerramento, atualizado_em
       )
       VALUES (
         $1, $2, $3, $4, $5, $6, now(),
         CASE WHEN $7::boolean THEN now() ELSE NULL END,
         $8, now()
       )
       ON CONFLICT (conta_id, assunto_chave)
       DO UPDATE SET
         titulo = EXCLUDED.titulo,
         categoria = EXCLUDED.categoria,
         estado = EXCLUDED.estado,
         resumo_curto = EXCLUDED.resumo_curto,
         ultima_mencao_em = CASE WHEN $7::boolean THEN public.noto_assuntos_conversa.ultima_mencao_em ELSE now() END,
         encerrado_em = CASE WHEN $7::boolean THEN coalesce(public.noto_assuntos_conversa.encerrado_em, now()) ELSE NULL END,
         motivo_encerramento = EXCLUDED.motivo_encerramento,
         follow_ups_enviados = CASE WHEN $7::boolean THEN public.noto_assuntos_conversa.follow_ups_enviados ELSE 0 END,
         atualizado_em = now()
       RETURNING id, conta_id, assunto_chave, titulo, categoria, estado, resumo_curto,
                 follow_ups_enviados, ultimo_follow_up_em, ultima_mencao_em,
                 encerrado_em, motivo_encerramento, atualizado_em`,
      [
        entrada.contaId,
        chave,
        entrada.titulo.trim().slice(0, 140),
        categoria,
        entrada.estado,
        entrada.resumoCurto.trim().slice(0, 260),
        encerrado,
        encerrado ? (entrada.motivoEncerramento ?? entrada.resumoCurto).trim().slice(0, 220) : null
      ]
    );
    return rows[0] ? this.mapRow(rows[0] as Record<string, unknown>) : null;
  }

  async encerrarAtivosSemNovidade(entrada: {
    readonly contaId: string;
    readonly estado: 'encerrado_pelo_usuario' | 'encerrado_sem_resultado' | 'encerrado_resolvido';
    readonly motivo: string;
    readonly tituloOuChave?: string | null;
  }): Promise<number> {
    await this.garantirTabela();
    const chave = entrada.tituloOuChave ? normalizarChaveAssunto(entrada.tituloOuChave) : null;
    const { rowCount } = await this.pool.query(
      `UPDATE public.noto_assuntos_conversa
          SET estado = $2,
              encerrado_em = now(),
              motivo_encerramento = $3,
              atualizado_em = now()
        WHERE conta_id = $1
          AND estado IN ('em_tratamento_agente', 'aguardando_usuario', 'aguardando_externo', 'adiado')
          AND ($4::text IS NULL OR assunto_chave = $4 OR lower(titulo) LIKE '%' || $4 || '%')`,
      [entrada.contaId, entrada.estado, entrada.motivo.slice(0, 220), chave]
    );
    return rowCount ?? 0;
  }

  async registrarFollowUpEnviado(contaId: string, assuntoChave: string): Promise<void> {
    await this.garantirTabela();
    await this.pool.query(
      `UPDATE public.noto_assuntos_conversa
          SET follow_ups_enviados = follow_ups_enviados + 1,
              ultimo_follow_up_em = now(),
              atualizado_em = now()
        WHERE conta_id = $1 AND assunto_chave = $2`,
      [contaId, assuntoChave]
    );
  }
}
