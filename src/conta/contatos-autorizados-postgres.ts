/**
 * Lista e valida contatos ativos já cadastrados (`public.usuarios`) para
 * restringir o acesso ao Noto aos contatos atuais enquanto novos cadastros
 * públicos estiverem pausados. Isolado para evitar SQL espalhado nas rotas.
 */

import type pg from 'pg';
import { gerarVariantesTelefoneBrasileiro } from '../whatsapp/variantes-telefone-brasileiro.js';

type PoolQuery = Pick<pg.Pool, 'query'>;

export async function listarTelefonesContatosAtuais(pool: PoolQuery): Promise<string[]> {
  const { rows } = await pool.query(
    `select distinct regexp_replace(telefone, '[^0-9]', '', 'g') as tel
       from public.usuarios
      where ativo = true
        and telefone is not null
        and trim(telefone) <> ''
      order by tel asc`
  ).catch(() => ({ rows: [] as Array<{ tel?: string }> }));

  const resultado: string[] = [];
  const vistos = new Set<string>();
  for (const row of rows) {
    const tel = String(row.tel ?? '').trim();
    if (!tel || vistos.has(tel)) continue;
    vistos.add(tel);
    resultado.push(tel);
  }
  return resultado;
}

export async function telefoneEstaNosContatosAtuais(
  pool: PoolQuery,
  telefone: string,
  allowlistExtra: readonly string[] = []
): Promise<boolean> {
  const variantes = gerarVariantesTelefoneBrasileiro(telefone);
  if (!variantes.length) return false;

  if (allowlistExtra.some(numero => gerarVariantesTelefoneBrasileiro(numero).some(v => variantes.includes(v)))) {
    return true;
  }

  const { rows } = await pool.query(
    `select 1
       from public.usuarios
      where ativo = true
        and telefone is not null
        and regexp_replace(telefone, '[^0-9]', '', 'g') = any($1::text[])
      limit 1`,
    [variantes]
  ).catch(() => ({ rows: [] as Array<{ '?column?'?: number }> }));

  return rows.length > 0;
}
