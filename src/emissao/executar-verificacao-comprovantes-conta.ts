/**
 * Adaptador de I/O que resolve a instância WhatsApp conectada da conta no
 * Postgres e executa `verificarComprovantesSemNotaWhatsapp` com espera
 * síncrona (35s) — dando tempo para o dossiê completo voltar ao modelo —
 * e continuação assíncrona no WhatsApp se a análise demorar mais.
 */

import type pg from 'pg';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { AtendimentoAgendaResumo } from '../agenda/filtrar-atendimentos-agenda.js';
import type { EvolutionApiClient } from '../io/evolution/evolution-api-client.js';
import type { AdnNfseClient } from '../io/fiscal/adn-nfse-client.js';
import { extrairTextoPdf } from '../midia/extrair-texto-pdf.js';
import type { PortaLerComprovante } from '../midia/midia-tipos.js';
import { type ResultadoVerificacaoComprovantesWhatsapp } from '../whatsapp/regras/selecionar-comprovantes-sem-nota.js';
import { formatarResumoComprovantesWhatsapp } from '../whatsapp/regras/formatar-resumo-comprovantes.js';
import { buscarDadosConhecidosPacienteConta } from './buscar-historico-paciente-conta.js';
import { chaveAtendimentoSemNota } from './cruzar-comprovante-agenda.js';
import {
  executarBuscaDadosPacienteWhatsappConta,
  registrarContatoDescobertoConta
} from './executar-busca-dados-paciente-conta.js';
import { verificarComprovantesSemNotaWhatsapp } from './verificar-comprovantes-whatsapp.js';

export interface ExecutarVerificacaoComprovantesDeps {
  readonly pool: Pick<pg.Pool, 'query'>;
  readonly evolution: Pick<
    EvolutionApiClient,
    'listarMensagensMidia' | 'listarContatosChats' | 'listarHistoricoCompletoConversa' | 'obterBase64MensagemMidia'
  >;
  readonly lerComprovante: PortaLerComprovante['ler'];
  readonly chaveCriptografia: string;
  readonly pepper: string;
  readonly supabase?: SupabaseClient | null;
  readonly adnClient?: Pick<AdnNfseClient, 'listarNfsesDesdeNsu'> | null;
  readonly obterAtendimentosAgenda?: (
    contaId: string,
    inicioIso: string,
    fimIso: string
  ) => Promise<readonly AtendimentoAgendaResumo[]>;
  readonly timeoutSincronoMs?: number;
}

function janelaIsoUltimosDias(dias: number): { inicioIso: string; fimIso: string } {
  const agoraMs = Date.now();
  const fmt = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' });
  return {
    inicioIso: fmt.format(new Date(agoraMs - dias * 86_400_000)),
    fimIso: fmt.format(new Date(agoraMs + 86_400_000))
  };
}

export async function executarVerificacaoComprovantesConta(
  deps: ExecutarVerificacaoComprovantesDeps,
  entrada: {
    contaId: string;
    dias?: number;
    aoConcluirAssincrono?: (texto: string, sucesso: boolean) => Promise<void>;
  }
): Promise<ResultadoVerificacaoComprovantesWhatsapp> {
  const periodoDias = Math.min(90, Math.max(1, Math.round(entrada.dias ?? 30)));
  const instRes = await deps.pool.query(
    `select nome_instancia
       from public.whatsapp_instancias
      where conta_id = $1 and oficial = false and status = 'conectado' and nome_instancia is not null
      order by conectado_em desc nulls last, criado_em desc
      limit 1`,
    [entrada.contaId]
  ).catch(() => ({ rows: [] as any[] }));

  const instancia = instRes.rows[0]?.nome_instancia ? String(instRes.rows[0].nome_instancia) : '';
  if (!instancia) {
    return {
      ok: false,
      periodoDias,
      conversasAnalisadas: 0,
      comprovantesEncontrados: 0,
      jaComNota: 0,
      pendentesSemNota: [],
      motivo: 'WHATSAPP_NAO_CONECTADO'
    };
  }

  const { inicioIso, fimIso } = janelaIsoUltimosDias(Math.min(Math.max(periodoDias + 15, 30), 60));

  const promessa = verificarComprovantesSemNotaWhatsapp(
    { instancia, dias: periodoDias, maxConversas: 15, maxVerificacoesIa: 12 },
    {
      listarMensagensMidia: (inst, opts) => deps.evolution.listarMensagensMidia(inst, opts),
      listarContatosChats: inst => deps.evolution.listarContatosChats(inst),
      baixarMidia: (inst, msgId) => deps.evolution.obterBase64MensagemMidia(inst, msgId),
      extrairTextoPdf,
      lerComprovante: deps.lerComprovante,
      buscarAtendimentosAgenda: deps.obterAtendimentosAgenda
        ? () => Promise.race([
            deps.obterAtendimentosAgenda!(entrada.contaId, inicioIso, fimIso).catch(() => []),
            new Promise<readonly AtendimentoAgendaResumo[]>(resolve => {
              const t = setTimeout(() => resolve([]), 10_000);
              t.unref();
            })
          ])
        : undefined,
      buscarCadastroPaciente: p => buscarDadosConhecidosPacienteConta(deps.pool, deps.chaveCriptografia, {
        contaId: entrada.contaId,
        pacienteNome: p.nome,
        pacienteTelefone: p.telefone
      }),
      aoIdentificarContato: c => registrarContatoDescobertoConta({
        contaId: entrada.contaId,
        nome: c.nome,
        remoteJid: c.remoteJid,
        telefone: c.telefone
      }),
      buscarDadosHistoricoContato: c => executarBuscaDadosPacienteWhatsappConta(
        {
          pool: deps.pool,
          evolution: deps.evolution,
          chaveCriptografia: deps.chaveCriptografia,
          pepper: deps.pepper,
          supabase: deps.supabase,
          adnClient: deps.adnClient
        },
        {
          contaId: entrada.contaId,
          remoteJid: c.remoteJid,
          telefone: c.telefone,
          nomeBusca: c.nomeReferencia
        }
      ),
      buscarNomePacientePorTelefone: async telefone => {
        const conhecido = await buscarDadosConhecidosPacienteConta(deps.pool, deps.chaveCriptografia, {
          contaId: entrada.contaId,
          pacienteTelefone: telefone
        }).catch(() => null);
        return conhecido?.nome ?? null;
      },
      listarChavesEmitidas: async () => {
        const r = await deps.pool.query(
          `select paciente_nome, data_consulta::text as data_consulta
             from public.noto_casos_emissao
            where conta_id = $1
              and estado in ('autorizada', 'enfileirada')
              and paciente_nome is not null
              and data_consulta is not null`,
          [entrada.contaId]
        ).catch(() => ({ rows: [] as any[] }));
        const set = new Set<string>();
        for (const row of r.rows) {
          set.add(chaveAtendimentoSemNota(String(row.paciente_nome), String(row.data_consulta).slice(0, 10)));
        }
        return set;
      }
    }
  );

  const timeoutMs = deps.timeoutSincronoMs ?? 35_000;
  const limite = Symbol('timeout');
  const corrida = await Promise.race([
    promessa,
    new Promise<typeof limite>(resolve => {
      const t = setTimeout(() => resolve(limite), timeoutMs);
      t.unref();
    })
  ]);

  if (corrida !== limite) return corrida;

  if (entrada.aoConcluirAssincrono) {
    void promessa.then(async res => {
      await entrada.aoConcluirAssincrono!(formatarResumoComprovantesWhatsapp(res), res.ok);
    }).catch(() => undefined);
  }

  return {
    ok: true,
    emAndamento: true,
    periodoDias,
    conversasAnalisadas: 0,
    comprovantesEncontrados: 0,
    jaComNota: 0,
    pendentesSemNota: [],
    aviso: 'A leitura está rodando em segundo plano. Responda curto e natural, sem repetir o pedido do usuário — apenas algo como "Sim, consigo. Aviso assim que terminar." ou "Posso sim. Aviso assim que terminar."'
  };
}
