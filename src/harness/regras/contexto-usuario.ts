/**
 * Contexto do contratante entregue ao Planner. Espelha, de forma resumida e
 * sem segredos, o que o app principal (main) já sabe da conta: passos do
 * onboarding (consultarStatusOnboarding), preferências do médico e médicos da
 * conta. Fica de fora: CPF/CNPJ completo (só mascarado), e-mail, telefone,
 * número do número do DPS, chaves e conteúdo de certificado. Parâmetros fiscais são só leitura.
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
  /** Parâmetros fiscais do cadastro, SOMENTE LEITURA (mesmos campos de perfilFiscal do main; documento já mascarado). */
  perfil_fiscal: z
    .object({
      razao_social: z.string().nullable(),
      documento_mascarado: z.string().nullable(),
      inscricao_municipal_informada: z.boolean(),
      uf: z.string().nullable(),
      cod_municipio_ibge: z.string().nullable(),
      opcao_simples_nacional: z.enum(['nao_optante', 'mei', 'me_epp']).nullable(),
      aliquota_iss: z.number().nullable(),
      serie_dps_definida: z.boolean(),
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

/** Dados fiscais do cadastro: o que já consta e o que falta. Fonte única para o Planner e para o checklist de cadastro. */
export function statusDadosFiscais(c: ContextoUsuario): { coletados: string[]; faltantes: string[] } {
  const f = c.perfil_fiscal;
  if (!f) return { coletados: [], faltantes: ['todos os parâmetros fiscais'] };
  const itens: Array<[string, boolean]> = [
    ['razão social', Boolean(f.razao_social)],
    ['CPF/CNPJ do prestador', Boolean(f.documento_mascarado)],
    ['inscrição municipal', f.inscricao_municipal_informada],
    ['município/UF de emissão', Boolean(f.uf && f.cod_municipio_ibge)],
    ['regime (Simples Nacional/MEI)', Boolean(f.opcao_simples_nacional)],
    ['alíquota de ISS', f.aliquota_iss !== null],
    ['série do DPS', f.serie_dps_definida],
    ['confirmação dos parâmetros pelo médico', f.confirmado_pelo_medico]
  ];
  return { coletados: itens.filter(i => i[1]).map(i => i[0]), faltantes: itens.filter(i => !i[1]).map(i => i[0]) };
}

/** Visão para o Planner: contexto + pendências calculadas (sem o Planner ter de deduzir). */
export function montarContextoUsuarioParaPlanner(c: ContextoUsuario) {
  const pendencias = (Object.keys(ROTULOS_PENDENCIA) as Array<keyof ContextoUsuario['onboarding']>)
    .filter(k => !c.onboarding[k])
    .map(k => ROTULOS_PENDENCIA[k]);
  const { faltantes } = statusDadosFiscais(c);
  return { ...c, pendencias_para_emitir: pendencias, dados_fiscais_faltantes: faltantes };
}

/** Retrato fixo da conta para o text_noto (text_chat): conduz o onboarding com isso. Já mascarado, sem segredos. */
export function montarContextoContaParaTextChat(c: ReturnType<typeof montarContextoUsuarioParaPlanner>) {
  return {
    nome_exibicao: c.nome_exibicao,
    onboarding_5_passos: c.onboarding,
    liberado_para_emitir: c.liberado_para_emitir,
    pendencias_para_emitir: c.pendencias_para_emitir,
    dados_fiscais_faltantes: c.dados_fiscais_faltantes,
    dados_principais: c.perfil_fiscal,
    preferencias: c.preferencias
  };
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
  perfil_fiscal: {
    razao_social: 'Clínica Teste Homologação LTDA',
    documento_mascarado: '**.***.***/0001-**',
    inscricao_municipal_informada: true,
    uf: 'RS',
    cod_municipio_ibge: '4314902',
    opcao_simples_nacional: 'me_epp',
    aliquota_iss: 2,
    serie_dps_definida: true,
    confirmado_pelo_medico: true
  }
};
