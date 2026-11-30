/**
 * Adaptador de I/O que resolve a instância WhatsApp conectada e o profissional
 * padrão da conta no PostgreSQL e executa a importação de pacientes a partir
 * dos últimos PDFs de NFS-e de cada conversa privada.
 */

import type pg from 'pg';
import { extrairTextoPdf } from '../midia/extrair-texto-pdf.js';
import type { EvolutionApiClient } from '../io/evolution/evolution-api-client.js';
import {
  importarPacientesDosPdfsWhatsapp,
  type ResultadoImportacaoPdfsWhatsapp
} from './importar-pacientes-pdfs-whatsapp.js';
import { salvarPacienteExtraidoDePdfPostgres } from './salvar-paciente-pdf-postgres.js';

export async function executarImportacaoPdfsConta(
  deps: {
    pool: Pick<pg.Pool, 'query'>;
    evolution: Pick<EvolutionApiClient, 'listarMensagensDocumentos' | 'obterBase64MensagemMidia'>;
    chaveCriptografia: string;
    pepper: string;
    instanciaFallback?: string;
  },
  contaId: string
): Promise<ResultadoImportacaoPdfsWhatsapp> {
  const [medRes, instRes] = await Promise.all([
    deps.pool.query(
      'select id from public.medicos where conta_id = $1 order by criado_em asc limit 1',
      [contaId]
    ),
    deps.pool.query(
      `select nome_instancia
         from public.whatsapp_instancias
        where conta_id = $1 and status = 'conectado' and nome_instancia is not null
        order by conectado_em desc nulls last, criado_em desc
        limit 1`,
      [contaId]
    ).catch(() => ({ rows: [] as any[] }))
  ]);

  const medicoId = medRes.rows[0]?.id ? String(medRes.rows[0].id) : '';
  const instancia = instRes.rows[0]?.nome_instancia
    ? String(instRes.rows[0].nome_instancia)
    : (deps.instanciaFallback ?? '');

  if (!medicoId) {
    return {
      ok: false,
      conversasAnalisadas: 0,
      pdfsInspecionados: 0,
      nfsesEncontradas: 0,
      pacientesImportados: 0,
      pacientesAtualizados: 0,
      ignoradosNaoNfse: 0,
      erros: 0,
      motivo: 'PROFISSIONAL_NAO_CADASTRADO'
    };
  }

  return importarPacientesDosPdfsWhatsapp(
    { contaId, medicoId, instancia },
    {
      listarMensagensDocumentos: (inst, opts) => deps.evolution.listarMensagensDocumentos(inst, opts),
      baixarMidia: (inst, msgId) => deps.evolution.obterBase64MensagemMidia(inst, msgId),
      extrairTextoPdf,
      salvarPaciente: p => salvarPacienteExtraidoDePdfPostgres(
        deps.pool,
        { chaveCriptografia: deps.chaveCriptografia, pepper: deps.pepper },
        p
      )
    }
  );
}
