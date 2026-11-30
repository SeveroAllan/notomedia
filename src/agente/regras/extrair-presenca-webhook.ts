/**
 * Parser puro do evento `presence.update` da Evolution API (WhatsApp Baileys).
 * Extrai instância, identificador do remetente (`remoteJid` ou `@lid`) e se o
 * usuário está digitando/gravando áudio no momento, sem depender de Express ou DB.
 */

import { instrumentar } from '../harness-eventos.js';

export interface PresencaWebhookExtraida {
  readonly instancia: string;
  readonly jidBruto: string;
  readonly telefoneDireto: string | null;
  readonly digitando: boolean;
  readonly statusBruto: string;
}

const PRESENCAS_DIGITANDO = new Set(['composing', 'recording']);
// Apenas `paused` indica fim de digitação; `available`/`unavailable` ocorrem entre balões sem significar fim de turno.
const PRESENCAS_PARADAS = new Set(['paused']);

function extrairTelefoneDeJid(jid: string): string | null {
  const m = /^(\d{10,13})(?::\d+)?@s\.whatsapp\.net$/.exec(jid.trim());
  return m?.[1] ?? null;
}

export function normalizarJidBase(jid: string): string {
  return jid.trim().replace(/^([^:@]+):\d+(@.+)$/, '$1$2');
}

export function ehEventoPresencaWebhook(body: unknown): boolean {
  if (!body || typeof body !== 'object') return false;
  const evento = (body as Record<string, unknown>)['event'];
  return typeof evento === 'string' && evento.toLowerCase().replace(/_/g, '.') === 'presence.update';
}

const extrairPresencaWebhookImpl = instrumentar('presenca-typing', function extrairPresencaBase(body: unknown): PresencaWebhookExtraida | null {
  if (!ehEventoPresencaWebhook(body)) return null;

  const instancia = (body as Record<string, unknown>)['instance'];
  const data = (body as Record<string, unknown>)['data'];
  if (typeof instancia !== 'string' || !data || typeof data !== 'object') return null;

  const dataObj = data as Record<string, unknown>;
  const jidBruto = String(dataObj['id'] || dataObj['remoteJid'] || '').trim();
  if (!jidBruto || jidBruto.includes('@g.us') || jidBruto.includes('@broadcast')) return null;

  const presences = dataObj['presences'];
  let statusBruto = typeof dataObj['lastKnownPresence'] === 'string'
    ? dataObj['lastKnownPresence']
    : '';
  if (!statusBruto && presences && typeof presences === 'object') {
    for (const item of Object.values(presences as Record<string, unknown>)) {
      if (item && typeof item === 'object') {
        const valor = (item as Record<string, unknown>)['lastKnownPresence'];
        if (typeof valor === 'string' && valor.trim()) {
          statusBruto = valor.trim();
          break;
        }
      }
    }
  }

  const normalizado = statusBruto.toLowerCase().trim();
  if (!PRESENCAS_DIGITANDO.has(normalizado) && !PRESENCAS_PARADAS.has(normalizado)) {
    return null;
  }

  const jidAlt = String(dataObj['remoteJidAlt'] || dataObj['senderPn'] || '').trim();
  let telefoneDireto = extrairTelefoneDeJid(jidBruto) ?? extrairTelefoneDeJid(jidAlt);
  if (!telefoneDireto && presences && typeof presences === 'object') {
    for (const chavePres of Object.keys(presences as Record<string, unknown>)) {
      telefoneDireto = extrairTelefoneDeJid(chavePres);
      if (telefoneDireto) break;
    }
  }

  return {
    instancia,
    jidBruto: normalizarJidBase(jidBruto),
    telefoneDireto,
    digitando: PRESENCAS_DIGITANDO.has(normalizado),
    statusBruto: normalizado
  };
});

export function extrairPresencaWebhook(body: unknown): PresencaWebhookExtraida | null {
  return extrairPresencaWebhookImpl(body);
}
