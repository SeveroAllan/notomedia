/**
 * Leitura determinística do DOM do WhatsApp Web no navegador virtual.
 * Rola o histórico para cima capturando mensagens virtualizadas (15–60+ dias),
 * converte Blobs de imagens em base64 e baixa anexos PDF/XML originais.
 */

import type { Page } from 'playwright-core';
import {
  LIMITE_CACHE_MIDIA_WWEB,
  MAX_SCROLLS_HISTORICO_PADRAO,
  TIMEOUT_ACAO_WWEB_MS
} from './whatsapp-web-config.js';
import {
  classificarAnexoDomWweb,
  extrairAutorPrePlainText,
  extrairTelefoneDeTituloOuJid,
  gerarJidSinteticoContato,
  parseDataIdWhatsappWeb,
  resolverTimestampsOrdenadosWweb
} from './whatsapp-web-parser.js';
import type {
  ItemChatDomBruto,
  ItemMensagemDomBruto,
  MidiaEmCacheWweb,
  SessaoWhatsappWebAtiva
} from './whatsapp-web-tipos.js';
import type { MensagemTextoConversa } from '../whatsapp/regras/extrair-data-consulta-conversa.js';
import type { ContatoChatWhatsapp, MensagemMidiaWhatsapp } from '../whatsapp/regras/selecionar-comprovantes-sem-nota.js';
import type { MensagemDocumentoEvolution } from '../whatsapp/regras/selecionar-ultimo-pdf-por-conversa.js';

export function registrarCacheMidia(sessao: SessaoWhatsappWebAtiva, entrada: MidiaEmCacheWweb): void {
  if (sessao.cacheMidia.has(entrada.dataId)) {
    const anterior = sessao.cacheMidia.get(entrada.dataId)!;
    if (anterior.base64 && !entrada.base64) return;
  }
  sessao.cacheMidia.set(entrada.dataId, entrada);
  if (sessao.cacheMidia.size > LIMITE_CACHE_MIDIA_WWEB) {
    const primeiro = sessao.cacheMidia.keys().next().value;
    if (primeiro) sessao.cacheMidia.delete(primeiro);
  }
}

export async function extrairChatsVisiveisDom(page: Page, limite = 25): Promise<ItemChatDomBruto[]> {
  return page.evaluate((maxChats: number) => {
    const itens = [...document.querySelectorAll('#pane-side [data-testid="cell-frame-container"], #pane-side [role="listitem"]')];
    const saida: ItemChatDomBruto[] = [];
    const vistos = new Set<string>();
    const rxHorario = /^(?:\d{1,2}:\d{2}|ontem|yesterday|(?:segunda|ter[cç]a|quarta|quinta|sexta)(?:-feira)?|s[áa]bado|domingo|\d{1,2}\/\d{1,2}(?:\/\d{2,4})?)$/i;
    for (const el of itens) {
      if (saida.length >= maxChats) break;
      const tituloEl = el.querySelector('span[title]');
      const titulo = (tituloEl?.getAttribute('title') || tituloEl?.textContent || '').trim();
      if (!titulo || vistos.has(titulo)) continue;
      vistos.add(titulo);
      const textoCompleto = (el.textContent || '').trim();
      const folhas = [...el.querySelectorAll('span, div')]
        .filter(n => n.childElementCount === 0)
        .map(s => (s.textContent || '').trim())
        .filter(Boolean);
      const horario = folhas.find(s => rxHorario.test(s)) || '';
      const unreadEl = el.querySelector('[aria-label*="não lida" i], [aria-label*="unread" i], [data-testid="icon-unread-count"]');
      const naoLidas = unreadEl ? Number((unreadEl.textContent || '1').replace(/\D/g, '') || '1') : 0;
      saida.push({ titulo, preview: textoCompleto.slice(0, 180), horario, naoLidas });
    }
    return saida;
  }, limite).catch(() => []);
}

export function converterChatsDomParaContatos(
  sessao: SessaoWhatsappWebAtiva,
  chats: readonly ItemChatDomBruto[]
): ContatoChatWhatsapp[] {
  return chats.map(c => {
    const jid = gerarJidSinteticoContato(c.titulo);
    sessao.mapaJidTitulo.set(jid, c.titulo);
    return { remoteJid: jid, pushName: c.titulo };
  });
}

export async function dispensarModaisWweb(page: Page): Promise<boolean> {
  let fechouAlgum = false;
  for (let tentativa = 0; tentativa < 2; tentativa++) {
    const dialog = page.locator(
      '[role="dialog"], [data-animate-modal-popup="true"], div[aria-modal="true"]'
    ).first();
    if (!(await dialog.isVisible().catch(() => false))) break;

    const btnAcao = dialog.locator('button, [role="button"]').filter({
      hasText: /^(?:continuar|ok|entendi|fechar|agora n[aã]o|mais tarde|pular|avan[cç]ar|usar aqui|come[cç]ar)$/i
    }).first();
    if (await btnAcao.isVisible().catch(() => false)) {
      await btnAcao.click({ timeout: 3_500 }).catch(() => btnAcao.evaluate(el => (el as HTMLElement).click()));
      fechouAlgum = true;
      await page.waitForTimeout(350);
      continue;
    }

    const btnFecharAria = dialog.locator(
      'button[aria-label*="Fechar" i], button[aria-label*="Close" i], [data-icon="x"], [data-testid="x"]'
    ).first();
    if (await btnFecharAria.isVisible().catch(() => false)) {
      await btnFecharAria.click({ timeout: 3_500 }).catch(() => btnFecharAria.evaluate(el => (el as HTMLElement).click()));
      fechouAlgum = true;
      await page.waitForTimeout(350);
      continue;
    }

    await page.keyboard.press('Escape').catch(() => undefined);
    fechouAlgum = true;
    await page.waitForTimeout(300);
  }
  return fechouAlgum;
}

function gerarTermosAlternativosBusca(termoPrincipal: string, tel: string | null): string[] {
  const termos: string[] = [termoPrincipal];
  const partes = termoPrincipal.trim().split(/\s+/).filter(p => p.length >= 3);
  if (partes.length >= 2) {
    const primeiroUltimo = `${partes[0]} ${partes[partes.length - 1]}`;
    if (!termos.includes(primeiroUltimo)) termos.push(primeiroUltimo);
    if (!termos.includes(partes[0]!)) termos.push(partes[0]!);
    if (!termos.includes(partes[partes.length - 1]!)) termos.push(partes[partes.length - 1]!);
  }
  if (tel && tel.length >= 8) {
    const ultimos8 = tel.slice(-8);
    if (!termos.includes(ultimos8)) termos.push(ultimos8);
  }
  return termos.slice(0, 3);
}

export async function abrirConversaPorTituloOuTelefone(
  page: Page,
  sessao: SessaoWhatsappWebAtiva,
  alvo: string
): Promise<boolean> {
  await dispensarModaisWweb(page);
  const tituloDireto = sessao.mapaJidTitulo.get(alvo);
  const tel = extrairTelefoneDeTituloOuJid(alvo);
  const termoPrincipal = (tituloDireto || (tel ? tel.slice(-8) : alvo.replace(/@.*/, ''))).trim();
  if (!termoPrincipal) return false;

  const termos = gerarTermosAlternativosBusca(termoPrincipal, tel);

  for (const termoBusca of termos) {
    const indiceVisivel = await page.evaluate((busca: string) => {
      const norm = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
      const digits = (s: string) => s.replace(/\D/g, '');
      const alvoNorm = norm(busca);
      const alvoDigits = digits(busca);
      const items = [...document.querySelectorAll('#pane-side [role="listitem"], #pane-side [data-testid="cell-frame-container"]')];
      return items.findIndex(el => {
        const t = el.querySelector('span[title]')?.getAttribute('title') || '';
        return Boolean(t && (norm(t) === alvoNorm || norm(t).includes(alvoNorm) || (alvoDigits.length >= 8 && digits(t).endsWith(alvoDigits))));
      });
    }, termoBusca).catch(() => -1);

    if (indiceVisivel >= 0) {
      const row = page.locator('#pane-side [role="listitem"], #pane-side [data-testid="cell-frame-container"]').nth(indiceVisivel);
      await row.scrollIntoViewIfNeeded().catch(() => undefined);
      const clicou = await row.click({ timeout: 5_000 }).then(() => true).catch(() => false);
      if (clicou) {
        await page.waitForSelector('#main [data-id], #main header', { timeout: 6_000 }).catch(() => undefined);
        await page.waitForTimeout(300);
        return true;
      }
    }

    const buscaInput = page.locator('#side input[data-tab="3"], #side [contenteditable="true"], #side input').first();
    if (!(await buscaInput.isVisible().catch(() => false))) return false;
    await buscaInput.click({ timeout: 4_000 }).catch(() => undefined);
    await page.keyboard.press('Control+A').catch(() => undefined);
    await buscaInput.fill(termoBusca).catch(async () => {
      await page.keyboard.type(termoBusca, { delay: 20 });
    });
    await page.waitForFunction(
      (termo: string) => {
        const temSecaoBusca = [...document.querySelectorAll('#side span, #side div')].some(el => {
          if (el.childElementCount > 0) return false;
          const t = (el.textContent || '').trim().toLowerCase();
          return (
            t === 'contatos' ||
            t === 'mensagens' ||
            t === 'contacts' ||
            t === 'messages' ||
            /^(?:nenhuma conversa|nenhum resultado|no chats|no results)/.test(t)
          );
        });
        if (temSecaoBusca) return true;
        const firstTitle = (document.querySelector('#pane-side [data-testid="cell-frame-container"] span[title]')?.getAttribute('title') || '').toLowerCase();
        return Boolean(firstTitle && firstTitle.includes(termo.toLowerCase()));
      },
      termoBusca,
      { timeout: 3_000 }
    ).catch(() => undefined);
    await page.waitForTimeout(220);

    const primeiroResultado = page
      .locator('#pane-side [role="listitem"], #pane-side [data-testid="cell-frame-container"]')
      .filter({ has: page.locator('span[title]') })
      .first();
    if (await primeiroResultado.isVisible().catch(() => false)) {
      await primeiroResultado.click({ timeout: 5_000 }).catch(() => primeiroResultado.evaluate(el => (el as HTMLElement).click()));
      await page.waitForSelector('#main [data-id], #main header', { timeout: 6_000 }).catch(() => undefined);
      await page.waitForTimeout(300);
      return true;
    }
    await page.keyboard.press('Escape').catch(() => undefined);
  }
  return false;
}

export async function lerBlobsVisiveisBase64(page: Page, itens: readonly ItemMensagemDomBruto[]): Promise<Map<string, string>> {
  const urls = itens.map(i => i.blobUrl).filter((u): u is string => Boolean(u && u.startsWith('blob:')));
  if (!urls.length) return new Map();

  const pares = await page.evaluate(async (blobUrls: string[]) => {
    const out: Array<[string, string]> = [];
    for (const url of blobUrls.slice(0, 12)) {
      try {
        const resp = await fetch(url);
        const buf = await resp.arrayBuffer();
        const bytes = new Uint8Array(buf);
        let bin = '';
        for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]!);
        out.push([url, btoa(bin)]);
      } catch { /* ignora blob expirado */ }
    }
    return out;
  }, urls).catch(() => [] as Array<[string, string]>);

  return new Map(pares);
}

export async function coletarMensagensVisiveisDom(page: Page): Promise<ItemMensagemDomBruto[]> {
  return page.evaluate(() => {
    const regexDivisor = /^(?:\d{1,2}\/\d{1,2}\/\d{2,4}|\d{1,2}\s+de\s+[a-zçãõáéíóú]+\s+de\s+\d{4}|hoje|ontem|today|yesterday|(?:segunda|terca|terça|quarta|quinta|sexta|sabado|sábado|domingo)(?:-feira)?)$/i;
    const divisores: Array<{ top: number; texto: string }> = [];
    for (const el of document.querySelectorAll('#main span, #main div')) {
      if (el.closest('[data-id]') || el.childElementCount > 0) continue;
      const t = (el.textContent || '').trim();
      if (!t || t.length > 36 || !regexDivisor.test(t)) continue;
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.height > 0 && r.height < 56) {
        divisores.push({ top: r.top, texto: t });
      }
    }
    divisores.sort((a, b) => a.top - b.top);

    const linhas = [...document.querySelectorAll('#main [data-id]')];
    return linhas.map(el => {
      const dataId = el.getAttribute('data-id') || '';
      const msgTop = el.getBoundingClientRect().top;
      let dataDivisorTexto: string | undefined;
      for (const d of divisores) {
        if (d.top <= msgTop + 10) dataDivisorTexto = d.texto;
        else break;
      }

      const preEl = el.querySelector('[data-pre-plain-text]');
      const prePlainText = preEl?.getAttribute('data-pre-plain-text') || '';
      const textos = [...el.querySelectorAll('.selectable-text, [data-testid="msg-text"]')]
        .map(t => (t.textContent || '').trim())
        .filter(Boolean);
      const img = el.querySelector('img[src^="blob:"]') as HTMLImageElement | null;
      const imgThumb = el.querySelector('[data-testid="image-thumb"], [data-testid="media-state-download"]');
      const docEl = el.querySelector('[data-testid="document-thumb"], [aria-label*=".pdf" i], [aria-label*=".xml" i], span[title$=".pdf" i], span[title$=".xml" i]');
      const audioEl = el.querySelector('[data-testid="audio-play"], [data-testid="audio-player"], [data-icon*="audio-play"], [data-icon="ptt-status"], [aria-label*="Mensagem de voz" i], [aria-label*="Áudio" i]');
      const ehApagada = Boolean(el.querySelector('[data-icon="ic-block"], [data-testid="recalled-msg"]'));
      const metaTexto = (el.querySelector('[data-testid="msg-meta"]')?.textContent || '').trim();
      let dataHoraCabecalho = /\b\d{1,2}:\d{2}\b/.exec(metaTexto)?.[0];
      if (!dataHoraCabecalho) {
        const folhaHora = [...el.querySelectorAll('span, div')].reverse().find(n =>
          n.childElementCount === 0 && /^\d{1,2}:\d{2}$/.test((n.textContent || '').trim())
        );
        dataHoraCabecalho = folhaHora ? (folhaHora.textContent || '').trim() : undefined;
      }
      const nomeArqEl = el.querySelector('span[title$=".pdf" i], span[title$=".xml" i], span[title*="."]');
      const nomeArquivo = nomeArqEl?.getAttribute('title') || nomeArqEl?.textContent?.trim() || undefined;
      const ehOut =
        dataId.startsWith('true_') ||
        Boolean(
          el.classList.contains('message-out') ||
          el.closest('.message-out') ||
          el.querySelector('.message-out, [data-icon*="tail-out"], [data-icon*="dblcheck"], [data-icon*="check"], [data-icon="wds-ic-read"]') ||
          el.querySelector('svg title')?.textContent === 'tail-out'
        );
      const ehIn =
        dataId.startsWith('false_') ||
        Boolean(
          el.classList.contains('message-in') ||
          el.closest('.message-in') ||
          el.querySelector('.message-in, [data-icon*="tail-in"]') ||
          el.querySelector('svg title')?.textContent === 'tail-in'
        );
      const remetenteHint: 'clinica' | 'paciente' | undefined = ehOut ? 'clinica' : ehIn ? 'paciente' : undefined;
      return {
        dataId,
        prePlainText,
        texto: textos.join('\n'),
        ehImagem: Boolean((img || imgThumb) && !docEl),
        ehDocumento: Boolean(docEl || (nomeArquivo && /\.(pdf|xml)$/i.test(nomeArquivo))),
        ...(audioEl ? { ehAudio: true } : {}),
        ...(ehApagada ? { ehApagada: true } : {}),
        ...(dataHoraCabecalho ? { dataHoraCabecalho } : {}),
        ...(dataDivisorTexto ? { dataDivisorTexto } : {}),
        nomeArquivo,
        blobUrl: img?.getAttribute('src') || undefined,
        remetenteHint
      };
    }).filter(m => Boolean(m.dataId));
  }).catch(() => []);
}

export async function rolarEColetarConversaWweb(
  page: Page,
  sessao: SessaoWhatsappWebAtiva,
  entrada: { jidConversa: string; maxScrolls?: number }
): Promise<{
  mensagensTexto: MensagemTextoConversa[];
  documentosPdf: MensagemDocumentoEvolution[];
  documentosXml: MensagemDocumentoEvolution[];
  midias: MensagemMidiaWhatsapp[];
}> {
  const maxScrolls = Math.min(30, Math.max(2, entrada.maxScrolls ?? MAX_SCROLLS_HISTORICO_PADRAO));
  const coletados = new Map<string, ItemMensagemDomBruto>();
  const titulo = sessao.mapaJidTitulo.get(entrada.jidConversa) || '';

  for (let passo = 0; passo < maxScrolls; passo++) {
    const lote = await coletarMensagensVisiveisDom(page);
    const antes = coletados.size;
    for (const item of lote) {
      if (!coletados.has(item.dataId)) coletados.set(item.dataId, item);
    }
    const blobs = await lerBlobsVisiveisBase64(page, lote);
    for (const item of lote) {
      if (item.ehImagem && item.blobUrl && blobs.has(item.blobUrl)) {
        registrarCacheMidia(sessao, {
          dataId: item.dataId,
          base64: blobs.get(item.blobUrl),
          mimetype: 'image/jpeg',
          jidConversa: entrada.jidConversa,
          tituloConversa: titulo,
          ehDocumento: false
        });
      }
    }

    const clicouCarregar = await page.evaluate(() => {
      const btn = [...document.querySelectorAll('#main button, #main [role="button"]')].find(b =>
        /mensagens anteriores|older messages|carregar mais/i.test(b.textContent || '')
      );
      if (btn) { (btn as HTMLElement).click(); return true; }
      const container = document.querySelector('#main [data-testid="conversation-panel-messages"]')
        ?? [...document.querySelectorAll('#main div')].find(d => d.scrollHeight > d.clientHeight + 20)
        ?? document.querySelector('#main [role="application"]')?.parentElement;
      if (container) container.scrollTop = 0;
      return false;
    }).catch(() => false);

    await page.waitForTimeout(clicouCarregar ? 1100 : 550);
    if (passo > 2 && coletados.size === antes && !clicouCarregar) break;
  }

  return converterItensDomParaResultados(sessao, entrada.jidConversa, titulo, [...coletados.values()]);
}

function converterItensDomParaResultados(
  sessao: SessaoWhatsappWebAtiva,
  jidConversa: string,
  titulo: string,
  itens: readonly ItemMensagemDomBruto[]
) {
  const mensagensTexto: MensagemTextoConversa[] = [];
  const documentosPdf: MensagemDocumentoEvolution[] = [];
  const documentosXml: MensagemDocumentoEvolution[] = [];
  const midias: MensagemMidiaWhatsapp[] = [];

  const timestamps = resolverTimestampsOrdenadosWweb(itens);
  for (let i = 0; i < itens.length; i++) {
    const item = itens[i]!;
    const autorPre = extrairAutorPrePlainText(item.prePlainText);
    const ehClinicaFallback = item.remetenteHint
      ? item.remetenteHint === 'clinica'
      : Boolean(autorPre && titulo && autorPre.toLowerCase() !== titulo.toLowerCase());
    const parsed = parseDataIdWhatsappWeb(item.dataId, {
      fallbackJid: jidConversa,
      ehClinica: ehClinicaFallback
    });
    if (!parsed) continue;
    const jidReal = parsed.remoteJid || jidConversa;
    const ts = timestamps[i]!;

    if (item.texto) {
      mensagensTexto.push({ id: item.dataId, fromMe: parsed.fromMe, timestamp: ts, texto: item.texto });
    }
    const anexo = classificarAnexoDomWweb(item);
    if (!anexo.tipoMidia) continue;

    registrarCacheMidia(sessao, {
      dataId: item.dataId,
      mimetype: anexo.mimetype,
      jidConversa: jidReal,
      tituloConversa: titulo,
      nomeArquivo: item.nomeArquivo,
      ehDocumento: anexo.tipoMidia === 'documento'
    });
    midias.push({
      id: item.dataId,
      remoteJid: jidReal,
      fromMe: parsed.fromMe,
      timestamp: ts,
      tipoMidia: anexo.tipoMidia,
      mimetype: anexo.mimetype,
      ...(item.nomeArquivo ? { fileName: item.nomeArquivo } : {}),
      ...(item.texto ? { caption: item.texto } : {}),
      ...(titulo ? { pushName: titulo } : {})
    });
    if (anexo.ehPdf || anexo.ehXml) {
      const doc: MensagemDocumentoEvolution = {
        id: item.dataId,
        remoteJid: jidReal,
        fromMe: parsed.fromMe,
        timestamp: ts,
        mimetype: anexo.mimetype,
        ...(item.nomeArquivo ? { fileName: item.nomeArquivo } : {}),
        ...(item.texto ? { caption: item.texto } : {})
      };
      if (anexo.ehPdf) documentosPdf.push(doc);
      else documentosXml.push(doc);
    }
  }

  return { mensagensTexto, documentosPdf, documentosXml, midias };
}

export async function baixarMidiaOuDocPorDataIdWweb(
  page: Page,
  dataId: string,
  ehDocumento: boolean
): Promise<{ base64?: string; mimetype?: string } | null> {
  const safeId = dataId.replace(/["\\]/g, '\\$&');
  let linha = page.locator(`#main [data-id="${safeId}"]`).first();
  if (!(await linha.isVisible().catch(() => false))) {
    await page.evaluate(() => {
      const c = document.querySelector('#main [data-testid="conversation-panel-messages"]') as HTMLElement | null;
      if (c) c.scrollTop = c.scrollHeight;
    }).catch(() => undefined);
    await page.waitForTimeout(300);
    for (let tentativa = 0; tentativa < 12; tentativa++) {
      if (await linha.isVisible().catch(() => false)) break;
      await page.evaluate(() => {
        const c = document.querySelector('#main [data-testid="conversation-panel-messages"]') as HTMLElement | null;
        if (c) c.scrollTop = Math.max(0, c.scrollTop - Math.max(550, Math.round(c.clientHeight * 0.85)));
      }).catch(() => undefined);
      await page.waitForTimeout(380);
    }
  }
  if (!(await linha.isVisible().catch(() => false))) return null;

  if (!ehDocumento) {
    let imgUrl = await linha.locator('img[src^="blob:"]').first().getAttribute('src').catch(() => null);
    if (!imgUrl) {
      const btnImg = linha.locator('[data-testid="media-state-download"], [data-icon="ic-download"], [data-testid="image-thumb"]').first();
      if (await btnImg.isVisible().catch(() => false)) {
        await btnImg.click({ timeout: 3_000 }).catch(() => undefined);
        await page.waitForTimeout(1_400);
        imgUrl = await linha.locator('img[src^="blob:"]').first().getAttribute('src').catch(() => null);
      }
    }
    if (!imgUrl) return null;
    const base64 = await page.evaluate(async (url: string) => {
      const resp = await fetch(url);
      const buf = await resp.arrayBuffer();
      const bytes = new Uint8Array(buf);
      let bin = '';
      for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]!);
      return btoa(bin);
    }, imgUrl).catch(() => null);
    return base64 ? { base64, mimetype: 'image/jpeg' } : null;
  }

  const btnBaixar = linha.locator('[data-testid="audio-download"], [data-icon="audio-download"], [data-icon="document-download"], [aria-label*="Baixar" i], [aria-label*="Download" i], [data-testid="document-thumb"]').first();
  if (!(await btnBaixar.isVisible().catch(() => false))) return null;

  const [download] = await Promise.all([
    page.waitForEvent('download', { timeout: TIMEOUT_ACAO_WWEB_MS }).catch(() => null),
    btnBaixar.click({ timeout: 5_000 }).catch(() => undefined)
  ]);
  if (!download) return null;

  const stream = await download.createReadStream().catch(() => null);
  if (!stream) return null;
  const chunks: Buffer[] = [];
  for await (const chunk of stream) chunks.push(Buffer.from(chunk));
  const buf = Buffer.concat(chunks);
  const nome = download.suggestedFilename().toLowerCase();
  const mimetype = nome.endsWith('.xml') ? 'application/xml' : 'application/pdf';
  return { base64: buf.toString('base64'), mimetype };
}
