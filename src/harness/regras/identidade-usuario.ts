/**
 * Identidade do usuário no início da conversa: como ele se chama e como quer ser tratado.
 * O Planner PROPÕE nome/tratamento lidos da conversa (quem entende é o modelo); este módulo só guarda, limita e calcula o estado.
 * A apresentação completa (quem atende, contato depois com outra pessoa) só é liberada ao text_chat com nome e tratamento preenchidos.
 * A primeira mensagem pode cumprimentar e perguntar o nome: isso não é bloqueado.
 */
import { z } from 'zod';

export const IdentidadeUsuarioSchema = z.object({
  nome: z.string().nullable().default(null),
  tratamento: z.string().nullable().default(null)
});
export type IdentidadeUsuario = z.infer<typeof IdentidadeUsuarioSchema>;

/** HIPÓTESE (áudio do Allan, incerto): quem atende e se o contato depois é com outra pessoa. Configurável; padrão desligado. */
export interface ApresentacaoAtendimento {
  readonly quem_atende: string | null;
  readonly contato_depois_com_outra_pessoa: boolean;
}
export const APRESENTACAO_ATENDIMENTO_PADRAO: ApresentacaoAtendimento = { quem_atende: null, contato_depois_com_outra_pessoa: false };

export function lerApresentacaoAtendimento(env: NodeJS.ProcessEnv): ApresentacaoAtendimento {
  return {
    quem_atende: env['HARNESS_APRESENTACAO_QUEM_ATENDE']?.trim() || null,
    contato_depois_com_outra_pessoa: env['HARNESS_APRESENTACAO_OUTRA_PESSOA'] === 'true'
  };
}

const LIMITE = 60;
const limpar = (v: string | null | undefined): string | null => {
  const t = (v ?? '').replace(/\s+/g, ' ').trim().slice(0, LIMITE);
  return t ? t : null;
};

/** Aplica a proposta: só campos preenchidos mudam; null/vazio mantém o valor atual. */
export function aplicarIdentidade(atual: IdentidadeUsuario | undefined, proposta: IdentidadeUsuario | null | undefined): IdentidadeUsuario {
  const base = atual ?? { nome: null, tratamento: null };
  return { nome: limpar(proposta?.nome) ?? base.nome, tratamento: limpar(proposta?.tratamento) ?? base.tratamento };
}

/** Estado entregue ao Planner e ao text_chat. */
export function montarEstadoIdentidade(i: IdentidadeUsuario | undefined, config: ApresentacaoAtendimento = APRESENTACAO_ATENDIMENTO_PADRAO) {
  const id = i ?? { nome: null, tratamento: null };
  const faltam = [...(id.nome ? [] : ['nome']), ...(id.tratamento ? [] : ['forma_de_tratamento'])];
  const completa = faltam.length === 0;
  return {
    nome: id.nome,
    tratamento: id.tratamento,
    faltam,
    apresentacao_completa: completa ? 'liberada' : 'bloqueada_ate_saber_nome_e_tratamento',
    ...(completa ? { apresentacao_atendimento: { ...config, status: 'hipotese_configuravel' } } : {})
  } as const;
}
