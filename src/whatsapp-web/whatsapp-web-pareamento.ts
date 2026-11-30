/**
 * Automação Playwright de pareamento no `https://web.whatsapp.com/`.
 * Suporta tanto código de 8 dígitos por número de telefone quanto captura do
 * QR Code ao vivo como fallback, sem armazenar senha ou código permanente.
 */

import type { Page } from 'playwright-core';
import { TIMEOUT_ACAO_WWEB_MS, TIMEOUT_CARREGAMENTO_WWEB_MS, URL_WHATSAPP_WEB } from './whatsapp-web-config.js';
import { dispensarModaisWweb } from './whatsapp-web-leitor-dom.js';
import { extrairTelefoneDeTituloOuJid, formatarCodigo8Digitos } from './whatsapp-web-parser.js';

const SELETOR_LOGADO =
  '#pane-side, [data-testid="chat-list"], div[aria-label*="Lista de conversas" i], div[aria-label*="Chat list" i]';
const SELETOR_QR =
  'canvas[aria-label*="QR" i], div[data-ref] canvas, [data-testid="qrcode"] canvas';

export async function estaLogadoWhatsappWeb(page: Page): Promise<boolean> {
  const visivel = await page.locator(SELETOR_LOGADO).first().isVisible().catch(() => false);
  return visivel;
}

export async function garantirPaginaWhatsappWeb(page: Page): Promise<void> {
  const url = page.url();
  if (!url.startsWith('https://web.whatsapp.com')) {
    await page.goto(URL_WHATSAPP_WEB, { waitUntil: 'domcontentloaded', timeout: TIMEOUT_CARREGAMENTO_WWEB_MS });
  }
  await page.waitForSelector(`${SELETOR_LOGADO}, ${SELETOR_QR}`, { timeout: TIMEOUT_CARREGAMENTO_WWEB_MS }).catch(() => undefined);
  await dispensarModaisWweb(page);
}

export async function capturarQrBase64Wweb(page: Page): Promise<string | null> {
  if (await estaLogadoWhatsappWeb(page)) return null;
  const voltarBtn = page.locator('button, [role="button"], span[role="button"]').filter({
    hasText: /conectar com.*qr|entrar com.*qr|link with qr|voltar/i
  }).first();
  if (await voltarBtn.isVisible().catch(() => false)) {
    await voltarBtn.click({ timeout: 4_000 }).catch(() => voltarBtn.evaluate(el => (el as HTMLElement).click()));
    await page.locator(SELETOR_QR).first().waitFor({ state: 'visible', timeout: 8_000 }).catch(() => undefined);
  }
  const qr = page.locator(SELETOR_QR).first();
  await qr.waitFor({ state: 'visible', timeout: 5_000 }).catch(() => undefined);
  if (!(await qr.isVisible().catch(() => false))) return null;
  const box = page.locator('div[data-ref], [data-testid="qrcode"]').first();
  const alvo = (await box.isVisible().catch(() => false)) ? box : qr;
  const buf = await alvo.screenshot({ type: 'png', timeout: 8_000 }).catch(() => null);
  return buf ? `data:image/png;base64,${buf.toString('base64')}` : null;
}

async function lerCodigo8DigitosDaTela(page: Page): Promise<string | null> {
  const bruto = await page.evaluate(() => {
    const porAtributo = document.querySelector('[data-link-code]')?.getAttribute('data-link-code');
    if (porAtributo) return porAtributo;
    const celulas = [...document.querySelectorAll('[data-testid*="code" i] span, [aria-details] span, [dir="ltr"] span')]
      .map(el => (el.textContent || '').trim())
      .filter(txt => /^[A-Z0-9]$/.test(txt));
    if (celulas.length === 8) return celulas.join('');
    const texto = document.body?.innerText || '';
    const match = texto.match(/\b([A-Z0-9]{4}[-\s]?[A-Z0-9]{4})\b/);
    return match ? match[1]! : '';
  }).catch(() => '');

  return bruto ? formatarCodigo8Digitos(bruto) : null;
}

export async function gerarCodigoPareamentoWweb(
  page: Page,
  telefoneConsultorio: string
): Promise<{ codigo: string | null; qrFallback: string | null }> {
  await garantirPaginaWhatsappWeb(page);
  if (await estaLogadoWhatsappWeb(page)) return { codigo: null, qrFallback: null };

  const codigoAtual = await lerCodigo8DigitosDaTela(page);
  if (codigoAtual) return { codigo: codigoAtual, qrFallback: null };

  const qrFallback = await capturarQrBase64Wweb(page);
  const tel = extrairTelefoneDeTituloOuJid(telefoneConsultorio);
  if (!tel) return { codigo: null, qrFallback };

  const btnNumero = page.locator(
    '[data-testid="link_device_qr_phone_number_shortcut_link"], button, [role="button"], span[role="button"]'
  ).filter({
    hasText: /conectar com n[uú]mero de telefone|entrar com n[uú]mero de telefone|link with phone number/i
  }).first();
  if (!(await btnNumero.isVisible().catch(() => false))) return { codigo: null, qrFallback };

  await btnNumero.click({ timeout: 3_000 }).catch(() => btnNumero.evaluate(el => (el as HTMLElement).click()));
  const inputTel = page.locator('input[aria-label*="telefone" i], input[aria-label*="phone" i], input[type="text"], input[type="tel"]').first();
  await inputTel.waitFor({ state: 'visible', timeout: TIMEOUT_ACAO_WWEB_MS });
  await inputTel.click({ clickCount: 3 });
  await inputTel.fill(`+${tel}`);

  const btnAvancar = page.locator('button, [role="button"]').filter({ hasText: /avan[cç]ar|next|continuar/i }).first();
  if (await btnAvancar.isVisible().catch(() => false)) {
    await btnAvancar.click({ timeout: 3_000 }).catch(() => btnAvancar.evaluate(el => (el as HTMLElement).click()));
  } else {
    await inputTel.press('Enter');
  }

  for (let tentativa = 0; tentativa < 16; tentativa++) {
    const codigo = await lerCodigo8DigitosDaTela(page);
    if (codigo) return { codigo, qrFallback };
    await page.waitForTimeout(500);
  }
  return { codigo: null, qrFallback };
}
