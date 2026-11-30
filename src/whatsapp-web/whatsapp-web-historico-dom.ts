/**
 * Leitura multi-tela no DOM do WhatsApp Web para varreduras de 1 a 3 meses:
 * acumula conversas da barra lateral sem perda por virtualização e coleta
 * lotes cronológicos de mensagens subindo a conversa até atingir a janela de dias.
 */

import type { Page } from 'playwright-core';
import {
  coletarMensagensVisiveisDom,
  extrairChatsVisiveisDom,
  lerBlobsVisiveisBase64,
  registrarCacheMidia
} from './whatsapp-web-leitor-dom.js';
import {
  ehHorarioMaisAntigoQueDias,
  mesclarLotesCronologicosWweb,
  parseDataDivisorWhatsappWeb,
  parseTimestampOpcionalPrePlainText
} from './whatsapp-web-parser.js';
import type {
  ItemChatDomBruto,
  ItemMensagemDomBruto,
  SessaoWhatsappWebAtiva
} from './whatsapp-web-tipos.js';

export async function extrairChatsAcumuladosLateralWweb(
  page: Page,
  opcoes?: {
    readonly rolarListaParaBaixo?: boolean;
    readonly carregarMaisAntigas?: boolean;
    readonly diasJanela?: number;
    readonly maxItens?: number;
  }
): Promise<ItemChatDomBruto[]> {
  const maxItens = Math.min(120, Math.max(5, opcoes?.maxItens ?? 25));
  if (!opcoes?.carregarMaisAntigas && !opcoes?.diasJanela) {
    if (opcoes?.rolarListaParaBaixo) {
      await page.evaluate(() => {
        const pane = document.querySelector('#pane-side');
        if (pane) pane.scrollTop += Math.max(420, Math.round(pane.clientHeight * 0.75));
      }).catch(() => undefined);
      await page.waitForTimeout(450);
    }
    return extrairChatsVisiveisDom(page, maxItens);
  }

  await page.evaluate(() => {
    const pane = document.querySelector('#pane-side');
    if (pane) pane.scrollTop = 0;
  }).catch(() => undefined);
  await page.waitForTimeout(250);

  const acumulados = new Map<string, ItemChatDomBruto>();
  let estagnados = 0;
  const maxPassosScroll = 14;

  for (let passo = 0; passo < maxPassosScroll; passo++) {
    const lote = await extrairChatsVisiveisDom(page, 60);
    const antes = acumulados.size;
    let passouJanela = false;

    for (const chat of lote) {
      const anterior = acumulados.get(chat.titulo);
      if (!anterior || (!anterior.horario && chat.horario) || chat.preview.length > anterior.preview.length) {
        acumulados.set(chat.titulo, chat);
      }
      if (opcoes?.diasJanela && chat.horario && ehHorarioMaisAntigoQueDias(chat.horario, opcoes.diasJanela)) {
        passouJanela = true;
      }
    }
    if (acumulados.size >= maxItens || passouJanela) break;

    if (acumulados.size === antes && passo > 0) {
      estagnados += 1;
      if (estagnados >= 2) break;
    } else {
      estagnados = 0;
    }

    const moveu = await page.evaluate(() => {
      const pane = document.querySelector('#pane-side');
      if (!pane) return false;
      const topAntes = pane.scrollTop;
      pane.scrollTop += Math.max(480, Math.round(pane.clientHeight * 0.8));
      return pane.scrollTop > topAntes;
    }).catch(() => false);
    if (!moveu && estagnados >= 1) break;
    await page.waitForTimeout(380);
  }

  await page.evaluate(() => {
    const pane = document.querySelector('#pane-side');
    if (pane) pane.scrollTop = 0;
  }).catch(() => undefined);

  return [...acumulados.values()].slice(0, maxItens);
}

async function cachearBlobsLote(
  page: Page,
  sessao: SessaoWhatsappWebAtiva,
  lote: readonly ItemMensagemDomBruto[],
  jidConversa: string,
  titulo: string
): Promise<void> {
  const faltandoBlob = lote.filter(i => i.ehImagem && i.blobUrl && !sessao.cacheMidia.get(i.dataId)?.base64);
  if (faltandoBlob.length === 0) return;
  const blobs = await lerBlobsVisiveisBase64(page, faltandoBlob);
  for (const item of faltandoBlob) {
    const base64 = item.blobUrl ? blobs.get(item.blobUrl) : undefined;
    if (!base64) continue;
    registrarCacheMidia(sessao, {
      dataId: item.dataId,
      base64,
      mimetype: 'image/jpeg',
      jidConversa,
      tituloConversa: titulo,
      ehDocumento: false
    });
  }
}

export async function coletarHistoricoConversaAbertaWweb(
  page: Page,
  sessao: SessaoWhatsappWebAtiva,
  entrada: {
    readonly jidConversa: string;
    readonly titulo: string;
    readonly diasHistorico: number;
    readonly maxScrolls: number;
  }
): Promise<{ itens: ItemMensagemDomBruto[]; haMaisAntigas: boolean }> {
  const agoraSec = Math.floor(Date.now() / 1000);
  const cutoffSec = agoraSec - Math.max(1, entrada.diasHistorico) * 86_400;
  const lotes: ItemMensagemDomBruto[][] = [];
  const idsVistos = new Set<string>();
  let atingiuTopo = false;
  let estagnados = 0;

  for (let passo = 0; passo <= entrada.maxScrolls; passo++) {
    const lote = await coletarMensagensVisiveisDom(page);
    if (lote.length > 0) {
      lotes.push(lote);
      // Em rolagem longa (>14 dias), evita baixar blobs de miniaturas antigas a cada passo;
      // o anexo é baixado sob demanda se o subagente realmente precisar abri-lo.
      if (entrada.diasHistorico <= 14 || passo <= 1) {
        await cachearBlobsLote(page, sessao, lote, entrada.jidConversa, entrada.titulo);
      }
    }

    const antesCount = idsVistos.size;
    let oldestTs: number | null = null;
    for (const m of lote) {
      idsVistos.add(m.dataId);
      const ts =
        parseTimestampOpcionalPrePlainText(m.prePlainText) ??
        parseDataDivisorWhatsappWeb(m.dataDivisorTexto, m.dataHoraCabecalho);
      if (ts !== null && (oldestTs === null || ts < oldestTs)) oldestTs = ts;
    }

    if (oldestTs !== null && oldestTs < cutoffSec) break;
    if (passo >= entrada.maxScrolls) break;

    if (idsVistos.size === antesCount && passo > 0) {
      estagnados += 1;
      if (estagnados >= 2) {
        atingiuTopo = true;
        break;
      }
    } else {
      estagnados = 0;
    }

    const boxMain = await page.locator('#main [data-testid="conversation-panel-messages"], #main').first().boundingBox().catch(() => null);
    if (boxMain && boxMain.width > 40 && boxMain.height > 40) {
      await page.mouse.move(boxMain.x + boxMain.width * 0.5, boxMain.y + boxMain.height * 0.5).catch(() => undefined);
      await page.mouse.wheel(0, -680).catch(() => undefined);
    }

    const estadoScroll = await page.evaluate(() => {
      const btn = [...document.querySelectorAll('#main button, #main [role="button"]')].find(b =>
        /mensagens anteriores|older messages|carregar mais/i.test(b.textContent || '')
      );
      if (btn) {
        (btn as HTMLElement).click();
        return { clicou: true, noTopo: false, curta: false };
      }
      const direto = document.querySelector('#main [data-testid="conversation-panel-messages"]');
      const container =
        (direto && direto.scrollHeight > direto.clientHeight + 20 ? direto : null) ||
        [...document.querySelectorAll('#main div')].find(
          d => d.scrollHeight > d.clientHeight + 20 && /auto|scroll/i.test(getComputedStyle(d).overflowY)
        ) ||
        [...document.querySelectorAll('#main div')].find(d => d.scrollHeight > d.clientHeight + 20);
      if (!container) return { clicou: false, noTopo: true, curta: true };
      const semRolagem = container.scrollHeight <= container.clientHeight + 12;
      const antesTop = container.scrollTop;
      if (antesTop > 4) {
        container.scrollTop = Math.max(0, antesTop - Math.max(520, Math.round(container.clientHeight * 0.7)));
      }
      return { clicou: false, noTopo: antesTop <= 4, curta: semRolagem };
    }).catch(() => ({ clicou: false, noTopo: true, curta: true }));

    if (estadoScroll.curta && !estadoScroll.clicou) {
      atingiuTopo = true;
      break;
    }
    await page.waitForTimeout(estadoScroll.clicou ? 850 : 300);
    if (estadoScroll.noTopo && estagnados >= 1) {
      atingiuTopo = true;
      break;
    }
  }

  const itens = mesclarLotesCronologicosWweb(lotes);
  return { itens, haMaisAntigas: !atingiuTopo };
}
