/**
 * Ferramentas do Agente Orquestrador para planejar por conta própria ações
 * futuras, retornos únicos e verificações periódicas a cada X minutos/horas,
 * além de listar ou cancelar acompanhamentos quando a missão for concluída.
 */

import { tool } from '@openai/agents';
import { z } from 'zod';
import type { CodigoFerramenta, FerramentaNoto } from './diagnostico.js';
import type { AcaoAgendadaRegistro } from './acoes-agendadas-repositorio.js';
import type { TipoAcaoAgendada } from './regras/normalizar-acao-agendada.js';
import { lerBooleanoFlexivel, schemaBooleanoTool } from './regras/schemas-ferramentas-flexiveis.js';
import { instrumentar } from './harness-eventos.js';

export interface DependenciasAgendaAutonoma {
  agendarRetornoOuVerificacao?: (entrada: {
    tipo: TipoAcaoAgendada;
    motivo: string;
    objetivo: string;
    alvo?: string | null;
    atrasoMinutos: number;
    repetirACadaMinutos?: number | null;
    maxExecucoes?: number | null;
    requerContatoComUsuarioAoDespertar: boolean;
    condicaoParada?: string | null;
  }) => Promise<{ ok: boolean; id?: string | null; acao?: 'criada' | 'atualizada'; executarEmIso?: string; motivo?: string }>;
  listarOuCancelarAgendamentos?: (entrada: {
    acao: 'listar' | 'cancelar';
    agendamentoId?: string | null;
    alvo?: string | null;
    motivo?: string | null;
  }) => Promise<{ ok: boolean; cancelados?: number; agendamentos: readonly AcaoAgendadaRegistro[]; motivo?: string }>;
  cancelarPesquisaAtiva?: (motivo?: string) => Promise<boolean> | boolean;
}

export function criarFerramentasAgendaAutonoma(
  deps: DependenciasAgendaAutonoma,
  registrar: (nome: FerramentaNoto, codigo: CodigoFerramenta, inicio: number) => void
): ReturnType<typeof tool>[] {
  const ferramentas: ReturnType<typeof tool>[] = [];

  if (deps.agendarRetornoOuVerificacao) {
    ferramentas.push(tool({
      name: 'agendar_retorno_ou_verificacao',
      description: 'Agenda um despertar autônomo do próprio Noto (retorno único ou verificação periódica a cada X minutos) quando algo ficar pendente: paciente sem nota/CPF/data, Certificado A1 em aberto, agenda desconectada, emissão aguardando SEFIN ou retorno combinado com o contratante. Nunca use [[RESULTADO_ACAO]].',
      parameters: z.object({
        tipo: z.enum(['agendar_retorno_unico', 'verificar_periodicamente', 'retomar_apos_evento']).describe('Use "verificar_periodicamente" para checar a cada X minutos até concluir; "agendar_retorno_unico" para retorno pontual.'),
        motivo: z.enum([
          'aguardando_cpf_ou_dados_paciente',
          'aguardando_data_ou_comprovante_consulta',
          'aguardando_aprovacao_medico',
          'aguardando_certificado_a1_ou_fiscal',
          'aguardando_conexao_agenda_ou_whatsapp',
          'aguardando_resposta_paciente',
          'monitoramento_periodico_notas_em_aberto',
          'varredura_continuacao_pendente'
        ]),
        objetivo: z.string().trim().min(5).max(500).describe('O que o Noto deve investigar, conferir ou retomar sozinho quando despertar.'),
        alvo: z.string().trim().max(160).nullable().describe('Nome do paciente, médico ou documento alvo (ou null se geral da conta).'),
        atrasoMinutos: z.number().int().min(5).max(10080).describe('Em quantos minutos despertar na primeira vez (ex.: 15, 60, 240, 1440).'),
        repetirACadaMinutos: z.number().int().min(10).max(10080).nullable().describe('Para "verificar_periodicamente", intervalo em minutos entre tentativas (ex.: 60, 180, 1440); null para único.'),
        maxExecucoes: z.number().int().min(1).max(24).nullable().describe('Máximo de execuções automáticas (ex.: 1 para único, 6 para periódico).'),
        requerContatoComUsuarioAoDespertar: schemaBooleanoTool().describe('false para checar nos bastidores primeiro e só avisar o usuário se houver avanço ou bloqueio; true se deve responder/cobrar direto.'),
        condicaoParada: z.string().trim().max(240).nullable().describe('Quando considerar encerrado (ex.: "nota emitida no ADN ou CPF recebido").')
      }),
      async execute(entrada) {
        return await instrumentar('tools-agenda-conferencia', async () => {
          const inicio = Date.now();
          try {
            const r = await deps.agendarRetornoOuVerificacao!({
              ...entrada,
              requerContatoComUsuarioAoDespertar: lerBooleanoFlexivel(entrada.requerContatoComUsuarioAoDespertar)
            });
            registrar('agendar_retorno_ou_verificacao', r.ok ? 'ACAO_AGENDADA_REGISTRADA' : 'FERRAMENTA_INDISPONIVEL', inicio);
            return r;
          } catch {
            registrar('agendar_retorno_ou_verificacao', 'FERRAMENTA_INDISPONIVEL', inicio);
            return { ok: false, motivo: 'AGENDA_AUTONOMA_INDISPONIVEL' };
          }
        }, { tipo: 'ferramenta', resumirEntrada: () => ({ motivo: entrada.motivo, tipo: entrada.tipo }) })();
      }
    }));
  }

  if (deps.listarOuCancelarAgendamentos) {
    ferramentas.push(tool({
      name: 'listar_ou_cancelar_agendamentos',
      description: 'Lista acompanhamentos/retornos autônomos já programados pelo Noto nesta conta ou cancela acompanhamentos e eventual busca em andamento quando o usuário pedir para cancelar ou esquecer a tarefa.',
      parameters: z.object({
        acao: z.enum(['listar', 'cancelar']),
        agendamentoId: z.string().trim().max(80).nullable(),
        alvo: z.string().trim().max(160).nullable(),
        motivo: z.string().trim().max(120).nullable()
      }),
      async execute(entrada) {
        const inicio = Date.now();
        try {
          const buscaCancelada =
            entrada.acao === 'cancelar' && deps.cancelarPesquisaAtiva
              ? Boolean(await Promise.resolve(deps.cancelarPesquisaAtiva(entrada.motivo ?? 'CANCELADO_PELO_USUARIO')).catch(() => false))
              : false;
          const r = await deps.listarOuCancelarAgendamentos!(entrada);
          const cod = entrada.acao === 'cancelar' ? 'ACAO_AGENDADA_CANCELADA' : 'AGENDAMENTOS_CONSULTADOS';
          registrar('listar_ou_cancelar_agendamentos', r.ok ? cod : 'FERRAMENTA_INDISPONIVEL', inicio);
          return { ...r, ...(entrada.acao === 'cancelar' ? { buscaEmAndamentoCancelada: buscaCancelada } : {}) };
        } catch {
          registrar('listar_ou_cancelar_agendamentos', 'FERRAMENTA_INDISPONIVEL', inicio);
          return { ok: false, agendamentos: [], motivo: 'LISTAGEM_AGENDAMENTOS_INDISPONIVEL' };
        }
      }
    }));
  }

  return ferramentas;
}
