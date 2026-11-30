/**
 * Implementa `PortaAgenteNavegadorWweb` operando o Playwright real do WhatsApp
 * Web como um humano: lista/rola conversas, pesquisa na barra lateral, abre
 * chats, rola histórico completo para cima, inspeciona anexos e tira print da
 * tela sob demanda.
 */

import type { Page } from 'playwright-core';
import { extrairDadosNfsePdf } from '../fiscal/regras/extrair-dados-nfse-pdf.js';
import { decodificarBase64Midia, type PortaLerComprovante } from '../midia/midia-tipos.js';
import { validarCpf } from '../paciente/validar-cpf.js';
import { mascararCpfSeguro } from '../whatsapp/regras/extrair-dados-pessoais-conversa.js';
import { decodificarXmlBase64, extrairTomadorXmlNfse } from '../whatsapp/regras/extrair-tomador-xml-nfse.js';
import {
  coletarHistoricoConversaAbertaWweb,
  extrairChatsAcumuladosLateralWweb
} from './whatsapp-web-historico-dom.js';
import {
  abrirConversaPorTituloOuTelefone,
  baixarMidiaOuDocPorDataIdWweb,
  coletarMensagensVisiveisDom,
  dispensarModaisWweb,
  extrairChatsVisiveisDom,
  lerBlobsVisiveisBase64,
  registrarCacheMidia
} from './whatsapp-web-leitor-dom.js';
import {
  classificarAnexoDomWweb,
  extrairAutorPrePlainText,
  extrairTelefoneDeTituloOuJid,
  gerarJidSinteticoContato,
  parseDataIdWhatsappWeb,
  resolverTimestampsOrdenadosWweb
} from './whatsapp-web-parser.js';
import {
  abrirDocumentosEMidiasContatoWweb,
  abrirELerPerfilContatoWweb,
  executarAcaoHumanaTelaWweb,
  voltarPaginaInicialWweb
} from './whatsapp-web-operacao-humana.js';
import type {
  ConversaAbertaWweb,
  ItemConversaListaWweb,
  MensagemLidaWweb,
  PortaAgenteNavegadorWweb,
  ResultadoAnexoWweb
} from './porta-agente-navegador-wweb.js';
import type { ItemChatDomBruto, SessaoWhatsappWebAtiva } from './whatsapp-web-tipos.js';

export interface AdaptadorNavegadorAgenteDeps {
  readonly instancia: string;
  readonly resolverSessao: (instancia: string) => Promise<SessaoWhatsappWebAtiva | null>;
  readonly enfileirar: <T>(sessao: SessaoWhatsappWebAtiva, fn: () => Promise<T>) => Promise<T>;
  readonly lerComprovante?: PortaLerComprovante['ler'] | null;
  readonly extrairTextoPdf: (buffer: Buffer) => Promise<string>;
}

function formatarTimestampParaLista(tsSeg: number): { horarioBr: string; dataIso: string } {
  const dt = new Date(tsSeg * 1000);
  const dataIso = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(dt);
  const horarioBr = new Intl.DateTimeFormat('pt-BR', {
    timeZone: 'America/Sao_Paulo',
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit'
  }).format(dt);
  return { horarioBr, dataIso };
}

function mapearChatsParaLista(
  sessao: SessaoWhatsappWebAtiva,
  chats: readonly ItemChatDomBruto[]
): ItemConversaListaWweb[] {
  return chats.map(chat => {
    const remoteJid = gerarJidSinteticoContato(chat.titulo);
    sessao.mapaJidTitulo.set(remoteJid, chat.titulo);
    return {
      titulo: chat.titulo,
      remoteJid,
      telefone: extrairTelefoneDeTituloOuJid(chat.titulo),
      preview: chat.preview,
      horario: chat.horario,
      naoLidas: chat.naoLidas
    };
  });
}

async function coletarConversaNoMain(
  page: Page,
  sessao: SessaoWhatsappWebAtiva,
  jidConversa: string,
  titulo: string,
  opcoes?: { readonly diasHistorico?: number; readonly maxScrolls?: number }
): Promise<ConversaAbertaWweb> {
  const dias = opcoes?.diasHistorico;
  let itens: Awaited<ReturnType<typeof coletarMensagensVisiveisDom>>;
  let blobs = new Map<string, string>();
  let haMaisAntigasResultado: boolean | undefined;

  if (dias && dias > 1) {
    const maxScrolls = opcoes?.maxScrolls ?? Math.min(24, Math.max(4, Math.ceil(dias / 5)));
    const coletado = await coletarHistoricoConversaAbertaWweb(page, sessao, {
      jidConversa,
      titulo,
      diasHistorico: dias,
      maxScrolls
    });
    itens = coletado.itens;
    haMaisAntigasResultado = coletado.haMaisAntigas;
  } else {
    itens = await coletarMensagensVisiveisDom(page);
    blobs = await lerBlobsVisiveisBase64(page, itens);
  }
  const mensagens: MensagemLidaWweb[] = [];
  const timestamps = resolverTimestampsOrdenadosWweb(itens);
  const ordenados = itens
    .map((item, idx) => {
      const autor = extrairAutorPrePlainText(item.prePlainText);
      const autorNorm = autor?.toLowerCase() ?? '';
      const tituloNorm = titulo.trim().toLowerCase();
      const ehClinica = item.remetenteHint
        ? item.remetenteHint === 'clinica'
        : Boolean(
            autorNorm &&
            (/^(você|voce|you)$/i.test(autorNorm) ||
              (tituloNorm && autorNorm !== tituloNorm && !tituloNorm.includes(autorNorm)))
          );
      return {
        item,
        idx,
        parsed: parseDataIdWhatsappWeb(item.dataId, { fallbackJid: jidConversa, ehClinica }),
        ts: timestamps[idx]!
      };
    })
    .filter(
      (entry): entry is { item: typeof itens[number]; idx: number; parsed: NonNullable<ReturnType<typeof parseDataIdWhatsappWeb>>; ts: number } =>
        Boolean(entry.parsed)
    )
    .sort((a, b) => a.ts - b.ts || a.idx - b.idx);

  for (const { item, parsed, ts } of ordenados) {
    const anexoClass = classificarAnexoDomWweb(item);
    const ehAudio = Boolean(item.ehAudio) || (!anexoClass.tipoMidia && !item.texto && /audio|voz|voice/i.test(item.prePlainText + item.dataId));
    const { horarioBr, dataIso } = formatarTimestampParaLista(ts);
    const textoFinal = item.texto || (item.ehApagada ? '[mensagem apagada]' : '');

    if (item.ehImagem && item.blobUrl && blobs.has(item.blobUrl)) {
      registrarCacheMidia(sessao, {
        dataId: item.dataId,
        base64: blobs.get(item.blobUrl),
        mimetype: 'image/jpeg',
        jidConversa,
        tituloConversa: titulo,
        ehDocumento: false
      });
    } else if (anexoClass.tipoMidia) {
      registrarCacheMidia(sessao, {
        dataId: item.dataId,
        mimetype: anexoClass.mimetype,
        jidConversa,
        tituloConversa: titulo,
        nomeArquivo: item.nomeArquivo,
        ehDocumento: anexoClass.tipoMidia === 'documento'
      });
    }

    mensagens.push({
      mensagemId: item.dataId,
      remetente: parsed.fromMe ? 'clinica' : 'paciente',
      horarioBr: item.dataHoraCabecalho ? `${dataIso.slice(8, 10)}/${dataIso.slice(5, 7)} ${item.dataHoraCabecalho}` : horarioBr,
      dataIso,
      texto: textoFinal,
      anexo: anexoClass.tipoMidia
        ? { tipo: anexoClass.ehPdf ? 'pdf' : anexoClass.ehXml ? 'xml' : 'imagem', nomeArquivo: item.nomeArquivo ?? null }
        : ehAudio ? { tipo: 'audio', nomeArquivo: null } : null
    });
  }

  const haMaisAntigas =
    haMaisAntigasResultado ??
    (await page.evaluate(() => {
      const btn = [...document.querySelectorAll('#main button, #main [role="button"]')].some(b =>
        /mensagens anteriores|older messages|carregar mais/i.test(b.textContent || '')
      );
      if (btn) return true;
      const direto = document.querySelector('#main [data-testid="conversation-panel-messages"]');
      const container =
        (direto && direto.scrollHeight > direto.clientHeight + 20 ? direto : null) ||
        [...document.querySelectorAll('#main div')].find(
          d => d.scrollHeight > d.clientHeight + 20 && /auto|scroll/i.test(getComputedStyle(d).overflowY)
        ) ||
        [...document.querySelectorAll('#main div')].find(d => d.scrollHeight > d.clientHeight + 20) ||
        document.querySelector('#main [role="application"]')?.parentElement;
      return Boolean(container && container.scrollTop > 12);
    }).catch(() => false));

  const mensagensRecortadas = mensagens.length > 220 ? mensagens.slice(-220) : mensagens;

  return {
    ok: true,
    titulo,
    remoteJid: jidConversa,
    telefone: extrairTelefoneDeTituloOuJid(titulo) ?? extrairTelefoneDeTituloOuJid(jidConversa),
    mensagens: mensagensRecortadas,
    haMaisAntigas,
    periodoMaisAntigoIso: mensagensRecortadas[0]?.dataIso ?? null,
    totalMensagensLidas: mensagens.length
  };
}

async function limparBuscaLateralWweb(page: Page, usarEscape = true): Promise<void> {
  const btnLimpar = page
    .locator(
      '#side button[aria-label="End icon button"], #side [aria-label*="Limpar" i], #side [aria-label*="Cancelar" i], #side [data-icon="x-alt"], #side button[aria-label*="Voltar" i]'
    )
    .first();
  if (await btnLimpar.isVisible().catch(() => false)) {
    await btnLimpar.click({ timeout: 2_000 }).catch(() => undefined);
    await page.waitForTimeout(350);
    return;
  }
  const inputBusca = page.locator('#side input[data-tab="3"], #side [contenteditable="true"], #side input').first();
  const valorAtual = await inputBusca.inputValue().catch(() => '');
  if (valorAtual && (await inputBusca.isVisible().catch(() => false))) {
    await inputBusca.fill('').catch(() => undefined);
  }
  if (usarEscape) await page.keyboard.press('Escape').catch(() => undefined);
}

export function criarAdaptadorNavegadorAgenteWweb(deps: AdaptadorNavegadorAgenteDeps): PortaAgenteNavegadorWweb {
  let alvoAtual: { jid: string; titulo: string } | null = null;

  return {
    instancia: deps.instancia,

    async listarConversasVisiveis(opcoes) {
      const sessao = await deps.resolverSessao(deps.instancia);
      if (!sessao) return { ok: false, conversas: [], motivo: 'WHATSAPP_WEB_DESCONECTADO' };
      return deps.enfileirar(sessao, async () => {
        await sessao.page.waitForSelector('#pane-side', { state: 'visible', timeout: 12_000 }).catch(() => null);
        await dispensarModaisWweb(sessao.page);
        await limparBuscaLateralWweb(sessao.page, false);
        const listaPronta = await sessao.page.locator('#pane-side').first().isVisible().catch(() => false);
        if (!listaPronta) {
          return { ok: false, conversas: [], motivo: 'LISTA_CONVERSAS_NAO_CARREGADA' };
        }
        const chats = await extrairChatsAcumuladosLateralWweb(sessao.page, opcoes);
        return { ok: true, conversas: mapearChatsParaLista(sessao, chats) };
      });
    },

    async pesquisarConversas(termo) {
      const sessao = await deps.resolverSessao(deps.instancia);
      if (!sessao) return { ok: false, conversas: [], motivo: 'WHATSAPP_WEB_DESCONECTADO' };
      const busca = termo.trim();
      if (!busca) return { ok: false, conversas: [], motivo: 'TERMO_VAZIO' };

      return deps.enfileirar(sessao, async () => {
        await dispensarModaisWweb(sessao.page);
        await limparBuscaLateralWweb(sessao.page, false);
        const input = sessao.page.locator('#side input[data-tab="3"], #side [contenteditable="true"], #side input').first();
        if (!(await input.isVisible().catch(() => false))) {
          return { ok: false, conversas: [], motivo: 'CAMPO_BUSCA_INDISPONIVEL' };
        }
        const antes = await sessao.page.evaluate(() => {
          const rows = [...document.querySelectorAll('#pane-side [data-testid="cell-frame-container"]')];
          return {
            total: rows.length,
            primeiro: rows[0]?.querySelector('span[title]')?.getAttribute('title') || ''
          };
        }).catch(() => ({ total: 0, primeiro: '' }));
        await input.click({ timeout: 4_000 });
        await input.fill(busca);
        const esperarFiltro = async (timeoutMs: number) =>
          sessao.page
            .waitForFunction(
              ({ primeiroAntes, totalAntes, termo }: { primeiroAntes: string; totalAntes: number; termo: string }) => {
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
                const rows = [...document.querySelectorAll('#pane-side [data-testid="cell-frame-container"]')];
                if (rows.length === 0) return false;
                const primeiroAgora = (rows[0]?.querySelector('span[title]')?.getAttribute('title') || '').trim();
                const termoLower = termo.toLowerCase();
                if (primeiroAgora.toLowerCase().includes(termoLower)) return true;
                return Boolean(primeiroAntes && primeiroAgora !== primeiroAntes && rows.length < Math.max(4, totalAntes));
              },
              { primeiroAntes: antes.primeiro, totalAntes: antes.total, termo: busca },
              { timeout: timeoutMs }
            )
            .then(() => true)
            .catch(() => false);

        const filtrou = await esperarFiltro(3_500);
        if (!filtrou) {
          await input.click({ timeout: 2_000 }).catch(() => undefined);
          await sessao.page.keyboard.press('Control+A').catch(() => undefined);
          await sessao.page.keyboard.press('Backspace').catch(() => undefined);
          await input.pressSequentially(busca, { delay: 25 }).catch(() => undefined);
          await esperarFiltro(3_500);
        }
        await sessao.page.waitForTimeout(250);
        const chats = await extrairChatsVisiveisDom(sessao.page, 20);
        const conversas = mapearChatsParaLista(sessao, chats);
        await limparBuscaLateralWweb(sessao.page);
        return { ok: true, conversas };
      });
    },

    async abrirConversa(alvo, opcoes) {
      const sessao = await deps.resolverSessao(deps.instancia);
      if (!sessao) {
        return { ok: false, titulo: null, remoteJid: null, telefone: null, mensagens: [], haMaisAntigas: false, motivo: 'WHATSAPP_WEB_DESCONECTADO' };
      }
      return deps.enfileirar(sessao, async () => {
        const abriu = await abrirConversaPorTituloOuTelefone(sessao.page, sessao, alvo);
        if (!abriu) {
          return { ok: false, titulo: null, remoteJid: null, telefone: null, mensagens: [], haMaisAntigas: false, motivo: 'CONVERSA_NAO_ENCONTRADA' };
        }
        const tituloHeader = await sessao.page.evaluate(() => {
          const valido = (txt: string) =>
            Boolean(txt) &&
            !/^(conta comercial|business account)$/i.test(txt) &&
            !/clique para|click here|dados do contato|contact info/i.test(txt);
          for (const el of document.querySelectorAll('#main header span[dir="auto"]')) {
            const txt = (el.textContent || '').trim();
            if (valido(txt)) return txt;
          }
          for (const el of document.querySelectorAll('#main header span[title]')) {
            const txt = (el.getAttribute('title') || el.textContent || '').trim();
            if (valido(txt)) return txt;
          }
          return null;
        }).catch(() => null);
        const titulo = (tituloHeader || sessao.mapaJidTitulo.get(alvo) || alvo).trim();
        const jid = alvo.includes('@') ? alvo : gerarJidSinteticoContato(titulo);
        sessao.mapaJidTitulo.set(jid, titulo);
        alvoAtual = { jid, titulo };
        await limparBuscaLateralWweb(sessao.page, false);
        return coletarConversaNoMain(sessao.page, sessao, jid, titulo, {
          diasHistorico: opcoes?.diasHistorico ?? 14,
          maxScrolls: opcoes?.maxScrolls
        });
      });
    },

    async rolarConversaParaCima(passos = 2) {
      const sessao = await deps.resolverSessao(deps.instancia);
      if (!sessao || !alvoAtual) {
        return { ok: false, titulo: null, remoteJid: null, telefone: null, mensagens: [], haMaisAntigas: false, motivo: 'NENHUMA_CONVERSA_ABERTA' };
      }
      const atual = alvoAtual;
      return deps.enfileirar(sessao, async () => {
        const qtd = Math.min(6, Math.max(1, Math.round(passos)));
        for (let i = 0; i < qtd; i++) {
          const clicou = await sessao.page.evaluate(() => {
            const btn = [...document.querySelectorAll('#main button, #main [role="button"]')].find(b =>
              /mensagens anteriores|older messages|carregar mais/i.test(b.textContent || '')
            );
            if (btn) { (btn as HTMLElement).click(); return true; }
            const direto = document.querySelector('#main [data-testid="conversation-panel-messages"]');
            const container =
              (direto && direto.scrollHeight > direto.clientHeight + 20 ? direto : null) ||
              [...document.querySelectorAll('#main div')].find(
                d => d.scrollHeight > d.clientHeight + 20 && /auto|scroll/i.test(getComputedStyle(d).overflowY)
              ) ||
              [...document.querySelectorAll('#main div')].find(d => d.scrollHeight > d.clientHeight + 20) ||
              document.querySelector('#main [role="application"]')?.parentElement;
            if (container) container.scrollTop = 0;
            return false;
          }).catch(() => false);
          await sessao.page.waitForTimeout(clicou ? 1100 : 650);
        }
        return coletarConversaNoMain(sessao.page, sessao, atual.jid, atual.titulo);
      });
    },

    async inspecionarAnexo(mensagemId): Promise<ResultadoAnexoWweb> {
      const sessao = await deps.resolverSessao(deps.instancia);
      if (!sessao) return { ok: false, tipo: 'desconhecido', motivo: 'WHATSAPP_WEB_DESCONECTADO' };
      return deps.enfileirar(sessao, async () => {
        const cache = sessao.cacheMidia.get(mensagemId);
        let bruto: { base64?: string; mimetype?: string } | null = cache?.base64
          ? { base64: cache.base64, mimetype: cache.mimetype }
          : null;
        if (!bruto) {
          if (cache?.jidConversa && alvoAtual?.jid !== cache.jidConversa) {
            const abriuAnexo = await abrirConversaPorTituloOuTelefone(sessao.page, sessao, cache.jidConversa);
            if (abriuAnexo) alvoAtual = { jid: cache.jidConversa, titulo: cache.tituloConversa };
          }
          bruto = await baixarMidiaOuDocPorDataIdWweb(sessao.page, mensagemId, Boolean(cache?.ehDocumento));
        }
        const mime = bruto?.mimetype || cache?.mimetype || (cache?.ehDocumento ? 'application/pdf' : 'image/jpeg');
        const dec = decodificarBase64Midia(bruto?.base64, mime);
        if (!dec.ok) {
          // Fecha popups como "Documento indisponível" para não cobrir a conversa nem prints futuros.
          await dispensarModaisWweb(sessao.page).catch(() => undefined);
          return {
            ok: false,
            tipo: cache?.ehDocumento ? 'pdf' : cache ? 'imagem' : 'desconhecido',
            midiaExpirada: true,
            motivo: 'MIDIA_EXPIRADA_OU_INDISPONIVEL'
          };
        }

        if (cache?.nomeArquivo?.toLowerCase().endsWith('.xml') || mime.includes('xml')) {
          const xmlStr = decodificarXmlBase64(bruto?.base64 || '');
          const xml = xmlStr ? extrairTomadorXmlNfse(xmlStr) : null;
          if (!xml?.ehNfse) return { ok: true, tipo: 'xml', ehNfseAnterior: false };
          return {
            ok: true,
            tipo: 'xml',
            ehNfseAnterior: true,
            dadosNfse: {
              tomadorNome: xml.tomadorNome,
              tomadorCpfMascarado: mascararCpfSeguro(xml.tomadorCpf),
              dataEmissao: xml.dataEmissaoIso,
              valorCentavos: xml.valorCentavos,
              chaveAcesso: xml.chaveAcesso
            },
            cpfValidadoInterno: xml.tomadorCpf,
            nomeCompletoInterno: xml.tomadorNome,
            emailInterno: xml.tomadorEmail,
            cepInterno: xml.tomadorCep
          };
        }

        if (dec.tipo === 'pdf') {
          const texto = await deps.extrairTextoPdf(dec.midia.buffer).catch(() => '');
          const nfse = extrairDadosNfsePdf(texto);
          if (nfse.ehNfse) {
            return {
              ok: true,
              tipo: 'pdf',
              ehNfseAnterior: true,
              dadosNfse: {
                tomadorNome: nfse.tomadorNome,
                tomadorCpfMascarado: mascararCpfSeguro(nfse.tomadorCpf),
                dataEmissao: nfse.dataEmissaoIso,
                valorCentavos: nfse.valorCentavos,
                chaveAcesso: null
              },
              cpfValidadoInterno: nfse.tomadorCpf,
              nomeCompletoInterno: nfse.tomadorNome,
              emailInterno: nfse.tomadorEmail,
              cepInterno: nfse.tomadorCep
            };
          }
          if (deps.lerComprovante) {
            const lido = await deps.lerComprovante(dec.midia).catch(() => null);
            if (lido?.ok) {
              const cpf = lido.dados.cpfPagador && validarCpf(lido.dados.cpfPagador) ? lido.dados.cpfPagador : null;
              return {
                ok: true,
                tipo: 'pdf',
                ehComprovante: lido.dados.ehComprovante,
                dadosComprovante: {
                  nomePagador: lido.dados.nomePagador ?? null,
                  cpfPagadorMascarado: mascararCpfSeguro(cpf),
                  valorCentavos: lido.dados.valorCentavos ?? null,
                  dataPagamento: lido.dados.dataPagamento ?? null,
                  identificadorTransacao: lido.dados.identificadorTransacao ?? null
                },
                cpfValidadoInterno: cpf,
                nomeCompletoInterno: lido.dados.nomePagador ?? null
              };
            }
          }
          return { ok: true, tipo: 'pdf', ehComprovante: false, textoExtraidoCurto: texto.slice(0, 300) || null };
        }

        if (dec.tipo === 'imagem' && deps.lerComprovante) {
          const lido = await deps.lerComprovante(dec.midia).catch(() => null);
          if (lido?.ok) {
            const cpf = lido.dados.cpfPagador && validarCpf(lido.dados.cpfPagador) ? lido.dados.cpfPagador : null;
            return {
              ok: true,
              tipo: 'imagem',
              ehComprovante: lido.dados.ehComprovante,
              dadosComprovante: {
                nomePagador: lido.dados.nomePagador ?? null,
                cpfPagadorMascarado: mascararCpfSeguro(cpf),
                valorCentavos: lido.dados.valorCentavos ?? null,
                dataPagamento: lido.dados.dataPagamento ?? null,
                identificadorTransacao: lido.dados.identificadorTransacao ?? null
              },
              cpfValidadoInterno: cpf,
              nomeCompletoInterno: lido.dados.nomePagador ?? null
            };
          }
        }
        return { ok: false, tipo: dec.tipo === 'imagem' ? 'imagem' : 'desconhecido', motivo: 'NAO_FOI_POSSIVEL_LER_ANEXO' };
      });
    },

    async interagirOuFecharAviso(opcoes) {
      const sessao = await deps.resolverSessao(deps.instancia);
      if (!sessao) return { ok: false, fechado: false, detalhe: 'WHATSAPP_WEB_DESCONECTADO' };
      return deps.enfileirar(sessao, async () => {
        const alvoBotao = opcoes?.textoBotao?.trim();
        let detalhe = 'tentativa automatica de dispensar modais';
        if (alvoBotao) {
          const regex = new RegExp(alvoBotao.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
          const candidatoDialog = sessao.page
            .locator('[role="dialog"] button, [role="dialog"] [role="button"]')
            .filter({ hasText: regex })
            .first();
          const candidatoPagina = sessao.page
            .locator('button, [role="button"]')
            .filter({ hasText: regex })
            .first();
          const btn = (await candidatoDialog.isVisible().catch(() => false))
            ? candidatoDialog
            : candidatoPagina;
          if (await btn.isVisible().catch(() => false)) {
            await btn.click({ timeout: 3_000 }).catch(() => undefined);
            await sessao.page.waitForTimeout(350);
            detalhe = `clique em "${alvoBotao}"`;
          } else {
            await dispensarModaisWweb(sessao.page);
            detalhe = `botao "${alvoBotao}" nao visivel; dispensarModaisWweb executado`;
          }
        } else {
          await dispensarModaisWweb(sessao.page);
        }
        const dialogAindaVisivel = await sessao.page.locator('[role="dialog"]').first().isVisible().catch(() => false);
        return { ok: true, fechado: !dialogAindaVisivel, detalhe };
      });
    },

    async capturarTelaVisual() {
      const sessao = await deps.resolverSessao(deps.instancia);
      if (!sessao) return { ok: false, motivo: 'WHATSAPP_WEB_DESCONECTADO' };
      return deps.enfileirar(sessao, async () => {
        await dispensarModaisWweb(sessao.page).catch(() => undefined);
        const vp = sessao.page.viewportSize() ?? { width: 1280, height: 800 };
        const buf = await sessao.page.screenshot({ type: 'jpeg', quality: 68 });
        return { ok: true, imagemBase64Jpeg: buf.toString('base64'), largura: vp.width, altura: vp.height };
      });
    },

    async abrirPerfilContato(opcoes) {
      const sessao = await deps.resolverSessao(deps.instancia);
      if (!sessao) {
        return {
          ok: false,
          nomePerfil: null,
          nomePublico: null,
          telefone: null,
          recado: null,
          temFotoPerfil: false,
          resumoMidiasLinksDocs: null,
          motivo: 'WHATSAPP_WEB_DESCONECTADO'
        };
      }
      return deps.enfileirar(sessao, () => abrirELerPerfilContatoWweb(sessao.page, opcoes));
    },

    async listarDocumentosMidiasContato(aba) {
      const sessao = await deps.resolverSessao(deps.instancia);
      if (!sessao) return { ok: false, aba: aba ?? 'documentos', itens: [], motivo: 'WHATSAPP_WEB_DESCONECTADO' };
      return deps.enfileirar(sessao, () => abrirDocumentosEMidiasContatoWweb(sessao.page, aba));
    },

    async voltarPaginaInicial() {
      const sessao = await deps.resolverSessao(deps.instancia);
      if (!sessao) return { ok: false, detalhe: 'WHATSAPP_WEB_DESCONECTADO' };
      return deps.enfileirar(sessao, () => voltarPaginaInicialWweb(sessao.page));
    },

    async executarAcaoTela(acao) {
      const sessao = await deps.resolverSessao(deps.instancia);
      if (!sessao) return { ok: false, acaoExecutada: 'desconectado', detalhe: 'WHATSAPP_WEB_DESCONECTADO' };
      return deps.enfileirar(sessao, () => executarAcaoHumanaTelaWweb(sessao.page, acao));
    }
  };
}
