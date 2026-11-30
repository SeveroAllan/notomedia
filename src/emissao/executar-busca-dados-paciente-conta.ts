/**
 * Adaptador de I/O que resolve a instância WhatsApp conectada da conta no
 * Postgres, consulta o cache de contatos descobertos recentemente (inclusive
 * conversas `@lid` onde o `pushName` difere do nome no Pix) e executa a busca
 * completa de dados fiscais no histórico do contato, salvando o CPF encontrado
 * de forma criptografada em `public.pacientes`.
 */

import type pg from 'pg';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { AdnNfseClient } from '../io/fiscal/adn-nfse-client.js';
import type { EvolutionApiClient } from '../io/evolution/evolution-api-client.js';
import { buscarTomadorNosXmlsEmitidosConta } from '../fiscal/sincronizar-indice-adn-conta.js';
import { extrairTextoPdf } from '../midia/extrair-texto-pdf.js';
import { mascararCpfSeguro, correspondeNomeContato } from '../whatsapp/regras/extrair-dados-pessoais-conversa.js';
import { buscarDadosConhecidosPacienteConta } from './buscar-historico-paciente-conta.js';
import {
  buscarDadosPacienteNoHistoricoWhatsapp,
  type ResultadoBuscaDadosPacienteWhatsapp
} from './buscar-dados-paciente-historico-whatsapp.js';
import { salvarPacienteExtraidoDePdfPostgres } from './salvar-paciente-pdf-postgres.js';

interface ContatoDescobertoCache {
  readonly nome: string;
  readonly remoteJid: string;
  readonly telefone: string | null;
  readonly registradoEmMs: number;
}

const contatosDescobertosPorConta = new Map<string, ContatoDescobertoCache[]>();

export function registrarContatoDescobertoConta(entrada: {
  contaId: string;
  nome: string;
  remoteJid: string;
  telefone: string | null;
}): void {
  const nome = entrada.nome.trim();
  const remoteJid = entrada.remoteJid.trim();
  if (!entrada.contaId || !nome || !remoteJid) return;
  const atuais = contatosDescobertosPorConta.get(entrada.contaId) ?? [];
  const filtrados = atuais.filter(c => c.remoteJid !== remoteJid || c.nome.toLowerCase() !== nome.toLowerCase());
  filtrados.unshift({
    nome,
    remoteJid,
    telefone: entrada.telefone,
    registradoEmMs: Date.now()
  });
  contatosDescobertosPorConta.set(entrada.contaId, filtrados.slice(0, 40));
}

export function buscarContatoDescobertoConta(
  contaId: string,
  nomeBusca?: string | null
): { remoteJid: string; telefone: string | null } | null {
  const lista = contatosDescobertosPorConta.get(contaId);
  if (!lista?.length) return null;
  if (!nomeBusca?.trim()) {
    return { remoteJid: lista[0]!.remoteJid, telefone: lista[0]!.telefone };
  }
  const match = lista.find(c => correspondeNomeContato(nomeBusca, c.nome));
  return match ? { remoteJid: match.remoteJid, telefone: match.telefone } : null;
}

export interface ExecutarBuscaDadosPacienteDeps {
  readonly pool: Pick<pg.Pool, 'query'>;
  readonly evolution: Pick<
    EvolutionApiClient,
    'listarHistoricoCompletoConversa' | 'listarContatosChats' | 'obterBase64MensagemMidia'
  >;
  readonly chaveCriptografia: string;
  readonly pepper: string;
  readonly supabase?: SupabaseClient | null;
  readonly adnClient?: Pick<AdnNfseClient, 'listarNfsesDesdeNsu'> | null;
}

export async function executarBuscaDadosPacienteWhatsappConta(
  deps: ExecutarBuscaDadosPacienteDeps,
  entrada: {
    contaId: string;
    nomeBusca?: string | null;
    telefone?: string | null;
    remoteJid?: string | null;
    incluirCpfInterno?: boolean;
  }
): Promise<ResultadoBuscaDadosPacienteWhatsapp> {
  const [medRes, instRes, conhecidoDb] = await Promise.all([
    deps.pool.query(
      'select id from public.medicos where conta_id = $1 order by criado_em asc limit 1',
      [entrada.contaId]
    ).catch(() => ({ rows: [] as any[] })),
    deps.pool.query(
      `select nome_instancia
         from public.whatsapp_instancias
        where conta_id = $1 and oficial = false and status = 'conectado' and nome_instancia is not null
        order by conectado_em desc nulls last, criado_em desc
        limit 1`,
      [entrada.contaId]
    ).catch(() => ({ rows: [] as any[] })),
    entrada.nomeBusca || entrada.telefone
      ? buscarDadosConhecidosPacienteConta(deps.pool as pg.Pool, deps.chaveCriptografia, {
          contaId: entrada.contaId,
          pacienteNome: entrada.nomeBusca ?? null,
          pacienteTelefone: entrada.telefone ?? null
        }).catch(() => null)
      : Promise.resolve(null)
  ]);

  const instancia = instRes.rows[0]?.nome_instancia ? String(instRes.rows[0].nome_instancia) : '';
  const medicoId = medRes.rows[0]?.id ? String(medRes.rows[0].id) : null;
  const doCache = !entrada.remoteJid
    ? buscarContatoDescobertoConta(entrada.contaId, entrada.nomeBusca)
    : null;

  if (!instancia && conhecidoDb?.cpf) {
    return {
      ok: true,
      encontrado: true,
      cpfEncontrado: true,
      ...(entrada.incluirCpfInterno ? { cpf: conhecidoDb.cpf } : {}),
      cpfMascarado: mascararCpfSeguro(conhecidoDb.cpf),
      nomeCompleto: conhecidoDb.nome,
      email: null,
      cep: null,
      telefone: conhecidoDb.telefone,
      origem: 'mensagem_conversa',
      mensagensAnalisadas: 0,
      salvoNoCadastro: true
    };
  }

  const historico = await buscarDadosPacienteNoHistoricoWhatsapp(
    {
      contaId: entrada.contaId,
      medicoId,
      instancia,
      remoteJid: entrada.remoteJid ?? doCache?.remoteJid ?? null,
      telefone: entrada.telefone ?? conhecidoDb?.telefone ?? doCache?.telefone ?? null,
      nomeBusca: entrada.nomeBusca ?? null
    },
    {
      listarHistoricoCompletoConversa: (inst, jid, opts) =>
        deps.evolution.listarHistoricoCompletoConversa(inst, jid, opts),
      listarContatosChats: inst => deps.evolution.listarContatosChats(inst),
      baixarMidia: (inst, msgId) => deps.evolution.obterBase64MensagemMidia(inst, msgId),
      extrairTextoPdf,
      buscarTomadorXmlsEmitidos: alvo => buscarTomadorNosXmlsEmitidosConta(
        {
          pool: deps.pool,
          supabase: deps.supabase,
          adnClient: deps.adnClient,
          chaveCriptografia: deps.chaveCriptografia,
          pepper: deps.pepper
        },
        {
          contaId: entrada.contaId,
          medicoId,
          nomeBusca: alvo.nomeBusca,
          telefone: alvo.telefone,
          incluirCpfInterno: true
        }
      ),
      salvarPaciente: p => salvarPacienteExtraidoDePdfPostgres(
        deps.pool as pg.Pool,
        { chaveCriptografia: deps.chaveCriptografia, pepper: deps.pepper },
        p
      )
    }
  );

  const cpfFinal = historico.cpf ?? conhecidoDb?.cpf ?? null;
  const resultado: ResultadoBuscaDadosPacienteWhatsapp = cpfFinal && !historico.cpfEncontrado
    ? {
        ...historico,
        encontrado: true,
        cpfEncontrado: true,
        cpf: cpfFinal,
        cpfMascarado: mascararCpfSeguro(cpfFinal),
        nomeCompleto: historico.nomeCompleto ?? conhecidoDb?.nome ?? null,
        salvoNoCadastro: true
      }
    : historico;

  if (entrada.incluirCpfInterno) return resultado;
  const { cpf: _omitido, ...seguroParaAgente } = resultado;
  return seguroParaAgente;
}
