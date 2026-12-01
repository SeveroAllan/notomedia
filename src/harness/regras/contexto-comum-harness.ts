/**
 * Contexto comum versionado do Planner e do text_chat.
 *
 * Separado em três blocos:
 * - estavel: preparado para cache de prefixo, com hash próprio;
 * - dinamico: reconstruído a cada turno/geração;
 * - recuperado_sob_demanda: ponto de extensão para memória longa, sem anunciar
 *   integração real antes que ela exista.
 */

import type { memoriaParaContexto } from './memoria-pessoa.js';
import type { montarLimitesDoTurno } from './limites-do-turno.js';
import type { montarEstadoIdentidade } from './identidade-usuario.js';
import { createHash } from 'node:crypto';
import { CAPACIDADES_RUNTIME_HARNESS, type CapacidadesRuntime } from './capacidades-runtime.js';
import { CATALOGO_TOOLS_HARNESS } from './harness-config.js';
import { montarContextoContaParaTextChat, type ContextoUsuario } from './contexto-usuario.js';
import type { TurnoEntrada } from './harness-schemas.js';
import type { EstadoContaThread, EstadoTrabalhoConversa, ItemTrabalhoVisivel, MensagemMemoriaRecente } from '../io/checkpointer-harness.js';
import type { AssuntoAberto, montarChecklistCadastro } from './assuntos-abertos.js';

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

/** Skills com a fonte declarada pelas capacidades em vigor, nunca um aviso global de simulação. */
export function registrarSkills(cap: CapacidadesRuntime = CAPACIDADES_RUNTIME_HARNESS) {
  const c = cap.fontes_dominio.conversas.fonte;
  const n = cap.fontes_dominio.notas.fonte;
  if (c === 'simulada' && n === 'simulada') return REGISTRO_SKILLS_HARNESS;
  return REGISTRO_SKILLS_HARNESS.map(sk => sk.id !== 'triagem-whatsapp-nf' ? sk : {
    ...sk,
    fonte: `conversas: ${c}; notas: ${n}`,
    limites: `Conversas ${c === 'real' ? 'reais, só de contato identificado e autorizado' : 'simuladas'}; notas ${n === 'real' ? 'reais' : 'simuladas'}. Não lista pacientes e não conta notas por período.`
  });
}

interface ContextoUsuarioPlanner extends ContextoUsuario {
  readonly pendencias_para_emitir: readonly string[];
  readonly dados_fiscais_faltantes: readonly string[];
}

export interface EntradaContextoComumHarness {
  readonly capacidades?: CapacidadesRuntime;
  readonly turno: TurnoEntrada;
  readonly estadoConta: EstadoContaThread;
  readonly contextoUsuario: ContextoUsuarioPlanner;
  readonly memoriaRecente: readonly MensagemMemoriaRecente[];
  readonly estadoTrabalho: EstadoTrabalhoConversa;
  readonly pendenciasSemSatisfacao: readonly unknown[];
  readonly mensagensEmBuffer: readonly { id: string; texto: string }[];
  readonly versaoContexto: number;
  readonly ofertasPendentes?: readonly { id: string; acao: string; estado: string; criada_em: string }[];
  readonly pedidosSemResposta?: readonly { id: string; pedido: string; descartado_em: string }[];
  readonly agoraIso?: string;
  readonly assuntosAbertos?: readonly AssuntoAberto[];
  readonly checklistCadastro?: ReturnType<typeof montarChecklistCadastro>;
  readonly memoriaPessoa?: ReturnType<typeof memoriaParaContexto>;
  readonly seguimentos?: { config: unknown; agendados: readonly { id: string; quando: string; motivo: string }[]; devolvidos_ao_planner?: readonly unknown[] };
  readonly limitesDoTurno?: ReturnType<typeof montarLimitesDoTurno>;
  readonly identidadeUsuario?: ReturnType<typeof montarEstadoIdentidade>;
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

function registrarTools(cap: CapacidadesRuntime = CAPACIDADES_RUNTIME_HARNESS) {
  const escopos = new Map(cap.tools_executaveis.map(t => [t.nome, t]));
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

/** Separa três fatos que não são o mesmo: canal de conversa aberto, leitura de conversas/notas ligada e emissão em homologação. */
export function montarFontesLeitura(canalAberto: boolean, cap: CapacidadesRuntime = CAPACIDADES_RUNTIME_HARNESS) {
  const f = cap.fontes_dominio;
  const fonte = (nome: 'conversas' | 'notas') => {
    const real = f[nome].fonte === 'real';
    return {
      leitura_ativa: real && canalAberto,
      motivo_se_inativa: real
        ? (canalAberto ? null : 'WhatsApp Web não está conectado: conectar é o passo que falta')
        : 'leitura disponível depois que a pessoa conectar o WhatsApp dela no onboarding; é o próximo passo natural, não um bloqueio'
    };
  };
  return {
    canal_conversa_aberto: canalAberto,
    conversas: fonte('conversas'),
    notas: fonte('notas'),
    emissao: { modo: f.emissao, observacao: 'homologação limita só a emissão de nota real; não limita conversar, conduzir o onboarding, lembrar nem agendar retornos, e só se fala disso quando a pessoa pedir nota' }
  };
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
      // Sem fonte de autoridade nesta branch: desconhecido explícito. Estar na allowlist de teste não prova papel nem permissão.
      medico_selecionado: 'desconhecido_sem_fonte',
      papel: 'desconhecido_sem_fonte',
      permissoes_autorizacao: 'desconhecido_sem_fonte'
    },
    preferencias: e.contextoUsuario.preferencias,
    tools: registrarTools(e.capacidades),
    skills: registrarSkills(e.capacidades),
    // Lista fechada do que pode ser oferecido ao usuário. Vazia = não oferecer nenhuma consulta/ação.
    ofertas_permitidas: [...(e.capacidades ?? CAPACIDADES_RUNTIME_HARNESS).ofertas_ao_usuario],
    acoes_oferecer_estruturadas: ['conectar_whatsapp_web']
  };
  const ultimaMensagem = e.turno.mensagens_acumuladas.at(-1) ?? null;
  const dinamico = {
    agora_iso: e.agoraIso ?? new Date().toISOString(),
    timezone: process.env.HARNESS_TIMEZONE || 'America/Sao_Paulo',
    thread_id: e.turno.thread_id,
    tenant_id: e.turno.tenant_id,
    estado_conta: e.estadoConta,
    fontes_leitura: montarFontesLeitura(e.estadoConta.whatsapp_web_conectado, e.capacidades),
    memoria_recente: e.memoriaRecente,
    tarefas: {
      em_andamento: e.estadoTrabalho.em_andamento.map(compactarTrabalho),
      concluido_aguardando_resposta: e.estadoTrabalho.concluido_aguardando_resposta.map(compactarTrabalho),
      finalizado: e.estadoTrabalho.finalizado.map(compactarTrabalho)
    },
    mensagens_em_buffer: e.mensagensEmBuffer,
    pendencias_sem_satisfacao: e.pendenciasSemSatisfacao,
    pedidos_sem_resposta: e.pedidosSemResposta ?? [],
    assuntos_abertos: (e.assuntosAbertos ?? []).filter(a => a.estado !== 'concluido'),
    checklist_cadastro: e.checklistCadastro ?? null,
    identidade_usuario: e.identidadeUsuario ?? null,
    limites_do_turno: e.limitesDoTurno ?? null,
    memoria_pessoa: e.memoriaPessoa ?? [],
    seguimentos: e.seguimentos ?? null,
    ofertas_pendentes: (e.ofertasPendentes ?? []).map(o => ({ id: o.id, acao: o.acao, estado: o.estado, criada_em: o.criada_em })),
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

/** Resumo estrutural (sem conteúdo privado) do contexto comum dentro de um prompt realmente enviado ao modelo. */
export function resumirContextoComumEnviado(userPrompt: string): Record<string, unknown> | null {
  let obj: Record<string, any>;
  try { obj = JSON.parse(userPrompt.split('\n')[0] ?? ''); } catch { return null; }
  const c = obj?.contexto_comum;
  if (!c || typeof c !== 'object') return null;
  const tam = (v: unknown) => (Array.isArray(v) ? v.length : v && typeof v === 'object' ? Object.keys(v).length : v == null ? 0 : 1);
  return {
    papel: 'pedido_consolidado' in obj ? 'planner' : 'fase' in obj ? 'text_chat' : 'outro',
    blocos: Object.keys(c),
    estavel: Object.fromEntries(Object.entries(c.estavel ?? {}).map(([k, v]) => [k, tam(v)])),
    dinamico: Object.fromEntries(Object.entries(c.dinamico ?? {}).map(([k, v]) => [k, tam(v)])),
    usuario_atual_autoridade: { papel: c.estavel?.usuario_atual?.papel, permissoes: c.estavel?.usuario_atual?.permissoes_autorizacao },
    versao_contexto: c.frescura?.versao_contexto,
    hash_estavel: c.frescura?.hash_contexto_estavel,
    memoria_longa: c.recuperado_sob_demanda?.memoria_longo_prazo?.status,
    entrega_text_chat: 'entrega_text_chat' in obj
  };
}
