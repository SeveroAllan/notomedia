/**
 * Carregamento sob demanda da skill de onboarding: só entra no input do sintetizador
 * quando o turno é de cadastro, para não gastar token nas demais conversas.
 */

import type { PlannerDecisao } from './harness-schemas.js';

export interface ContaParaOnboarding {
  readonly liberado_para_emitir: boolean;
  readonly dados_fiscais_faltantes: readonly string[];
}

export function turnoPrecisaDeOnboarding(params: {
  classificacao: PlannerDecisao['classificacao_assunto'];
  conta: ContaParaOnboarding;
}): boolean {
  if (params.classificacao === 'fora_de_escopo_pessoal') return false;
  if (params.classificacao === 'onboarding_conexao_wpp') return true;
  // Conta ainda sem cadastro completo: toda conversa (inclusive o primeiro "oi") é chance de seguir o cadastro.
  return !params.conta.liberado_para_emitir || params.conta.dados_fiscais_faltantes.length > 0;
}

/** Skill para o input do sintetizador, ou null quando o turno não é de cadastro. */
export function skillOnboardingSeNecessaria(params: Parameters<typeof turnoPrecisaDeOnboarding>[0] & { skillMd: string }): string | null {
  return turnoPrecisaDeOnboarding(params) ? params.skillMd : null;
}
