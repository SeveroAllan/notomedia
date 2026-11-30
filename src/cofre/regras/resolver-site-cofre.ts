/**
 * Resolução pura de identidade visual do site no Cofre (slug, URL de favicon e
 * iniciais de fallback). Isolado do HTML e das rotas Express para permanecer
 * determinístico e testável sem I/O nem rede.
 */

export type EstadoVisualCofre = 'pendente' | 'salvo';

export type TipoPaginaCofre =
  | 'agenda'
  | 'certificado'
  | 'xml'
  | 'profissionais'
  | 'registro'
  | 'noto';

export interface IdentidadeSiteCofre {
  readonly slug: string;
  readonly faviconUrl: string | null;
  readonly nomeExibicao: string;
  readonly iniciais: string;
}

export interface EntradaIdentidadeSiteCofre {
  readonly hostPortal?: string | null;
  readonly urlPortal?: string | null;
  readonly nomeAgenda?: string | null;
  readonly tipo?: TipoPaginaCofre;
}

const FAVICON_LOCAL_POR_HOST: Readonly<Record<string, string>> = {
  'app.tribemd.com': '/assets/tribemd-logo.jpg',
  'tribemd.com': '/assets/tribemd-logo.jpg'
};

export function extrairSlugDoSite(urlOuHost?: string | null): string | null {
  const bruto = (urlOuHost ?? '').trim();
  if (!bruto) return null;

  const candidato = /^https?:\/\//i.test(bruto) ? bruto : `https://${bruto}`;
  try {
    const host = new URL(candidato).hostname.toLowerCase().replace(/^www\./, '');
    if (!host || !host.includes('.')) return null;
    return host;
  } catch {
    return null;
  }
}

function iniciaisDoNome(texto: string): string {
  const limpo = texto.replace(/[^A-Za-zÀ-ÿ0-9 ]/g, ' ').trim();
  if (!limpo) return 'N';
  const partes = limpo.split(/\s+/).filter(Boolean);
  if (partes.length >= 2) {
    return `${partes[0]![0]}${partes[1]![0]}`.toUpperCase();
  }
  return limpo.slice(0, 2).toUpperCase();
}

function faviconParaHost(host: string): string {
  const local = FAVICON_LOCAL_POR_HOST[host];
  if (local) return local;
  return `https://www.google.com/s2/favicons?domain=${encodeURIComponent(host)}&sz=128`;
}

export function resolverIdentidadeSiteCofre(
  entrada: EntradaIdentidadeSiteCofre = {}
): IdentidadeSiteCofre {
  const tipo = entrada.tipo ?? 'agenda';

  if (tipo === 'certificado' || tipo === 'xml') {
    const slug = extrairSlugDoSite(entrada.hostPortal ?? entrada.urlPortal) ?? 'nfse.gov.br';
    return {
      slug,
      faviconUrl: faviconParaHost(slug),
      nomeExibicao: 'Portal NFS-e',
      iniciais: 'NF'
    };
  }

  if (tipo === 'profissionais' || tipo === 'registro' || tipo === 'noto') {
    const slug = extrairSlugDoSite(entrada.hostPortal ?? entrada.urlPortal) ?? 'cofre.noto';
    const temHostExterno = slug !== 'cofre.noto';
    return {
      slug,
      faviconUrl: temHostExterno ? faviconParaHost(slug) : null,
      nomeExibicao: 'Noto',
      iniciais: 'N'
    };
  }

  const slug =
    extrairSlugDoSite(entrada.hostPortal) ??
    extrairSlugDoSite(entrada.urlPortal) ??
    'cofre.noto';
  const nome = entrada.nomeAgenda?.trim() || slug;
  const temHostExterno = slug !== 'cofre.noto';

  return {
    slug,
    faviconUrl: temHostExterno ? faviconParaHost(slug) : null,
    nomeExibicao: nome,
    iniciais: iniciaisDoNome(nome)
  };
}
