/**
 * Adaptador HTTP da PortaLinksOnboarding sobre o app em homologação. Desligado por padrão:
 * só existe se NOTO_APP_HOMOLOG_URL e NOTO_APP_HOMOLOG_TOKEN estiverem no ambiente.
 * Os caminhos dos endpoints NÃO são conhecidos ainda: vêm de NOTO_APP_LINK_PATHS (JSON) e sem eles
 * a porta responde "indisponivel". A URL fica só aqui: o adaptador a entrega pelo envio do harness (ctx.enviarTexto) e devolve só ok/motivo.
 */
import type { ContextoEnvioLink, PortaLinksOnboarding, ResultadoEnvioLink } from './porta-links-onboarding.js';

export interface ConfigLinksApp {
  readonly baseUrl: string;
  readonly token: string;
  readonly caminhos: { agenda?: string; cadastro_profissionais?: string; certificado?: string };
  readonly telefonesAutorizados: readonly string[];
  readonly fetchFn?: typeof fetch;
}

export function lerConfigLinksApp(env: NodeJS.ProcessEnv, autorizados: readonly string[]): ConfigLinksApp | null {
  const baseUrl = env.NOTO_APP_HOMOLOG_URL?.trim();
  const token = env.NOTO_APP_HOMOLOG_TOKEN?.trim();
  if (!baseUrl || !token) return null;
  let caminhos: ConfigLinksApp['caminhos'] = {};
  try { caminhos = JSON.parse(env.NOTO_APP_LINK_PATHS ?? '{}') as ConfigLinksApp['caminhos']; } catch { caminhos = {}; }
  return { baseUrl, token, caminhos, telefonesAutorizados: autorizados };
}

export function criarPortaLinksAppHttp(cfg: ConfigLinksApp | null): PortaLinksOnboarding {
  const chamar = async (chave: keyof ConfigLinksApp['caminhos'], ctx: ContextoEnvioLink, corpo: Record<string, unknown>): Promise<ResultadoEnvioLink> => {
    if (!cfg) return { ok: false, motivo: 'indisponivel' };
    const caminho = cfg.caminhos[chave];
    if (!caminho) return { ok: false, motivo: 'indisponivel' };
    if (!cfg.telefonesAutorizados.includes(ctx.destinatario)) return { ok: false, motivo: 'destinatario_nao_autorizado' };
    try {
      const r = await (cfg.fetchFn ?? fetch)(new URL(caminho, cfg.baseUrl), {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${cfg.token}` },
        body: JSON.stringify({ ...corpo, destinatario: ctx.destinatario }),
        signal: AbortSignal.timeout(15_000)
      });
      if (!r.ok) return { ok: false, motivo: `app_http_${r.status}` };
      const url = ((await r.json().catch(() => ({}))) as { url?: unknown }).url;
      if (typeof url !== 'string' || !url.startsWith('http')) return { ok: false, motivo: 'resposta_sem_url' };
      return (await ctx.enviarTexto(url)) ? { ok: true } : { ok: false, motivo: 'envio_whatsapp_falhou' };
    } catch { return { ok: false, motivo: 'app_inalcancavel' }; }
  };
  return {
    enviarLinkAgenda: (p) => chamar('agenda', p, { nomeAgenda: p.nomeAgenda }),
    enviarLinkCadastroProfissionais: (p) => chamar('cadastro_profissionais', p, {}),
    enviarLinkCertificado: (p) => chamar('certificado', p, { medicoNome: p.medicoNome })
  };
}
