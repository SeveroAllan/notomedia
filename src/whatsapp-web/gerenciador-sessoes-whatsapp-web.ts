/**
 * Gerenciador único de sessões persistentes do WhatsApp Web em navegador virtual
 * (Playwright) para consultórios sem agenda digital. Mantém perfis em disco,
 * serializa acessos à aba por conta, monitora novas mídias em tempo real e
 * expõe a mesma interface `CanalWhatsappClinica` usada pelo restante do Noto.
 */

import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import {
  ARGUMENTOS_CHROMIUM_WWEB,
  INTERVALO_MONITOR_MENSAGENS_WWEB_MS,
  MAX_CONVERSAS_VARREDURA_WWEB,
  URL_WHATSAPP_WEB,
  USER_AGENT_WHATSAPP_WEB
} from './whatsapp-web-config.js';
import { detectarExecutavelNavegador } from './detectar-executavel-navegador.js';
import {
  abrirConversaPorTituloOuTelefone,
  baixarMidiaOuDocPorDataIdWweb,
  converterChatsDomParaContatos,
  extrairChatsVisiveisDom,
  rolarEColetarConversaWweb
} from './whatsapp-web-leitor-dom.js';
import { enviarPdfWhatsappWeb, enviarTextoWhatsappWeb } from './whatsapp-web-enviador.js';
import { verificarNovasMensagensSessaoWweb } from './whatsapp-web-monitor.js';
import {
  capturarQrBase64Wweb,
  estaLogadoWhatsappWeb,
  garantirPaginaWhatsappWeb,
  gerarCodigoPareamentoWweb
} from './whatsapp-web-pareamento.js';
import { extrairTelefoneDeTituloOuJid, nomeInstanciaWhatsappWeb } from './whatsapp-web-parser.js';
import {
  buscarDadosMedicoWweb,
  garantirInstanciaWwebPendente,
  listarInstanciasWwebConectadas,
  marcarInstanciaWwebConectadaDb
} from './whatsapp-web-repositorio.js';
import type {
  CanalWhatsappClinica,
  GerenciadorWhatsappWebDeps,
  ResultadoPareamentoWweb,
  SessaoWhatsappWebAtiva
} from './whatsapp-web-tipos.js';
import type { ResultadoStatusWhatsapp } from '../onboarding/io/consultar-status-instancia-whatsapp.js';
import type { PortaLerComprovante } from '../midia/midia-tipos.js';
import type { MensagemMidiaWhatsapp } from '../whatsapp/regras/selecionar-comprovantes-sem-nota.js';
import type { MensagemDocumentoEvolution } from '../whatsapp/regras/selecionar-ultimo-pdf-por-conversa.js';
import { criarAdaptadorNavegadorAgenteWweb } from './adaptador-navegador-agente-wweb.js';
import type { PortaAgenteNavegadorWweb } from './porta-agente-navegador-wweb.js';
import { liberarLockPerfilWweb } from './recuperar-lock-perfil-wweb.js';

export function criarGerenciadorSessoesWhatsappWeb(deps: GerenciadorWhatsappWebDeps): CanalWhatsappClinica & {
  iniciarPareamento(entrada: {
    medicoId: string;
    modoConexao?: 'codigo' | 'qrcode';
    telefoneConsultorio?: string;
  }): Promise<ResultadoPareamentoWweb>;
  consultarStatus(entrada: {
    medicoId: string;
    consultarCodigo?: boolean;
  }): Promise<ResultadoStatusWhatsapp>;
  criarPortaAgente?(
    instancia: string,
    extras: {
      readonly lerComprovante?: PortaLerComprovante['ler'] | null;
      readonly extrairTextoPdf: (buffer: Buffer) => Promise<string>;
    }
  ): PortaAgenteNavegadorWweb;
  restaurarSessoesConectadas(): Promise<number>;
  iniciarMonitoramento(): void;
  encerrarTodas(): Promise<void>;
} {
  const sessoes = new Map<string, SessaoWhatsappWebAtiva>();
  const aberturasEmAndamento = new Map<string, Promise<SessaoWhatsappWebAtiva>>();
  const ocupadas = new Set<string>();
  const ultimaOperacaoAgenteMs = new Map<string, number>();
  let timerMonitor: NodeJS.Timeout | null = null;
  let encerrando = false;

  async function enfileirar<T>(sessao: SessaoWhatsappWebAtiva, fn: () => Promise<T>): Promise<T> {
    const anterior = sessao.filaOperacoes.catch(() => undefined);
    const proxima = anterior.then(async () => {
      ocupadas.add(sessao.nomeInstancia);
      try { return await fn(); } finally { ocupadas.delete(sessao.nomeInstancia); }
    });
    sessao.filaOperacoes = proxima;
    return proxima;
  }

  async function marcarConectada(sessao: SessaoWhatsappWebAtiva): Promise<void> {
    if (!sessao.conectado) {
      sessao.conectado = true;
      await marcarInstanciaWwebConectadaDb(deps.pool, sessao.nomeInstancia).catch(() => undefined);
      await deps.aoConectar?.(sessao.nomeInstancia, sessao.medicoId);
    }
  }

  async function abrirOuReusarSessao(entrada: {
    medicoId: string;
    contaId: string;
    nomeInstancia?: string;
  }): Promise<SessaoWhatsappWebAtiva> {
    const nomeInstancia = entrada.nomeInstancia || nomeInstanciaWhatsappWeb(entrada.medicoId);
    const existente = sessoes.get(nomeInstancia);
    if (existente && !existente.page.isClosed()) return existente;
    const emCurso = aberturasEmAndamento.get(nomeInstancia);
    if (emCurso) return emCurso;

    const abertura = (async (): Promise<SessaoWhatsappWebAtiva> => {
      const perfilDir = join(deps.diretorioPerfis, nomeInstancia);
      mkdirSync(perfilDir, { recursive: true });
      const executavel = detectarExecutavelNavegador(deps.executavelNavegador);
      const headless = deps.headless ?? (process.env['WHATSAPP_WEB_HEADLESS'] !== 'false');
      const opcoesContexto = {
        ...(executavel ? { executablePath: executavel } : {}),
        headless,
        viewport: { width: 1280, height: 900 },
        locale: 'pt-BR',
        timezoneId: 'America/Sao_Paulo',
        userAgent: USER_AGENT_WHATSAPP_WEB,
        acceptDownloads: true,
        args: [...ARGUMENTOS_CHROMIUM_WWEB]
      };

      let context: Awaited<ReturnType<typeof chromium.launchPersistentContext>>;
      try {
        context = await chromium.launchPersistentContext(perfilDir, opcoesContexto);
      } catch (erroInicial) {
        console.warn(`[WhatsApp Web] Falha inicial ao abrir perfil ${nomeInstancia}; recuperando lock órfão:`, erroInicial instanceof Error ? erroInicial.message : String(erroInicial));
        await liberarLockPerfilWweb(perfilDir);
        context = await chromium.launchPersistentContext(perfilDir, opcoesContexto);
      }

      const page = context.pages()[0] ?? await context.newPage();
      const sessao: SessaoWhatsappWebAtiva = {
        nomeInstancia,
        medicoId: entrada.medicoId,
        contaId: entrada.contaId,
        perfilDir,
        context,
        page,
        conectado: false,
        monitorSemeado: false,
        idsVistosMonitor: new Set(),
        cacheMidia: new Map(),
        mapaJidTitulo: new Map(),
        filaOperacoes: Promise.resolve()
      };
      context.on('close', () => { sessoes.delete(nomeInstancia); });
      sessoes.set(nomeInstancia, sessao);
      await page.goto(URL_WHATSAPP_WEB, { waitUntil: 'domcontentloaded', timeout: 35_000 }).catch(() => undefined);
      return sessao;
    })();

    aberturasEmAndamento.set(nomeInstancia, abertura);
    try {
      return await abertura;
    } finally {
      aberturasEmAndamento.delete(nomeInstancia);
    }
  }

  async function resolverSessaoConectada(nomeInstancia: string): Promise<SessaoWhatsappWebAtiva | null> {
    const ativa = sessoes.get(nomeInstancia);
    if (ativa && !ativa.page.isClosed()) {
      if (ativa.conectado && await estaLogadoWhatsappWeb(ativa.page)) return ativa;
      await garantirPaginaWhatsappWeb(ativa.page).catch(() => undefined);
      if (await estaLogadoWhatsappWeb(ativa.page)) {
        ativa.conectado = true;
        return ativa;
      }
      return null;
    }

    const lista = await listarInstanciasWwebConectadas(deps.pool);
    const encontrada = lista.find(i => i.nomeInstancia === nomeInstancia);
    if (!encontrada) return null;

    try {
      const restaurada = await abrirOuReusarSessao(encontrada);
      await garantirPaginaWhatsappWeb(restaurada.page);
      if (await estaLogadoWhatsappWeb(restaurada.page)) {
        restaurada.conectado = true;
        return restaurada;
      }
      return null;
    } catch (erro) {
      console.warn(`[WhatsApp Web] Não foi possível abrir sessão ${nomeInstancia}:`, erro instanceof Error ? erro.message : String(erro));
      return null;
    }
  }

  async function iniciarPareamento(entrada: {
    medicoId: string;
    modoConexao?: 'codigo' | 'qrcode';
    telefoneConsultorio?: string;
  }): Promise<ResultadoPareamentoWweb> {
    const dados = await buscarDadosMedicoWweb(deps.pool, entrada.medicoId);
    if (!dados) {
      return { ok: false, nomeInstancia: nomeInstanciaWhatsappWeb(entrada.medicoId), status: 'erro', detalhe: 'Médico não encontrado.' };
    }
    const tel = entrada.telefoneConsultorio?.trim() || dados.telefone;
    const nomeInstancia = await garantirInstanciaWwebPendente(deps.pool, {
      contaId: dados.contaId, medicoId: entrada.medicoId, telefone: tel
    });
    const sessao = await abrirOuReusarSessao({ medicoId: entrada.medicoId, contaId: dados.contaId, nomeInstancia });

    return enfileirar(sessao, async () => {
      await garantirPaginaWhatsappWeb(sessao.page);
      if (await estaLogadoWhatsappWeb(sessao.page)) {
        await marcarConectada(sessao);
        return { ok: true, nomeInstancia, status: 'open', conectado: true };
      }
      if (entrada.modoConexao === 'qrcode') {
        const qr = await capturarQrBase64Wweb(sessao.page);
        sessao.ultimoQrBase64 = qr ?? undefined;
        return {
          ok: Boolean(qr), nomeInstancia, status: qr ? 'connecting' : 'erro',
          qrcodeBase64: qr, ...(qr ? {} : { detalhe: 'QR Code ainda carregando no WhatsApp Web. Tente novamente.' })
        };
      }
      const { codigo, qrFallback } = await gerarCodigoPareamentoWweb(sessao.page, tel);
      sessao.ultimoCodigo = codigo ?? undefined;
      sessao.ultimoQrBase64 = qrFallback ?? undefined;
      sessao.ultimaAtualizacaoCodigoMs = Date.now();
      return {
        ok: Boolean(codigo || qrFallback),
        nomeInstancia,
        status: codigo || qrFallback ? 'connecting' : 'erro',
        pairingCode: codigo,
        qrcodeBase64: qrFallback,
        ...(codigo || qrFallback ? {} : { detalhe: 'Não foi possível gerar o código no WhatsApp Web. Tente por QR Code.' })
      };
    });
  }

  async function consultarStatus(entrada: { medicoId: string; consultarCodigo?: boolean }): Promise<ResultadoStatusWhatsapp> {
    const nomeInstancia = nomeInstanciaWhatsappWeb(entrada.medicoId);
    let sessao = sessoes.get(nomeInstancia);
    if (!sessao) {
      const lista = await listarInstanciasWwebConectadas(deps.pool);
      const existente = lista.find(i => i.medicoId === entrada.medicoId);
      if (!existente) {
        return { ok: true, conectado: false, status: 'pendente', state: 'close' };
      }
      sessao = await abrirOuReusarSessao(existente);
    }

    return enfileirar(sessao, async () => {
      if (await estaLogadoWhatsappWeb(sessao!.page)) {
        await marcarConectada(sessao!);
        return { ok: true, conectado: true, status: 'conectado', state: 'open' };
      }
      return {
        ok: true,
        conectado: false,
        status: 'pendente',
        state: 'connecting',
        ...(entrada.consultarCodigo && sessao!.ultimoCodigo ? { pairingCode: sessao!.ultimoCodigo } : {})
      };
    });
  }

  async function varrerMidiasOuDocs(
    instancia: string,
    opcoes?: { limite?: number; pagina?: number; apenasDocs?: boolean }
  ): Promise<{ midias: MensagemMidiaWhatsapp[]; docs: MensagemDocumentoEvolution[] }> {
    const sessao = await resolverSessaoConectada(instancia);
    if (!sessao) return { midias: [], docs: [] };

    return enfileirar(sessao, async () => {
      await garantirPaginaWhatsappWeb(sessao.page);
      const chats = await extrairChatsVisiveisDom(sessao.page, MAX_CONVERSAS_VARREDURA_WWEB);
      const contatos = converterChatsDomParaContatos(sessao, chats);
      const maxConversas = Math.min(contatos.length, Math.max(4, Math.min(12, Math.round((opcoes?.limite ?? 40) / 5))));
      const midias: MensagemMidiaWhatsapp[] = [];
      const docs: MensagemDocumentoEvolution[] = [];

      for (const contato of contatos.slice(0, maxConversas)) {
        const abriu = await abrirConversaPorTituloOuTelefone(sessao.page, sessao, contato.remoteJid);
        if (!abriu) continue;
        const col = await rolarEColetarConversaWweb(sessao.page, sessao, { jidConversa: contato.remoteJid, maxScrolls: 5 });
        midias.push(...col.midias);
        docs.push(...col.documentosPdf, ...col.documentosXml);
      }
      return { midias, docs };
    });
  }

  function iniciarMonitoramento(): void {
    if (timerMonitor) return;
    timerMonitor = setInterval(() => {
      if (encerrando) return;
      void (async () => {
        for (const sessao of sessoes.values()) {
          if (encerrando || ocupadas.has(sessao.nomeInstancia) || sessao.page.isClosed()) continue;
          const ultimoAgente = ultimaOperacaoAgenteMs.get(sessao.nomeInstancia) ?? 0;
          if (Date.now() - ultimoAgente < 30_000) continue;
          await enfileirar(sessao, async () => {
            if (!sessao.conectado) {
              if (await estaLogadoWhatsappWeb(sessao.page)) await marcarConectada(sessao);
              return;
            }
            await verificarNovasMensagensSessaoWweb(sessao, deps.aoReceberMensagemPaciente);
          }).catch(() => undefined);
        }
      })();
    }, INTERVALO_MONITOR_MENSAGENS_WWEB_MS);
    timerMonitor.unref();
  }

  return {
    iniciarPareamento,
    consultarStatus,
    iniciarMonitoramento,
    async restaurarSessoesConectadas() {
      const lista = await listarInstanciasWwebConectadas(deps.pool);
      for (const item of lista) {
        if (encerrando) break;
        try {
          const s = await abrirOuReusarSessao(item);
          await garantirPaginaWhatsappWeb(s.page);
          if (await estaLogadoWhatsappWeb(s.page)) s.conectado = true;
        } catch (erro) {
          console.warn(`[WhatsApp Web] Falha ao restaurar sessão ${item.nomeInstancia} no boot:`, erro instanceof Error ? erro.message : String(erro));
        }
      }
      return lista.length;
    },
    async encerrarTodas() {
      encerrando = true;
      if (timerMonitor) { clearInterval(timerMonitor); timerMonitor = null; }
      await Promise.allSettled([...sessoes.values()].map(s => s.context.close()));
      sessoes.clear();
    },
    async listarContatosChats(instancia) {
      const sessao = await resolverSessaoConectada(instancia);
      if (!sessao) return [];
      return enfileirar(sessao, async () => {
        const chats = await extrairChatsVisiveisDom(sessao.page, 30);
        return converterChatsDomParaContatos(sessao, chats);
      });
    },
    listarMensagensMidia: async (inst, opts) => (await varrerMidiasOuDocs(inst, opts)).midias,
    listarMensagensDocumentos: async (inst, opts) => (await varrerMidiasOuDocs(inst, { ...opts, apenasDocs: true })).docs,
    async listarMensagensTextoConversa(inst, remoteJid, limite = 30) {
      const res = await this.listarHistoricoCompletoConversa(inst, remoteJid, { maxPaginas: Math.max(2, Math.ceil(limite / 15)) });
      return res.mensagensTexto.slice(-limite);
    },
    async listarHistoricoCompletoConversa(inst, remoteJid, opcoes) {
      const sessao = await resolverSessaoConectada(inst);
      if (!sessao) return { mensagensTexto: [], documentosPdf: [], documentosXml: [] };
      return enfileirar(sessao, async () => {
        const abriu = await abrirConversaPorTituloOuTelefone(sessao.page, sessao, remoteJid);
        if (!abriu) return { mensagensTexto: [], documentosPdf: [], documentosXml: [] };
        const maxScrolls = Math.min(28, Math.max(6, (opcoes?.maxPaginas ?? 4) * 5));
        const col = await rolarEColetarConversaWweb(sessao.page, sessao, { jidConversa: remoteJid, maxScrolls });
        return {
          mensagensTexto: col.mensagensTexto,
          documentosPdf: col.documentosPdf,
          documentosXml: col.documentosXml
        };
      });
    },
    async obterBase64MensagemMidia(inst, mensagemId) {
      const sessao = await resolverSessaoConectada(inst);
      if (!sessao) return null;
      const cache = sessao.cacheMidia.get(mensagemId);
      if (cache?.base64) return { base64: cache.base64, mimetype: cache.mimetype };
      if (!cache) return null;
      return enfileirar(sessao, async () => {
        await abrirConversaPorTituloOuTelefone(sessao.page, sessao, cache.jidConversa);
        const baixada = await baixarMidiaOuDocPorDataIdWweb(sessao.page, cache.dataId, cache.ehDocumento);
        return baixada ?? null;
      });
    },
    async enviarTexto(params) {
      const sessao = await resolverSessaoConectada(params.instanciaNome);
      if (!sessao) return { sucesso: false, erro: 'SESSAO_WWEB_DESCONECTADA' };
      return enfileirar(sessao, () => enviarTextoWhatsappWeb(sessao.page, sessao, {
        contatoTelefone: extrairTelefoneDeTituloOuJid(params.contatoTelefone) ?? params.contatoTelefone,
        texto: params.texto
      }));
    },
    async enviarPdf(params) {
      const sessao = await resolverSessaoConectada(params.instanciaNome);
      if (!sessao) return { sucesso: false, erro: 'SESSAO_WWEB_DESCONECTADA' };
      return enfileirar(sessao, () => enviarPdfWhatsappWeb(sessao.page, sessao, {
        contatoTelefone: extrairTelefoneDeTituloOuJid(params.contatoTelefone) ?? params.contatoTelefone,
        pdfPathOuUrl: params.pdfPathOuUrl,
        nomeArquivo: params.nomeArquivo,
        legenda: params.legenda
      }));
    },
    criarPortaAgente(instancia, extras) {
      return criarAdaptadorNavegadorAgenteWweb({
        instancia,
        resolverSessao: resolverSessaoConectada,
        enfileirar: (sessao, fn) => {
          ultimaOperacaoAgenteMs.set(sessao.nomeInstancia, Date.now());
          return enfileirar(sessao, async () => {
            try {
              return await fn();
            } finally {
              ultimaOperacaoAgenteMs.set(sessao.nomeInstancia, Date.now());
            }
          });
        },
        lerComprovante: extras.lerComprovante,
        extrairTextoPdf: extras.extrairTextoPdf
      });
    }
  };
}
