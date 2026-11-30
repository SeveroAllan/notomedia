/**
 * Repositório PostgreSQL da Memória Operacional longitudinal por caso/paciente
 * (`public.noto_casos_operacionais`). Mantém o estado explícito das tarefas e
 * acumula a linha do tempo de evidências entre turnos, independente da memória
 * conversacional e do bloco de relacionamento (`perfil_medico`).
 */

import type pg from 'pg';
import {
  mesclarEvidenciasCaso,
  normalizarChavePacienteCaso,
  type CasoOperacionalRegistro,
  type EstadoCasoOperacional,
  type EvidenciaCasoOperacional
} from './casos-operacionais-regras.js';

export class PostgresCasosOperacionaisRepositorio {
  private tabelaGarantida = false;

  constructor(private readonly pool: pg.Pool) {}

  private async garantirTabela(): Promise<void> {
    if (this.tabelaGarantida) return;
    await this.pool.query(`
      CREATE TABLE IF NOT EXISTS public.noto_casos_operacionais (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        conta_id uuid NOT NULL,
        paciente_chave text NOT NULL,
        paciente_nome text NOT NULL,
        estado text NOT NULL,
        resumo_atual text NOT NULL DEFAULT '',
        evidencias jsonb NOT NULL DEFAULT '[]'::jsonb,
        atualizado_em timestamptz NOT NULL DEFAULT now(),
        criado_em timestamptz NOT NULL DEFAULT now(),
        UNIQUE (conta_id, paciente_chave)
      )
    `);
    this.tabelaGarantida = true;
  }

  private mapRow(row: Record<string, unknown>): CasoOperacionalRegistro {
    const evs = Array.isArray(row['evidencias']) ? (row['evidencias'] as EvidenciaCasoOperacional[]) : [];
    return {
      id: String(row['id']),
      contaId: String(row['conta_id']),
      pacienteChave: String(row['paciente_chave']),
      pacienteNome: String(row['paciente_nome']),
      estado: String(row['estado']) as EstadoCasoOperacional,
      resumoAtual: String(row['resumo_atual'] ?? ''),
      evidencias: evs,
      atualizadoEm: row['atualizado_em'] ? new Date(String(row['atualizado_em'])).toISOString() : new Date().toISOString()
    };
  }

  async listarParaPrompt(contaId: string, limite = 6): Promise<CasoOperacionalRegistro[]> {
    await this.garantirTabela();
    const { rows } = await this.pool.query(
      `SELECT id, conta_id, paciente_chave, paciente_nome, estado, resumo_atual, evidencias, atualizado_em
         FROM public.noto_casos_operacionais
        WHERE conta_id = $1
          AND estado IN ('investigando', 'aguardando_a1', 'aguardando_usuario', 'aguardando_paciente', 'suspenso')
        ORDER BY atualizado_em DESC
        LIMIT $2`,
      [contaId, limite]
    );
    return rows.map(r => this.mapRow(r as Record<string, unknown>));
  }

  async listarAguardandoA1(contaId: string): Promise<CasoOperacionalRegistro[]> {
    await this.garantirTabela();
    const { rows } = await this.pool.query(
      `SELECT id, conta_id, paciente_chave, paciente_nome, estado, resumo_atual, evidencias, atualizado_em
         FROM public.noto_casos_operacionais
        WHERE conta_id = $1 AND estado = 'aguardando_a1'
        ORDER BY atualizado_em DESC
        LIMIT 5`,
      [contaId]
    );
    return rows.map(r => this.mapRow(r as Record<string, unknown>));
  }

  async registrarOuAtualizar(entrada: {
    readonly contaId: string;
    readonly pacienteNome: string;
    readonly estado: EstadoCasoOperacional;
    readonly resumoAtual: string;
    readonly novasEvidencias: readonly EvidenciaCasoOperacional[];
  }): Promise<CasoOperacionalRegistro | null> {
    const chave = normalizarChavePacienteCaso(entrada.pacienteNome);
    if (!chave) return null;
    await this.garantirTabela();

    const atualRes = await this.pool.query(
      `SELECT id, conta_id, paciente_chave, paciente_nome, estado, resumo_atual, evidencias, atualizado_em
         FROM public.noto_casos_operacionais
        WHERE conta_id = $1 AND paciente_chave = $2
        LIMIT 1`,
      [entrada.contaId, chave]
    );
    const existente = atualRes.rows[0] ? this.mapRow(atualRes.rows[0] as Record<string, unknown>) : null;
    const evidenciasMescladas = mesclarEvidenciasCaso(existente?.evidencias ?? [], entrada.novasEvidencias);
    // Se o usuário já encerrou/cancelou explicitamente, só reabre se vier evidência nova de nota/comprovante ou comando explícito.
    const estadoFinal =
      existente && (existente.estado === 'cancelado' || existente.estado === 'concluido') && entrada.novasEvidencias.length === 0
        ? existente.estado
        : entrada.estado;

    const { rows } = await this.pool.query(
      `INSERT INTO public.noto_casos_operacionais
         (conta_id, paciente_chave, paciente_nome, estado, resumo_atual, evidencias, atualizado_em)
       VALUES ($1, $2, $3, $4, $5, $6::jsonb, now())
       ON CONFLICT (conta_id, paciente_chave)
       DO UPDATE SET
         paciente_nome = EXCLUDED.paciente_nome,
         estado = EXCLUDED.estado,
         resumo_atual = EXCLUDED.resumo_atual,
         evidencias = EXCLUDED.evidencias,
         atualizado_em = now()
       RETURNING id, conta_id, paciente_chave, paciente_nome, estado, resumo_atual, evidencias, atualizado_em`,
      [entrada.contaId, chave, entrada.pacienteNome.trim(), estadoFinal, entrada.resumoAtual.slice(0, 320), JSON.stringify(evidenciasMescladas)]
    );
    return rows[0] ? this.mapRow(rows[0] as Record<string, unknown>) : null;
  }

  async transicionarEstado(entrada: {
    readonly contaId: string;
    readonly pacienteNome: string;
    readonly estado: EstadoCasoOperacional;
    readonly motivo: string;
  }): Promise<CasoOperacionalRegistro | null> {
    return this.registrarOuAtualizar({
      contaId: entrada.contaId,
      pacienteNome: entrada.pacienteNome,
      estado: entrada.estado,
      resumoAtual: entrada.motivo,
      novasEvidencias: [{
        dataEventoIso: new Date().toISOString().slice(0, 10),
        tipo: 'decisao_usuario',
        resumo: `${entrada.estado}: ${entrada.motivo.slice(0, 140)}`,
        registradoEm: new Date().toISOString()
      }]
    });
  }
}
