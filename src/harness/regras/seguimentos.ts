/**
 * Seguimentos: o Noto volta sozinho (lembrete, resultado de tarefa, assunto parado). O Planner PROPÕE; o código aplica e decide o disparo.
 * Janela, frequência e tetos são CONFIGURÁVEIS por usuário (acordados com o contratante); os padrões abaixo são só de TESTE, conservadores.
 * Modo padrão: 'seco' (agenda e registra, não envia). Envio real só com ordem do Allan.
 */
import { z } from 'zod';

export const GATILHOS_SEGUIMENTO = ['agendado', 'tarefa_pendente', 'assunto_parado'] as const;

export const NATUREZAS_SEGUIMENTO = ['obrigatorio', 'discricionario'] as const;

export const SeguimentoSchema = z.object({
  id: z.string().min(1),
  gatilho: z.enum(GATILHOS_SEGUIMENTO),
  /** obrigatorio: o harness chama, sem decisão. discricionario: passa pela porta de decisão com nota. */
  natureza: z.enum(NATUREZAS_SEGUIMENTO).default('obrigatorio'),
  /** Nota (0 a 1) da porta de decisão e motivo da devolução ao planner, quando discricionário. */
  nota: z.number().nullable().default(null),
  motivo_devolucao: z.string().nullable().default(null),
  /** assunto_id, tarefa_id ou pedido_id de origem: evita duplicar o mesmo seguimento. */
  origem_id: z.string().nullable().default(null),
  remetente: z.string(),
  quando: z.string(),
  motivo: z.string(),
  estado: z.enum(['agendado', 'disparado', 'cancelado', 'devolvido_ao_planner']),
  sem_resposta: z.number().int().default(0),
  criado_em: z.string(),
  disparado_em: z.string().nullable().default(null),
  /** true: só registrado (modo seco), nada foi enviado. */
  seco: z.boolean().default(false)
});
export type Seguimento = z.infer<typeof SeguimentoSchema>;

export const OperacaoSeguimentoSchema = z.object({
  op: z.enum(['agendar', 'cancelar']),
  id: z.string().nullable().default(null),
  origem_id: z.string().nullable().default(null),
  quando: z.string().nullable().default(null),
  motivo: z.string().nullable().default(null)
});
export type OperacaoSeguimento = z.infer<typeof OperacaoSeguimentoSchema>;

export const ConfigSeguimentosSchema = z.object({
  modo: z.enum(['seco', 'real']).default('seco'),
  fuso: z.string().default('America/Sao_Paulo'),
  janela_inicio: z.string().regex(/^\d{2}:\d{2}$/).default('09:00'),
  janela_fim: z.string().regex(/^\d{2}:\d{2}$/).default('18:00'),
  frequencia_min_minutos: z.number().int().min(5).max(1440).default(60),
  max_por_dia: z.number().int().min(1).max(20).default(2),
  parar_apos_sem_resposta: z.number().int().min(1).max(10).default(2),
  assunto_parado_horas: z.number().int().min(1).max(720).default(24),
  /** Discricionário só chama com nota >= limiar. Padrão de TESTE conservador. */
  limiar_discricionario: z.number().min(0.5).max(1).default(0.9)
});
export type ConfigSeguimentos = z.infer<typeof ConfigSeguimentosSchema>;
export const AjusteSeguimentosSchema = z.object({
  janela_inicio: z.string().nullable().default(null),
  janela_fim: z.string().nullable().default(null),
  frequencia_min_minutos: z.number().nullable().default(null),
  max_por_dia: z.number().nullable().default(null),
  parar_apos_sem_resposta: z.number().nullable().default(null),
  assunto_parado_horas: z.number().nullable().default(null),
  limiar_discricionario: z.number().nullable().default(null)
});
export type AjusteSeguimentos = z.infer<typeof AjusteSeguimentosSchema>;
/** Janela de TESTE aberta pelo operador (ex.: HARNESS_SEGUIMENTOS_JANELA_TESTE=00:00-23:59). Inválida = ignora e mantém 09:00-18:00. */
function janelaDeTeste(env: NodeJS.ProcessEnv): Partial<ConfigSeguimentos> {
  const m = /^(\d{2}:\d{2})-(\d{2}:\d{2})$/.exec(env['HARNESS_SEGUIMENTOS_JANELA_TESTE'] ?? '');
  return m ? { janela_inicio: m[1]!, janela_fim: m[2]! } : {};
}
export const CONFIG_SEGUIMENTOS_PADRAO_TESTE: ConfigSeguimentos = ConfigSeguimentosSchema.parse(janelaDeTeste(process.env));

/** Ajuste proposto pelo Planner só depois de acordo explícito do contratante; o código valida os limites e ignora o inválido. */
export function aplicarAjusteConfig(atual: ConfigSeguimentos, ajuste: Record<string, unknown> | null | undefined): ConfigSeguimentos {
  if (!ajuste) return atual;
  const { modo: _ignorado, ...semModo } = ajuste; // o modo (seco/real) nunca é alterado pelo modelo
  const r = ConfigSeguimentosSchema.safeParse({ ...atual, ...Object.fromEntries(Object.entries(semModo).filter(([, v]) => v !== null && v !== undefined)) });
  return r.success ? r.data : atual;
}

const MAX_SEGUIMENTOS = 20;

export function aplicarOperacoesSeguimentos(atual: readonly Seguimento[], ops: readonly OperacaoSeguimento[], remetente: string, agoraIso: string, novoId: () => string) {
  let lista = atual.map(s => ({ ...s }));
  const rejeitadas: Array<{ op: OperacaoSeguimento['op']; motivo: string }> = [];
  for (const o of ops) {
    if (o.op === 'cancelar') {
      const alvo = lista.find(s => s.id === o.id);
      if (!alvo) { rejeitadas.push({ op: o.op, motivo: 'id inexistente' }); continue; }
      alvo.estado = 'cancelado';
      continue;
    }
    const t = o.quando ? Date.parse(o.quando) : NaN;
    if (!Number.isFinite(t)) { rejeitadas.push({ op: o.op, motivo: 'quando invalido' }); continue; }
    if (!o.motivo?.trim()) { rejeitadas.push({ op: o.op, motivo: 'sem motivo' }); continue; }
    lista.push({ id: novoId(), gatilho: 'agendado', natureza: 'obrigatorio', nota: null, motivo_devolucao: null, origem_id: o.origem_id, remetente, quando: new Date(t).toISOString(), motivo: o.motivo.trim().slice(0, 120), estado: 'agendado', sem_resposta: 0, criado_em: agoraIso, disparado_em: null, seco: false });
  }
  const ativos = lista.filter(s => s.estado === 'agendado');
  const resto = lista.filter(s => s.estado !== 'agendado').slice(-5);
  return { lista: [...resto, ...ativos].slice(-MAX_SEGUIMENTOS), rejeitadas };
}
