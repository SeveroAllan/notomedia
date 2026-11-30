/**
 * Contexto do contratante entregue ao Planner. Espelha, de forma resumida e
 * SEM dados sensíveis, o que o app principal (main) já sabe da conta: passos do
 * onboarding (consultarStatusOnboarding), preferências do médico e médicos da
 * conta. Fica de fora: CPF/CNPJ, e-mail, telefone, inscrição municipal, série e
 * número de DPS, chaves e conteúdo de certificado.
 */

import { z } from 'zod';

export const ContextoUsuarioSchema = z.object({
  nome_exibicao: z.string(),
  especialidade: z.string().nullable(),
  /** Médicos da mesma conta (contas com mais de um profissional). */
  medicos_da_conta: z.array(z.object({ nome: z.string(), certificado_valido: z.boolean() })).default([]),
  /** Passos do onboarding (mesmos 5 passos do app principal). */
  onboarding: z.object({
    nome_ok: z.boolean(),
    fiscal_confirmado: z.boolean(),
    certificado_valido: z.boolean(),
    cadastro_profissional_aprovado: z.boolean(),
    whatsapp_conectado: z.boolean()
  }),
  liberado_para_emitir: z.boolean(),
  /** Preferências do médico. */
  preferencias: z.object({
    /** true: pedir CPF faltante direto ao paciente; false: perguntar ao médico no WhatsApp. */
    solicitar_cpf_direto_paciente: z.boolean()
  }),
  /** Resumo fiscal não sensível. */
  perfil_fiscal: z
    .object({
      uf: z.string().nullable(),
      opcao_simples_nacional: z.enum(['nao_optante', 'mei', 'me_epp']).nullable(),
      aliquota_iss: z.number().nullable(),
      confirmado_pelo_medico: z.boolean()
    })
    .nullable()
});

export type ContextoUsuario = z.infer<typeof ContextoUsuarioSchema>;

const ROTULOS_PENDENCIA: Record<keyof ContextoUsuario['onboarding'], string> = {
  nome_ok: 'nome do profissional no cadastro',
  fiscal_confirmado: 'parâmetros fiscais confirmados pelo médico',
  certificado_valido: 'certificado digital válido',
  cadastro_profissional_aprovado: 'cadastro profissional aprovado',
  whatsapp_conectado: 'WhatsApp do médico conectado'
};

/** Visão para o Planner: contexto + pendências calculadas (sem o Planner ter de deduzir). */
export function montarContextoUsuarioParaPlanner(c: ContextoUsuario) {
  const pendencias = (Object.keys(ROTULOS_PENDENCIA) as Array<keyof ContextoUsuario['onboarding']>)
    .filter(k => !c.onboarding[k])
    .map(k => ROTULOS_PENDENCIA[k]);
  return { ...c, pendencias_para_emitir: pendencias };
}

/** Porta: no app real, vem de consultarStatusOnboarding + listarMedicosDaConta do main. */
export interface PortaContextoUsuario {
  obter(tenantId: string, remetenteWhatsapp: string): Promise<ContextoUsuario>;
}

/** Conta de homologação/dados de teste (nenhum dado real). */
export const CONTEXTO_USUARIO_HOMOLOGACAO: ContextoUsuario = {
  nome_exibicao: 'Dra. Teste Homologação',
  especialidade: 'Clínica médica',
  medicos_da_conta: [{ nome: 'Dra. Teste Homologação', certificado_valido: true }],
  onboarding: {
    nome_ok: true,
    fiscal_confirmado: true,
    certificado_valido: true,
    cadastro_profissional_aprovado: true,
    whatsapp_conectado: true
  },
  liberado_para_emitir: true,
  preferencias: { solicitar_cpf_direto_paciente: false },
  perfil_fiscal: { uf: 'RS', opcao_simples_nacional: 'me_epp', aliquota_iss: 2, confirmado_pelo_medico: true }
};
