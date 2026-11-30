/**
 * Envio de mensagens de texto e PDFs (NFS-e) diretamente pelo WhatsApp Web no
 * navegador virtual para contas sem agenda digital. Utiliza busca local rápida
 * e recorre a `/send?phone=` apenas quando o contato ainda não aparece na lista.
 */

import type { Page } from 'playwright-core';
import { normalizarTextoEnvioWweb } from './whatsapp-web-helper-texto.js';
import { TIMEOUT_ACAO_WWEB_MS, TIMEOUT_CARREGAMENTO_WWEB_MS } from './whatsapp-web-config.js';
import { abrirConversaPorTituloOuTelefone } from './whatsapp-web-leitor-dom.js';
import { extrairTelefoneDeTituloOuJid } from './whatsapp-web-parser.js';
import type { SessaoWhatsappWebAtiva } from './whatsapp-web-tipos.js';

async function abrirChatParaEnvio(
  page: Page,
  sessao: SessaoWhatsappWebAtiva,
  contatoTelefone: string
): Promise<boolean> {
  const abriuLocal = await abrirConversaPorTituloOuTelefone(page, sessao, contatoTelefone);
  if (abriuLocal) return true;

  const tel = extrairTelefoneDeTituloOuJid(contatoTelefone);
  if (!tel) return false;

  await page.goto(`https://web.whatsapp.com/send?phone=${tel}`, {
    waitUntil: 'domcontentloaded',
    timeout: TIMEOUT_CARREGAMENTO_WWEB_MS
  });
  const campo = page.locator('#main footer div[contenteditable="true"]').first();
  return campo.waitFor({ state: 'visible', timeout: 20_000 }).then(() => true).catch(() => false);
}

export async function enviarTextoWhatsappWeb(
  page: Page,
  sessao: SessaoWhatsappWebAtiva,
  entrada: { contatoTelefone: string; texto: string }
): Promise<{ sucesso: boolean; erro?: string }> {
  const abriu = await abrirChatParaEnvio(page, sessao, entrada.contatoTelefone);
  if (!abriu) return { sucesso: false, erro: 'CONVERSA_WWEB_NAO_LOCALIZADA' };

  const caixa = page.locator('#main footer div[contenteditable="true"]').first();
  if (!(await caixa.isVisible().catch(() => false))) {
    return { sucesso: false, erro: 'CAMPO_MENSAGEM_INDISPONIVEL' };
  }

  const textoLimpo = normalizarTextoEnvioWweb(entrada.texto);
  await caixa.click({ timeout: TIMEOUT_ACAO_WWEB_MS });
  const linhas = textoLimpo.split(/\r?\n/);
  for (let i = 0; i < linhas.length; i++) {
    if (linhas[i]) await page.keyboard.type(linhas[i]!, { delay: 8 });
    if (i < linhas.length - 1) await page.keyboard.press('Shift+Enter');
  }
  await page.keyboard.press('Enter');
  await page.waitForTimeout(700);
  return { sucesso: true };
}

export async function enviarPdfWhatsappWeb(
  page: Page,
  sessao: SessaoWhatsappWebAtiva,
  entrada: { contatoTelefone: string; pdfPathOuUrl: string; nomeArquivo: string; legenda?: string }
): Promise<{ sucesso: boolean; erro?: string }> {
  const abriu = await abrirChatParaEnvio(page, sessao, entrada.contatoTelefone);
  if (!abriu) return { sucesso: false, erro: 'CONVERSA_WWEB_NAO_LOCALIZADA' };

  const idxBase64 = entrada.pdfPathOuUrl.indexOf('base64,');
  const b64 = idxBase64 !== -1 ? entrada.pdfPathOuUrl.slice(idxBase64 + 7) : entrada.pdfPathOuUrl;
  const buffer = Buffer.from(b64, 'base64');
  if (!buffer.length) return { sucesso: false, erro: 'PDF_VAZIO' };

  const btnAnexar = page.locator(
    '#main footer button[aria-label*="Anexar" i], #main footer button[aria-label*="Attach" i], #main footer span[data-icon="plus"], #main footer span[data-icon="clip"]'
  ).first();
  if (!(await btnAnexar.isVisible().catch(() => false))) {
    return { sucesso: false, erro: 'BOTAO_ANEXO_INDISPONIVEL' };
  }
  await btnAnexar.click({ timeout: TIMEOUT_ACAO_WWEB_MS });

  const inputDoc = page.locator('input[type="file"][accept="*"], input[type="file"]').first();
  await inputDoc.setInputFiles({ name: entrada.nomeArquivo || 'nfse.pdf', mimeType: 'application/pdf', buffer });

  const btnEnviar = page.locator('div[aria-label*="Enviar" i], button[aria-label*="Enviar" i], span[data-icon="send"]').first();
  await btnEnviar.waitFor({ state: 'visible', timeout: 15_000 });

  if (entrada.legenda?.trim()) {
    const campoLegenda = page.locator('div[contenteditable="true"][aria-label*="legenda" i], div[contenteditable="true"][data-tab="10"], div[contenteditable="true"][data-tab="6"]').first();
    if (await campoLegenda.isVisible().catch(() => false)) {
      await campoLegenda.click();
      await page.keyboard.type(normalizarTextoEnvioWweb(entrada.legenda), { delay: 6 });
    }
  }

  await btnEnviar.click({ timeout: TIMEOUT_ACAO_WWEB_MS });
  await page.waitForTimeout(1200);
  return { sucesso: true };
}
