/**
 * Adaptador de sincronização incremental de menor custo (0 tokens LLM) entre
 * o Certificado Digital A1, o ADN Nacional e o índice local de tomadores.
 * Garante comprovação real com base nas NFS-e emitidas sem re-varrer NSU 0.
 */

import type pg from 'pg';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { AdnNfseClient } from '../io/fiscal/adn-nfse-client.js';
import { extrairChavesCertificado } from '../io/fiscal/extrair-chaves-certificado.js';
import { carregarCertificadoMedico } from '../io/fiscal/carregar-certificado-medico.js';
import {
  atualizarCursorAdnConta,
  buscarTomadorNoIndiceXmlsConta,
  indexarXmlNfseTomador,
  lerCursorAdnConta,
  listarNotasEmitidasAdnConta,
  resumirIndiceTomadoresAdn,
  type NotaEmitidaAdnResumo,
  type TomadorXmlIndexado
} from './indice-tomadores-adn-repositorio.js';

export interface ConsultarTomadorAdnDeps {
  readonly pool: Pick<pg.Pool, 'query'>;
  readonly supabase?: SupabaseClient | null;
  readonly adnClient?: Pick<AdnNfseClient, 'listarNfsesDesdeNsu'> | null;
  readonly chaveCriptografia: string;
  readonly pepper: string;
}

export interface TomadorAdnResumo {
  readonly nomeCompleto: string;
  readonly cpfMascarado: string | null;
  readonly email: string | null;
  readonly cep: string | null;
  readonly telefone: string | null;
  readonly dataEmissao: string | null;
  readonly dataCompetencia?: string | null;
  readonly valorCentavos?: number | null;
  readonly descricaoServico?: string | null;
  readonly informacoesAdicionais?: string | null;
  readonly numeroNota: string | null;
  readonly chaveAcesso: string;
}

export interface ResultadoConsultaTomadorAdn {
  readonly disponivel: boolean;
  readonly tomador: TomadorXmlIndexado | null;
  readonly notasDoTomador?: readonly NotaEmitidaAdnResumo[];
  readonly notasNovasIndexadas: number;
  readonly totalNotasIndexadas?: number;
  readonly sincronizacaoCompleta?: boolean;
  readonly tomadoresRecentes?: readonly TomadorAdnResumo[];
  readonly motivoIndisponibilidade?: string;
}

const INTERVALO_MIN_RESYNC_MS = 3 * 60_000;

const MAX_PASSADAS_SYNC = 5;
const ORCAMENTO_TOTAL_SYNC_MS = 85_000;

async function persistirLoteNotasAdn(
  deps: ConsultarTomadorAdnDeps,
  entrada: { contaId: string; medicoId: string; notas: ReadonlyArray<{ nsu: number; chaveAcesso?: string; xml: string }> }
): Promise<number> {
  let notasNovas = 0;
  for (let i = 0; i < entrada.notas.length; i += 12) {
    const lote = entrada.notas.slice(i, i + 12);
    const salvos = await Promise.all(
      lote.map(doc =>
        indexarXmlNfseTomador(
          deps.pool,
          { chaveCriptografia: deps.chaveCriptografia, pepper: deps.pepper },
          { contaId: entrada.contaId, medicoId: entrada.medicoId, nota: { nsu: doc.nsu, chaveAcesso: doc.chaveAcesso, xml: doc.xml, origem: 'adn' } }
        )
      )
    );
    notasNovas += salvos.filter(Boolean).length;
  }
  return notasNovas;
}

async function sincronizarDeltaAdnSeNecessario(
  deps: ConsultarTomadorAdnDeps,
  contaId: string,
  medicoId: string
): Promise<{ notasNovas: number; completo?: boolean; motivoIndisponibilidade?: string }> {
  if (!deps.supabase || !deps.adnClient) {
    return { notasNovas: 0, motivoIndisponibilidade: 'CLIENTE_ADN_NAO_INJETADO' };
  }
  const cert = await carregarCertificadoMedico(deps.pool as pg.Pool, deps.supabase, medicoId).catch(() => null);
  if (!cert) {
    return { notasNovas: 0, motivoIndisponibilidade: 'SEM_CERTIFICADO_A1' };
  }
  const chaves = extrairChavesCertificado(cert.pfxBuffer, cert.senhaCertificado);
  const titular = chaves.documentoTitular?.replace(/\D/g, '') || '';
  if (!titular) {
    return { notasNovas: 0, motivoIndisponibilidade: 'CERTIFICADO_SEM_TITULAR' };
  }

  const cursor = await lerCursorAdnConta(deps.pool, contaId, medicoId);
  const resyncRecente =
    cursor.sincronizadoEmMs &&
    Date.now() - cursor.sincronizadoEmMs < INTERVALO_MIN_RESYNC_MS &&
    cursor.ultimoNsu > 0 &&
    !cursor.sincronizacaoIncompleta;
  if (resyncRecente) {
    return { notasNovas: 0, completo: true };
  }

  let nsuAtual = cursor.ultimoNsu;
  let notasNovasTotal = 0;
  let completo = false;
  let ultimoErro: string | undefined;
  const inicioTotal = Date.now();

  for (let passada = 0; passada < MAX_PASSADAS_SYNC; passada++) {
    if (Date.now() - inicioTotal >= ORCAMENTO_TOTAL_SYNC_MS) break;
    const delta = await deps.adnClient
      .listarNfsesDesdeNsu(cert.pfxBuffer, cert.senhaCertificado, titular, {
        nsuInicial: nsuAtual,
        maxConsultas: 25,
        timeoutMs: 18_000
      })
      .catch((err: unknown) => ({ erro: err instanceof Error ? err.message : 'ADN_INDISPONIVEL' }));

    if ('erro' in delta) {
      ultimoErro = delta.erro;
      break;
    }

    const salvos = await persistirLoteNotasAdn(deps, { contaId, medicoId, notas: delta.notas });
    notasNovasTotal += salvos;
    await atualizarCursorAdnConta(deps.pool, {
      contaId,
      medicoId,
      ultimoNsu: delta.ultimoNsuLido,
      maxNsu: delta.maxNsu,
      completo: delta.completo
    });

    completo = delta.completo;
    ultimoErro = delta.erroParcial;
    if (completo || ultimoErro || delta.ultimoNsuLido <= nsuAtual) break;
    nsuAtual = delta.ultimoNsuLido;
  }

  return {
    notasNovas: notasNovasTotal,
    completo,
    ...(notasNovasTotal === 0 && ultimoErro ? { motivoIndisponibilidade: ultimoErro } : {})
  };
}

export async function buscarTomadorNosXmlsEmitidosConta(
  deps: ConsultarTomadorAdnDeps,
  entrada: {
    contaId: string;
    medicoId: string | null;
    nomeBusca?: string | null;
    telefone?: string | null;
    incluirCpfInterno?: boolean;
  }
): Promise<ResultadoConsultaTomadorAdn> {
  const temFiltro = Boolean(entrada.nomeBusca?.trim() || entrada.telefone?.trim());
  // 1. Primeiro consulta índice local (0 chamadas externas e 0 tokens).
  if (temFiltro) {
    const emCache = await buscarTomadorNoIndiceXmlsConta(deps.pool, deps.chaveCriptografia, {
      contaId: entrada.contaId,
      nomeBusca: entrada.nomeBusca,
      telefone: entrada.telefone,
      incluirCpfInterno: entrada.incluirCpfInterno
    });
    if (emCache) {
      const hist = await listarNotasEmitidasAdnConta(deps.pool, {
        contaId: entrada.contaId,
        nomeBusca: entrada.nomeBusca,
        telefone: entrada.telefone,
        limite: 10
      });
      return {
        disponivel: true,
        tomador: emCache,
        notasNovasIndexadas: 0,
        totalNotasIndexadas: hist.totalNotasIndexadas,
        ...(hist.notas.length ? { notasDoTomador: hist.notas } : {})
      };
    }
  }
  if (!entrada.medicoId) {
    return { disponivel: false, tomador: null, notasNovasIndexadas: 0, motivoIndisponibilidade: 'MEDICO_NAO_IDENTIFICADO' };
  }

  // 2. Só sincroniza delta no ADN quando não achou no índice local (ou sem filtro específico).
  const sync = await sincronizarDeltaAdnSeNecessario(deps, entrada.contaId, entrada.medicoId);
  const aposSync = temFiltro && sync.notasNovas > 0
    ? await buscarTomadorNoIndiceXmlsConta(deps.pool, deps.chaveCriptografia, {
        contaId: entrada.contaId,
        nomeBusca: entrada.nomeBusca,
        telefone: entrada.telefone,
        incluirCpfInterno: entrada.incluirCpfInterno
      })
    : null;

  if (aposSync) {
    return {
      disponivel: true,
      tomador: aposSync,
      notasNovasIndexadas: sync.notasNovas,
      sincronizacaoCompleta: sync.completo
    };
  }

  const resumo = await resumirIndiceTomadoresAdn(deps.pool, deps.chaveCriptografia, {
    contaId: entrada.contaId
  });
  const disponivel = !sync.motivoIndisponibilidade || resumo.totalNotasIndexadas > 0;
  return {
    disponivel,
    tomador: null,
    notasNovasIndexadas: sync.notasNovas,
    totalNotasIndexadas: resumo.totalNotasIndexadas,
    sincronizacaoCompleta: sync.completo,
    ...(resumo.tomadoresRecentes.length ? { tomadoresRecentes: resumo.tomadoresRecentes } : {}),
    ...(sync.motivoIndisponibilidade && !disponivel ? { motivoIndisponibilidade: sync.motivoIndisponibilidade } : {})
  };
}
