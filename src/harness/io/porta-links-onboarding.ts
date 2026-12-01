/**
 * Porta de envio dos links seguros do onboarding (agenda, cadastro de profissionais, certificado A1).
 * Contrato espelha DependenciasLinksOnboarding de src/agente/ferramentas-links-onboarding.ts
 * (fix/noto-reset-homolog-conta-candidata). O adaptador real, sobre o cofre do app, envia o link em mensagem
 * própria: a URL nunca volta para o modelo. Nenhum adaptador real está ligado neste branch.
 */
export type TipoLinkOnboarding = 'agenda' | 'certificado' | 'cadastro_profissionais';

export interface ResultadoEnvioLink { readonly ok: boolean; readonly motivo?: string }

/** Contexto do turno: para quem o link vai e como o harness o entrega (envio real do harness, em balão próprio). */
export interface ContextoEnvioLink {
  readonly destinatario: string;
  readonly enviarTexto: (texto: string) => Promise<boolean>;
}

export interface PortaLinksOnboarding {
  enviarLinkAgenda(p: ContextoEnvioLink & { nomeAgenda: string }): Promise<ResultadoEnvioLink>;
  enviarLinkCadastroProfissionais(p: ContextoEnvioLink): Promise<ResultadoEnvioLink>;
  enviarLinkCertificado(p: ContextoEnvioLink & { medicoNome: string | null }): Promise<ResultadoEnvioLink>;
}
