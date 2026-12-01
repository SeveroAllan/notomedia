/**
 * Etapas pendentes do onboarding, calculadas do cadastro. Regra portada de decidirProximoPassoOnboarding
 * (fix/noto-reset-homolog-conta-candidata, src/agente/estado-prontidao-conta.ts): todas as pendentes em paralelo,
 * para não travar o atendimento num item adiado. Sem fonte de agenda neste harness, agenda só entra se informada.
 */
export type EtapaOnboarding = 'conectar_agenda' | 'cadastrar_profissionais' | 'enviar_certificados' | 'confirmar_dados_fiscais';

export interface ProfissionalOnboarding { readonly nome: string; readonly certificadoValido: boolean; readonly dadosFiscaisConfirmados: boolean }

export function decidirEtapasOnboarding(e: { agendaConectada: boolean | 'desconhecido'; profissionais: readonly ProfissionalOnboarding[] }) {
  const pendentes: EtapaOnboarding[] = [];
  if (e.agendaConectada === false) pendentes.push('conectar_agenda');
  if (e.profissionais.length === 0) pendentes.push('cadastrar_profissionais');
  if (e.profissionais.some(p => !p.certificadoValido)) pendentes.push('enviar_certificados');
  if (e.profissionais.some(p => p.certificadoValido && !p.dadosFiscaisConfirmados)) pendentes.push('confirmar_dados_fiscais');
  return { etapas_pendentes: pendentes, proxima_etapa: pendentes[0] ?? 'pronto' };
}
