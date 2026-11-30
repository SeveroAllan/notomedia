/**
 * Persistência de instâncias `whatsapp_web` em `public.whatsapp_instancias`.
 * Isolado do gerenciador Playwright para manter o I/O SQL enxuto e separável.
 */

import { nomeInstanciaWhatsappWeb } from './whatsapp-web-parser.js';

export type PoolQuerySimples = { query: (sql: string, params?: unknown[]) => Promise<{ rows: any[] }> };

export async function buscarDadosMedicoWweb(
  pool: PoolQuerySimples,
  medicoId: string
): Promise<{ contaId: string; telefone: string } | null> {
  const { rows } = await pool.query(
    `select m.conta_id, u.telefone
       from public.medicos m
       left join public.usuarios u on u.id = m.usuario_id
      where m.id = $1
      limit 1`,
    [medicoId]
  );
  const row = rows[0];
  if (!row?.conta_id) return null;
  return {
    contaId: String(row.conta_id),
    telefone: row.telefone ? String(row.telefone) : ''
  };
}

export async function garantirInstanciaWwebPendente(
  pool: PoolQuerySimples,
  entrada: { contaId: string; medicoId: string; telefone?: string }
): Promise<string> {
  const nomeInstancia = nomeInstanciaWhatsappWeb(entrada.medicoId);
  const tel = entrada.telefone?.replace(/\D/g, '') || null;
  await pool.query(
    `insert into public.whatsapp_instancias (
       medico_id, conta_id, nome_instancia, numero_telefone, oficial, status, canal_tipo, webhook_configurado
     ) values ($1, $2, $3, $4, false, 'pendente', 'whatsapp_web', true)
     on conflict (nome_instancia) do update set
       conta_id = coalesce(public.whatsapp_instancias.conta_id, excluded.conta_id),
       numero_telefone = coalesce(excluded.numero_telefone, public.whatsapp_instancias.numero_telefone),
       canal_tipo = 'whatsapp_web',
       webhook_configurado = true`,
    [entrada.medicoId, entrada.contaId, nomeInstancia, tel]
  );
  return nomeInstancia;
}

export async function marcarInstanciaWwebConectadaDb(
  pool: PoolQuerySimples,
  nomeInstancia: string
): Promise<void> {
  await pool.query(
    `update public.whatsapp_instancias
        set status = 'conectado',
            canal_tipo = 'whatsapp_web',
            conectado_em = coalesce(conectado_em, now())
      where nome_instancia = $1`,
    [nomeInstancia]
  );
}

export async function listarInstanciasWwebConectadas(
  pool: PoolQuerySimples
): Promise<Array<{ medicoId: string; contaId: string; nomeInstancia: string }>> {
  const { rows } = await pool.query(
    `select medico_id, conta_id, nome_instancia
       from public.whatsapp_instancias
      where oficial = false
        and status = 'conectado'
        and (canal_tipo = 'whatsapp_web' or nome_instancia like 'wweb_%')
        and medico_id is not null
        and conta_id is not null`
  ).catch(() => ({ rows: [] }));

  return rows.map(r => ({
    medicoId: String(r.medico_id),
    contaId: String(r.conta_id),
    nomeInstancia: String(r.nome_instancia)
  }));
}
