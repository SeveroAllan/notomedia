/**
 * Contexto comum versionado do Planner e do text_chat.
 *
 * Separado em três blocos:
 * - estavel: preparado para cache de prefixo, com hash próprio;
 * - dinamico: reconstruído a cada turno/geração;
 * - recuperado_sob_demanda: ponto de extensão para memória longa, sem anunciar
 *   integração real antes que ela exista.
 */

import { createHash } from 'node:crypto';
import { CAPACIDADES_RUNTIME_HARNESS } from './capacidades-runtime.js';
import { CATALOGO_TOOLS_HARNESS } from './harness-config.js';
import { montarContextoContaParaTextChat, type ContextoUsuario } from './contexto-usuario.js';
import type { TurnoEntrada } from './harness-schemas.js';
import type { EstadoContaThread, EstadoTrabalhoConversa, ItemTrabalhoVisivel, MensagemMemoriaRecente } from '../io/checkpointer-harness.js';

export const REGISTRO_SKILLS_HARNESS = [
  {
    id: 'triagem-whatsapp-nf',
    finalidade: 'Executar triagem de conversa e conferência fiscal de um paciente/contato identificado.',
    quando_usar: 'Somente quando houver subtarefa de leitura/ação com alvo identificado.',
    consumidor: 'subagente',
    conteudo_completo_para: 'subagente',
    fonte: 'simulada nesta branch',
    limites: 'Não é fonte real, não lista pacientes e não conta notas por período.'
  },
  {
    id: 'onboarding',
    finalidade: 'Conduzir cadastro, conexão e pré-requisitos da conta com segurança.',
    quando_usar: 'Quando o assunto for cadastro/conexão ou a conta tiver pendência relevante.',
    consumidor: 'text_chat',
    conteudo_completo_para: 'text_chat, somente no turno necessário',
    fonte: 'roteiro operacional',
    limites: 'Não coleta segredos pela conversa e não substitui portas reais de conta/conexão.'
  }
] as const;

interface ContextoUsuarioPlanner extends ContextoUsuario {
  readonly pendencias_para_emitir: readonly string[];
  readonly dados_fiscais_faltantes: readonly string[];
}

export interface EntradaContextoComumHarness {
  readonly turno: TurnoEntrada;
  readonly estadoConta: EstadoContaThread;
  readonly contextoUsuario: ContextoUsuarioPlanner;
  readonly memoriaRecente: readonly MensagemMemoriaRecente[];
  readonly estadoTrabalho: EstadoTrabalhoConversa;
  readonly pendenciasSemSatisfacao: readonly unknown[];
  readonly mensagensEmBuffer: readonly { id: string; texto: string }[];
  readonly versaoContexto: number;
  readonly pedidosSemResposta?: readonly { pedido: string; descartado_em: string }[];
  readonly agoraIso?: string;
  readonly conexaoWhatsapp?: { status: string; detalhe?: string | null } | null;
}

function compactarTrabalho(t: ItemTrabalhoVisivel) {
  return {
    subtarefa_id: t.subtarefa_id,
    titulo: t.titulo,
    objetivo: t.objetivo,
    permissoes: t.permissoes,
    resumo_resultado: t.resumo_resultado
  };
}

function registrarTools() {
  const escopos = new Map(CAPACIDADES_RUNTIME_HARNESS.tools_executaveis.map(t => [t.nome, t]));
  return CATALOGO_TOOLS_HARNESS.map(tool => {
    const escopo = escopos.get(tool.nome);
    return {
      nome: tool.nome,
      finalidade: tool.descricao,
      permissao: tool.permissaoExigida,
      risco: tool.risco,
      exige_idempotencia: tool.exigeIdempotencia,
      implementado: Boolean(escopo),
      fonte: escopo?.fonte ?? 'indisponivel',
      requer: escopo?.requer ?? null,
      nao_cobre: escopo?.nao_cobre ?? 'não implementado nesta versão',
      oferecer_ao_usuario: escopo?.oferecer_ao_usuario ?? false
    };
  });
}

export function montarContextoComumHarness(e: EntradaContextoComumHarness) {
  const contaBase = montarContextoContaParaTextChat(e.contextoUsuario);
  const conta = {
    ...contaBase,
    onboarding_5_passos: {
      ...contaBase.onboarding_5_passos,
      whatsapp_conectado: e.estadoConta.whatsapp_web_conectado
    }
  };
  const estavel = {
    conta,
    usuario_atual: {
      remetente_whatsapp: e.turno.remetente_whatsapp,
      nome_exibicao: e.contextoUsuario.nome_exibicao,
      especialidade: e.contextoUsuario.especialidade,
      medicos_da_conta: e.contextoUsuario.medicos_da_conta,
      medico_selecionado: null,
      papel: 'contratante',
      permissoes_autorizacao: null
    },
    preferencias: e.contextoUsuario.preferencias,
    tools: registrarTools(),
    skills: REGISTRO_SKILLS_HARNESS
  };
  const ultimaMensagem = e.turno.mensagens_acumuladas.at(-1) ?? null;
  const dinamico = {
    agora_iso: e.agoraIso ?? new Date().toISOString(),
    timezone: process.env.HARNESS_TIMEZONE || 'America/Sao_Paulo',
    thread_id: e.turno.thread_id,
    tenant_id: e.turno.tenant_id,
    estado_conta: e.estadoConta,
    memoria_recente: e.memoriaRecente,
    tarefas: {
      em_andamento: e.estadoTrabalho.em_andamento.map(compactarTrabalho),
      concluido_aguardando_resposta: e.estadoTrabalho.concluido_aguardando_resposta.map(compactarTrabalho),
      finalizado: e.estadoTrabalho.finalizado.map(compactarTrabalho)
    },
    mensagens_em_buffer: e.mensagensEmBuffer,
    pendencias_sem_satisfacao: e.pendenciasSemSatisfacao,
    pedidos_sem_resposta: e.pedidosSemResposta ?? [],
    conexao_whatsapp: e.conexaoWhatsapp ?? null
  };
  return {
    versao_contexto_comum: 1,
    estavel,
    dinamico,
    frescura: {
      turno_id: ultimaMensagem?.message_id ?? e.turno.thread_id,
      versao_contexto: e.versaoContexto,
      ultima_mensagem_recebida_id: ultimaMensagem?.message_id ?? null,
      ultima_mensagem_recebida_em: ultimaMensagem?.timestamp ?? null,
      memoria_recente_ate: e.memoriaRecente.at(-1)?.timestamp ?? null,
      hash_contexto_estavel: createHash('sha256').update(JSON.stringify(estavel)).digest('hex').slice(0, 16)
    },
    recuperado_sob_demanda: {
      memoria_longo_prazo: {
        status: 'nao_integrada',
        resumo: null,
        fontes: []
      }
    }
  };
}

export type ContextoComumHarness = ReturnType<typeof montarContextoComumHarness>;
