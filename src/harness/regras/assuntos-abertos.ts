/**
 * Assuntos abertos da conversa (conversas paralelas sem perder contexto).
 * O Planner PROPÕE operações em saída estruturada; este módulo as APLICA de forma determinística.
 * Quem julga "mudou de assunto", "respondeu" ou "voltou" é o modelo; o código só mantém a estrutura.
 */
import { z } from 'zod';
import { statusDadosFiscais, type ContextoUsuario } from './contexto-usuario.js';
import { decidirEtapasOnboarding, type ProfissionalOnboarding } from './etapas-onboarding.js';

export const TIPOS_ASSUNTO = ['onboarding', 'pedido_usuario', 'outro'] as const;
export const ESTADOS_ASSUNTO = ['aberto', 'pausado', 'concluido'] as const;

export const AssuntoAbertoSchema = z.object({
  id: z.string().min(1),
  tipo: z.enum(TIPOS_ASSUNTO),
  titulo: z.string().min(1),
  passo: z.string().nullable().default(null),
  proxima_acao: z.string().nullable().default(null),
  ultima_pergunta_nossa: z.string().nullable().default(null),
  dado_esperado: z.string().nullable().default(null),
  estado: z.enum(ESTADOS_ASSUNTO),
  atualizado_em: z.string()
});
export type AssuntoAberto = z.infer<typeof AssuntoAbertoSchema>;

export const OperacaoAssuntoSchema = z.object({
  op: z.enum(['abrir', 'avancar', 'pausar', 'retomar', 'concluir']),
  /** Obrigatório em avancar/pausar/retomar/concluir (id existente em assuntos_abertos). Em abrir é ignorado: o código cria o id. */
  id: z.string().nullable().default(null),
  tipo: z.enum(TIPOS_ASSUNTO).nullable().default(null),
  titulo: z.string().nullable().default(null),
  passo: z.string().nullable().default(null),
  proxima_acao: z.string().nullable().default(null),
  ultima_pergunta_nossa: z.string().nullable().default(null),
  dado_esperado: z.string().nullable().default(null)
});
export type OperacaoAssunto = z.infer<typeof OperacaoAssuntoSchema>;

const MAX_ATIVOS = 8;
const MAX_CONCLUIDOS = 3;

export interface ResultadoOperacoesAssuntos {
  readonly lista: AssuntoAberto[];
  /** Operações recusadas (id inexistente, abrir sem título, retomar item concluído). Sem conteúdo do usuário. */
  readonly rejeitadas: Array<{ op: OperacaoAssunto['op']; motivo: string }>;
}

/** Aplica, em ordem, as operações propostas. Só um assunto fica 'aberto' (o foco): abrir ou retomar pausa o foco anterior. */
export function aplicarOperacoesAssuntos(atual: readonly AssuntoAberto[], ops: readonly OperacaoAssunto[], agoraIso: string, novoId: () => string): ResultadoOperacoesAssuntos {
  let lista = atual.map(a => ({ ...a }));
  const rejeitadas: ResultadoOperacoesAssuntos['rejeitadas'] = [];
  const pausarFoco = (exceto?: string) => {
    for (const a of lista) if (a.estado === 'aberto' && a.id !== exceto) { a.estado = 'pausado'; a.atualizado_em = agoraIso; }
  };
  for (const o of ops) {
    if (o.op === 'abrir') {
      if (!o.titulo?.trim()) { rejeitadas.push({ op: o.op, motivo: 'abrir sem titulo' }); continue; }
      pausarFoco();
      lista.push({
        id: novoId(), tipo: o.tipo ?? 'outro', titulo: o.titulo.trim(), passo: o.passo, proxima_acao: o.proxima_acao,
        ultima_pergunta_nossa: o.ultima_pergunta_nossa, dado_esperado: o.dado_esperado, estado: 'aberto', atualizado_em: agoraIso
      });
      continue;
    }
    const alvo = o.id ? lista.find(a => a.id === o.id) : undefined;
    if (!alvo) { rejeitadas.push({ op: o.op, motivo: 'id inexistente' }); continue; }
    if (alvo.estado === 'concluido') { rejeitadas.push({ op: o.op, motivo: 'assunto ja concluido' }); continue; }
    if (o.op === 'avancar') {
      if (o.passo !== null) alvo.passo = o.passo;
      if (o.proxima_acao !== null) alvo.proxima_acao = o.proxima_acao;
      if (o.ultima_pergunta_nossa !== null) alvo.ultima_pergunta_nossa = o.ultima_pergunta_nossa;
      if (o.dado_esperado !== null) alvo.dado_esperado = o.dado_esperado;
    } else if (o.op === 'pausar') alvo.estado = 'pausado';
    else if (o.op === 'retomar') { pausarFoco(alvo.id); alvo.estado = 'aberto'; }
    else if (o.op === 'concluir') { alvo.estado = 'concluido'; alvo.proxima_acao = null; alvo.dado_esperado = null; alvo.ultima_pergunta_nossa = null; }
    alvo.atualizado_em = agoraIso;
  }
  const concluidos = lista.filter(a => a.estado === 'concluido').slice(-MAX_CONCLUIDOS);
  const ativos = lista.filter(a => a.estado !== 'concluido').slice(-MAX_ATIVOS);
  lista = [...ativos, ...concluidos];
  return { lista, rejeitadas };
}

const ROTULOS_ONBOARDING: Record<keyof ContextoUsuario['onboarding'], string> = {
  nome_ok: 'nome do profissional no cadastro',
  fiscal_confirmado: 'parâmetros fiscais confirmados pelo médico',
  certificado_valido: 'certificado digital válido',
  cadastro_profissional_aprovado: 'cadastro profissional aprovado',
  whatsapp_conectado: 'WhatsApp do médico conectado'
};

/**
 * Checklist real de coletados/faltantes, calculado do cadastro. Regra de ordem como pendência do Planner:
 * sem conta de contratante, a coleta de dados fica bloqueada e a primeira pendência é criar a conta (com consentimento).
 */
export function montarChecklistCadastro(c: ContextoUsuario, contaContratanteExiste: boolean | 'desconhecido', estado?: { profissionais: readonly ProfissionalOnboarding[]; agendaConectada: boolean | 'desconhecido' }) {
  const fiscais = statusDadosFiscais(c);
  const passos = Object.keys(ROTULOS_ONBOARDING) as Array<keyof ContextoUsuario['onboarding']>;
  const bloqueada = contaContratanteExiste === false;
  return {
    conta_contratante: contaContratanteExiste === 'desconhecido' ? 'desconhecido' : contaContratanteExiste ? 'criada' : 'nao_criada',
    coleta_de_dados_liberada: !bloqueada,
    pendencia_previa: bloqueada ? 'criar a conta do contratante (perguntar se pode criar antes de coletar qualquer dado ou certificado)' : null,
    passos_concluidos: passos.filter(k => c.onboarding[k]).map(k => ROTULOS_ONBOARDING[k]),
    passos_faltantes: passos.filter(k => !c.onboarding[k]).map(k => ROTULOS_ONBOARDING[k]),
    dados_fiscais_coletados: fiscais.coletados,
    dados_fiscais_faltantes: fiscais.faltantes,
    ...decidirEtapasOnboarding({
      agendaConectada: estado?.agendaConectada ?? 'desconhecido',
      profissionais: estado?.profissionais ?? c.medicos_da_conta.map(m => ({ nome: m.nome, certificadoValido: m.certificado_valido, dadosFiscaisConfirmados: c.perfil_fiscal?.confirmado_pelo_medico ?? false }))
    }),
    liberado_para_emitir: c.liberado_para_emitir
  };
}
