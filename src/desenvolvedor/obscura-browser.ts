import { chromium, type Browser } from 'playwright-core';

const HOST_PRIVADO = /^(localhost|127\.|10\.|192\.168\.|169\.254\.|0\.0\.0\.0|\[?::1\]?|172\.(1[6-9]|2\d|3[01])\.)/i;

export function validarUrlPublicaObscura(urlStr: string): URL {
  let u: URL;
  try {
    u = new URL(urlStr);
  } catch {
    throw new Error('URL inválida.');
  }
  if (!['https:', 'http:'].includes(u.protocol)) {
    throw new Error('Protocolo não permitido (use http ou https).');
  }
  if (HOST_PRIVADO.test(u.hostname)) {
    throw new Error('Acesso a endereços locais ou privados não é permitido.');
  }
  return u;
}

export async function conectarObscura(
  cdpUrl: string,
  token?: string,
  timeoutMs = 20_000
): Promise<Browser> {
  return chromium.connectOverCDP(cdpUrl, {
    timeout: timeoutMs,
    ...(token ? { headers: { Authorization: `Bearer ${token}` } } : {})
  });
}

export async function consultarPaginaObscura(
  cdpUrl: string,
  token: string | undefined,
  urlAlvo: string,
  opcoes: { esperarMs?: number; maxCaracteres?: number } = {}
): Promise<{ url: string; titulo: string; texto: string }> {
  const url = validarUrlPublicaObscura(urlAlvo);
  const browser = await conectarObscura(cdpUrl, token);
  const context = await browser.newContext({
    viewport: { width: 1280, height: 900 },
    acceptDownloads: false,
    serviceWorkers: 'block'
  });
  try {
    const page = await context.newPage();
    page.setDefaultTimeout(15_000);
    await page.goto(url.toString(), { waitUntil: 'domcontentloaded', timeout: 20_000 });
    if (opcoes.esperarMs && opcoes.esperarMs > 0) {
      await page.waitForTimeout(Math.min(opcoes.esperarMs, 5_000));
    }
    const titulo = await page.title().catch(() => '');
    const textoBruto = await page.evaluate(() => document.body?.innerText || '').catch(() => '');
    const limite = Math.min(opcoes.maxCaracteres ?? 8000, 16000);
    return {
      url: page.url(),
      titulo,
      texto: textoBruto.trim().slice(0, limite)
    };
  } finally {
    await context.close().catch(() => {});
    await browser.close().catch(() => {});
  }
}
