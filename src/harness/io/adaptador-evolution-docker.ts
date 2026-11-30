/**
 * Porta e adaptador HTTP para a Evolution API rodando no Docker local.
 * Trata eventos `messages.upsert`, resolve JIDs `@lid` via `remoteJidAlt`,
 * permite consultar/apontar webhook da instância e aplica idempotência no envio.
 */

import {
  CHAVE_DOCKER_EVOLUTION_PADRAO,
  INSTANCIA_DOCKER_EVOLUTION_PADRAO,
  URL_DOCKER_EVOLUTION_PADRAO
} from '../regras/harness-config.js';
import type { BalaoRecebido } from './buffer-baloes-whatsapp.js';

export interface InstanciaAbertaEvolution {
  readonly name: string;
  readonly connectionStatus: string;
  readonly number: string | null;
  readonly profileName: string | null;
}

/** Mensagem recebida do contratante; `remoteJid` real do webhook (pode ser @lid), com o telefone como alternativa. */
export interface MensagemRecebidaRef {
  readonly id: string;
  readonly remoteJid?: string;
}

export interface PortaCanalEvolution {
  /** "Digitando" por `duracaoMs`. Melhor esforço. */
  sinalizarDigitando?(params: { telefone: string; duracaoMs: number }): Promise<void>;
  /** Reage à mensagem recebida do contratante. Melhor esforço. */
  reagir?(params: { telefone: string; mensagem: MensagemRecebidaRef; emoji: string }): Promise<void>;
  /** Marca como lido as mensagens recebidas do contratante. Melhor esforço. */
  marcarComoLido?(params: { telefone: string; mensagens: MensagemRecebidaRef[] }): Promise<void>;
  enviarTexto(params: {
    telefone: string;
    texto: string;
    idempotencyKey: string;
  }): Promise<{ ok: boolean; duplicado?: boolean; messageId?: string; erro?: string }>;
  enviarMidiaBase64(params: {
    telefone: string;
    base64: string;
    legenda: string;
    idempotencyKey: string;
  }): Promise<{ ok: boolean; erro?: string }>;
}

export interface ConfigEvolutionDocker {
  readonly urlBase?: string;
  readonly apiKey?: string;
  readonly instancia?: string;
}

function extrairTelefoneDeKey(key: Record<string, unknown>): string {
  const jidPrincipal = String(key['remoteJid'] || '').trim();
  const jidAlt = String(key['remoteJidAlt'] || key['participantAlt'] || key['senderPn'] || '').trim();
  if (!jidPrincipal || jidPrincipal.includes('@g.us') || jidPrincipal.includes('@broadcast')) return '';
  if (jidAlt.includes('@s.whatsapp.net')) return jidAlt.replace(/@.*/, '').replace(/\D/g, '');
  if (jidPrincipal.includes('@s.whatsapp.net') || jidPrincipal.includes('@c.us')) {
    return jidPrincipal.replace(/@.*/, '').replace(/\D/g, '');
  }
  return (jidAlt || jidPrincipal).replace(/@.*/, '').replace(/\D/g, '');
}

export function extrairBalaoWebhookEvolution(body: unknown, tenantIdPadrao = 'local'): BalaoRecebido | null {
  if (!body || typeof body !== 'object') return null;
  const obj = body as Record<string, unknown>;
  const evento = String(obj['event'] || '').toLowerCase();
  if (evento && evento !== 'messages.upsert' && evento !== 'messages_upsert') return null;

  const data = (obj['data'] && typeof obj['data'] === 'object' ? obj['data'] : obj) as Record<string, unknown>;
  const key = (data['key'] && typeof data['key'] === 'object' ? data['key'] : {}) as Record<string, unknown>;
  if (key['fromMe'] === true) return null;

  const telefone = extrairTelefoneDeKey(key);
  const messageId = String(key['id'] || '').trim();
  if (!telefone || !messageId) return null;

  const msg = (data['message'] && typeof data['message'] === 'object' ? data['message'] : {}) as Record<string, unknown>;
  const ext = (msg['extendedTextMessage'] && typeof msg['extendedTextMessage'] === 'object'
    ? msg['extendedTextMessage']
    : {}) as Record<string, unknown>;
  const texto = String(msg['conversation'] || ext['text'] || '').trim();
  if (!texto) return null;

  const tsSec = Number(data['messageTimestamp'] || 0);
  const timestamp = tsSec > 0 ? new Date(tsSec * 1000).toISOString() : new Date().toISOString();
  return { tenantId: tenantIdPadrao, remetenteWhatsapp: telefone, messageId, remoteJid: String(key['remoteJid'] || '') || undefined, timestamp, texto, tipo: 'texto' };
}

export function extrairPresencaWebhookEvolution(
  body: unknown,
  tenantIdPadrao = 'local'
): { tenantId: string; remetenteWhatsapp: string; digitando: boolean } | null {
  if (!body || typeof body !== 'object') return null;
  const obj = body as Record<string, unknown>;
  const evento = String(obj['event'] || '').toLowerCase();
  if (evento !== 'presence.update' && evento !== 'presence_update') return null;

  const data = (obj['data'] && typeof obj['data'] === 'object' ? obj['data'] : {}) as Record<string, unknown>;
  const jid = String(data['id'] || data['remoteJid'] || '').trim();
  if (!jid || jid.includes('@g.us') || jid.includes('@broadcast')) return null;

  const telefone = extrairTelefoneDeKey({
    remoteJid: jid,
    remoteJidAlt: data['remoteJidAlt'],
    senderPn: data['senderPn']
  });
  if (!telefone) return null;

  let status = String(data['lastKnownPresence'] || '').toLowerCase();
  if (!status && data['presences'] && typeof data['presences'] === 'object') {
    for (const item of Object.values(data['presences'] as Record<string, unknown>)) {
      if (item && typeof item === 'object') {
        const val = String((item as Record<string, unknown>)['lastKnownPresence'] || '').toLowerCase();
        if (val) {
          status = val;
          break;
        }
      }
    }
  }

  if (!status) return null;
  const digitando = status === 'composing' || status === 'recording';
  const parou = status === 'paused' || status === 'available' || status === 'unavailable';
  if (!digitando && !parou) return null;

  return { tenantId: tenantIdPadrao, remetenteWhatsapp: telefone, digitando };
}

export async function listarInstanciasEvolutionDocker(cfg: ConfigEvolutionDocker = {}): Promise<InstanciaAbertaEvolution[]> {
  const urlBase = (cfg.urlBase || URL_DOCKER_EVOLUTION_PADRAO).replace(/\/+$/, '');
  const apiKey = (cfg.apiKey || CHAVE_DOCKER_EVOLUTION_PADRAO).trim();
  try {
    const resp = await fetch(`${urlBase}/instance/fetchInstances`, {
      headers: { apikey: apiKey },
      signal: AbortSignal.timeout(4000)
    });
    if (!resp.ok) return [];
    const lista = (await resp.json()) as Array<Record<string, unknown>>;
    return lista.map(i => ({
      name: String(i['name'] || ''),
      connectionStatus: String(i['connectionStatus'] || 'close'),
      number: i['number'] ? String(i['number']) : String(i['ownerJid'] || '').replace(/@.*/, '') || null,
      profileName: i['profileName'] ? String(i['profileName']) : null
    }));
  } catch {
    return [];
  }
}

export async function configurarWebhookEvolutionDocker(params: {
  urlBase?: string;
  apiKey?: string;
  instancia: string;
  webhookUrl: string;
}): Promise<{ ok: boolean; erro?: string }> {
  const urlBase = (params.urlBase || URL_DOCKER_EVOLUTION_PADRAO).replace(/\/+$/, '');
  const apiKey = (params.apiKey || CHAVE_DOCKER_EVOLUTION_PADRAO).trim();
  try {
    const resp = await fetch(`${urlBase}/webhook/set/${encodeURIComponent(params.instancia)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', apikey: apiKey },
      body: JSON.stringify({
        webhook: {
          enabled: true,
          url: params.webhookUrl,
          webhookByEvents: false,
          webhookBase64: false,
          events: ['MESSAGES_UPSERT', 'PRESENCE_UPDATE']
        }
      }),
      signal: AbortSignal.timeout(5000)
    });
    if (!resp.ok) {
      const txt = await resp.text().catch(() => '');
      return { ok: false, erro: `HTTP ${resp.status}: ${txt.slice(0, 120)}` };
    }
    return { ok: true };
  } catch (erro) {
    return { ok: false, erro: erro instanceof Error ? erro.message : 'Falha ao configurar webhook' };
  }
}

export function criarAdaptadorEvolutionDocker(cfg: ConfigEvolutionDocker = {}): PortaCanalEvolution {
  const urlBase = (cfg.urlBase || URL_DOCKER_EVOLUTION_PADRAO).replace(/\/+$/, '');
  const apiKey = (cfg.apiKey || CHAVE_DOCKER_EVOLUTION_PADRAO).trim();
  const instancia = (cfg.instancia || INSTANCIA_DOCKER_EVOLUTION_PADRAO).trim();
  const chavesEnviadas = new Set<string>();
  const postarEvolution = async (caminho: string, corpo: unknown): Promise<void> => {
    await fetch(`${urlBase}${caminho}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', apikey: apiKey },
      body: JSON.stringify(corpo),
      signal: AbortSignal.timeout(4_000)
    }).catch(() => undefined);
  };

  return {
    async sinalizarDigitando({ telefone, duracaoMs }) {
      await postarEvolution(`/chat/sendPresence/${encodeURIComponent(instancia)}`, { number: telefone, presence: 'composing', delay: duracaoMs });
    },

    async reagir({ telefone, mensagem, emoji }) {
      await postarEvolution(`/message/sendReaction/${encodeURIComponent(instancia)}`, {
        key: { remoteJid: mensagem.remoteJid || `${telefone}@s.whatsapp.net`, fromMe: false, id: mensagem.id },
        reaction: emoji
      });
    },

    async marcarComoLido({ telefone, mensagens }) {
      if (mensagens.length === 0) return;
      await postarEvolution(`/chat/markMessageAsRead/${encodeURIComponent(instancia)}`, {
        readMessages: mensagens.map(m => ({ remoteJid: m.remoteJid || `${telefone}@s.whatsapp.net`, fromMe: false, id: m.id }))
      });
    },

    async enviarTexto({ telefone, texto, idempotencyKey }) {
      if (chavesEnviadas.has(idempotencyKey)) {
        return { ok: true, duplicado: true };
      }
      try {
        const resp = await fetch(`${urlBase}/message/sendText/${encodeURIComponent(instancia)}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', apikey: apiKey },
          body: JSON.stringify({ number: telefone, text: texto }),
          signal: AbortSignal.timeout(8_000)
        });
        if (!resp.ok) {
          return { ok: false, erro: `Evolution HTTP ${resp.status}` };
        }
        chavesEnviadas.add(idempotencyKey);
        const raw = (await resp.json().catch(() => ({}))) as { key?: { id?: string } };
        return { ok: true, messageId: raw.key?.id };
      } catch (erro) {
        return { ok: false, erro: erro instanceof Error ? erro.message : 'Erro de rede na Evolution' };
      }
    },

    async enviarMidiaBase64({ telefone, base64, legenda, idempotencyKey }) {
      if (chavesEnviadas.has(idempotencyKey)) return { ok: true };
      try {
        const resp = await fetch(`${urlBase}/message/sendMedia/${encodeURIComponent(instancia)}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', apikey: apiKey },
          body: JSON.stringify({ number: telefone, mediatype: 'image', media: base64, caption: legenda }),
          signal: AbortSignal.timeout(10_000)
        });
        if (!resp.ok) return { ok: false, erro: `Evolution mídia HTTP ${resp.status}` };
        chavesEnviadas.add(idempotencyKey);
        return { ok: true };
      } catch (erro) {
        return { ok: false, erro: erro instanceof Error ? erro.message : 'Erro de rede mídia Evolution' };
      }
    }
  };
}
