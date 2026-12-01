/**
 * Porta de envio dos links seguros do onboarding (agenda, cadastro de profissionais, certificado A1).
 * Contrato espelha DependenciasLinksOnboarding de src/agente/ferramentas-links-onboarding.ts
 * (fix/noto-reset-homolog-conta-candidata). O adaptador real, sobre o cofre do app, envia o link em mensagem
 * própria: a URL nunca volta para o modelo. Nenhum adaptador real está ligado neste branch.
 */
export type TipoLinkOnboarding = 'agenda' | 'certificado' | 'cadastro_profissionais';

export interface ResultadoEnvioLink { readonly ok: boolean; readonly motivo?: string }

export interface PortaLinksOnboarding {
  enviarLinkAgenda(p: { nomeAgenda: string }): Promise<ResultadoEnvioLink>;
  enviarLinkCadastroProfissionais(): Promise<ResultadoEnvioLink>;
  enviarLinkCertificado(p: { medicoNome: string | null }): Promise<ResultadoEnvioLink>;
}
