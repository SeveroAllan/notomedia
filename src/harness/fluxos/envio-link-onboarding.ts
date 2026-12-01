import type { PortaLinksOnboarding, TipoLinkOnboarding } from '../io/porta-links-onboarding.js';

export type StatusEnvioLink = 'enviado' | 'falhou' | 'indisponivel' | 'bloqueado_sem_conta';
export interface ResultadoLinkOnboarding { readonly tipo: TipoLinkOnboarding; readonly status: StatusEnvioLink; readonly motivo?: string }

/** Executa o envio pedido pelo planner. Guardas estruturais: sem conta do contratante nada é enviado; sem porta é indisponível. */
export async function executarEnvioLinkOnboarding(p: {
  porta?: PortaLinksOnboarding;
  tipo: TipoLinkOnboarding | 'nenhum';
  nomeAgenda: string | null;
  medicoNome: string | null;
  contaContratanteExiste: boolean | 'desconhecido';
}): Promise<ResultadoLinkOnboarding | null> {
  if (p.tipo === 'nenhum') return null;
  if (p.contaContratanteExiste === false) return { tipo: p.tipo, status: 'bloqueado_sem_conta' };
  if (!p.porta) return { tipo: p.tipo, status: 'indisponivel' };
  try {
    const r = p.tipo === 'agenda'
      ? (p.nomeAgenda ? await p.porta.enviarLinkAgenda({ nomeAgenda: p.nomeAgenda }) : { ok: false, motivo: 'agenda sem nome' })
      : p.tipo === 'certificado' ? await p.porta.enviarLinkCertificado({ medicoNome: p.medicoNome })
      : await p.porta.enviarLinkCadastroProfissionais();
    return r.ok ? { tipo: p.tipo, status: 'enviado' } : { tipo: p.tipo, status: 'falhou', motivo: r.motivo };
  } catch {
    return { tipo: p.tipo, status: 'falhou', motivo: 'erro no envio' };
  }
}
