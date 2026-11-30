/**
 * Regra pura que filtra mensagens de documentos da Evolution API e seleciona
 * os PDFs mais recentes de cada conversa privada (excluindo grupos e status),
 * priorizando envios do próprio consultório (`fromMe: true`) e nomes/legendas
 * de nota fiscal. Sem I/O para permitir testes determinísticos em memória.
 */

import { chaveTelefoneCanonica } from '../../agente/filtro-saida-humano.js';

export interface MensagemDocumentoEvolution {
  id: string;
  remoteJid: string;
  remoteJidAlt?: string;
  fromMe: boolean;
  timestamp: number;
  mimetype?: string;
  fileName?: string;
  caption?: string;
}

export interface CandidatoPdfConversa {
  mensagemId: string;
  fileName: string | null;
  caption: string | null;
  timestamp: number;
  fromMe: boolean;
  pareceNotaFiscal: boolean;
}

export interface ConversaComPdfsCandidatos {
  telefoneCanonica: string;
  telefoneContato: string;
  remoteJid: string;
  candidatos: CandidatoPdfConversa[];
}

const REGEX_NOME_NOTA = /\b(?:nfs-?e|danfse|nota[\s_-]*fiscal|nota[\s_-]*\d+|fatura|recibo)\b/i;

function resolverTelefonePrivado(remoteJid: string, remoteJidAlt?: string): string | null {
  const bruto = String(remoteJid || '').trim();
  if (!bruto || bruto.endsWith('@g.us') || bruto === 'status@broadcast') return null;

  const direto = /^(\d{10,15})@s\.whatsapp\.net$/i.exec(bruto);
  if (direto?.[1]) return direto[1];

  if (bruto.endsWith('@lid') && remoteJidAlt) {
    const alt = /^(\d{10,15})@s\.whatsapp\.net$/i.exec(String(remoteJidAlt).trim());
    if (alt?.[1]) return alt[1];
  }
  return null;
}

function ehPdf(msg: MensagemDocumentoEvolution): boolean {
  const mime = String(msg.mimetype || '').toLowerCase();
  const nome = String(msg.fileName || '').toLowerCase();
  if (mime.includes('application/pdf')) return true;
  if (nome.endsWith('.pdf')) return true;
  return false;
}

function pareceNotaPorMetadado(fileName?: string, caption?: string): boolean {
  return REGEX_NOME_NOTA.test(`${fileName ?? ''} ${caption ?? ''}`);
}

export function selecionarUltimoPdfPorConversa(
  mensagens: readonly MensagemDocumentoEvolution[],
  opcoes?: {
    maxCandidatosPorConversa?: number;
    maxConversas?: number;
    incluirRecebidos?: boolean;
  }
): ConversaComPdfsCandidatos[] {
  const maxCandidatos = Math.max(1, opcoes?.maxCandidatosPorConversa ?? 3);
  const maxConversas = Math.max(1, opcoes?.maxConversas ?? 100);
  const incluirRecebidos = Boolean(opcoes?.incluirRecebidos);

  const grupos = new Map<string, ConversaComPdfsCandidatos>();

  for (const msg of mensagens) {
    if (!msg.id || !ehPdf(msg)) continue;
    if (!incluirRecebidos && !msg.fromMe) continue;

    const telefoneContato = resolverTelefonePrivado(msg.remoteJid, msg.remoteJidAlt);
    if (!telefoneContato) continue;

    const canonica = chaveTelefoneCanonica(telefoneContato);
    const existente = grupos.get(canonica) ?? {
      telefoneCanonica: canonica,
      telefoneContato,
      remoteJid: msg.remoteJid,
      candidatos: []
    };

    if (!existente.candidatos.some(c => c.mensagemId === msg.id)) {
      existente.candidatos.push({
        mensagemId: msg.id,
        fileName: msg.fileName?.trim() || null,
        caption: msg.caption?.trim() || null,
        timestamp: Number.isFinite(msg.timestamp) ? msg.timestamp : 0,
        fromMe: msg.fromMe,
        pareceNotaFiscal: pareceNotaPorMetadado(msg.fileName, msg.caption)
      });
    }
    grupos.set(canonica, existente);
  }

  return [...grupos.values()]
    .map(grupo => {
      grupo.candidatos.sort((a, b) => {
        if (a.fromMe !== b.fromMe) return a.fromMe ? -1 : 1;
        if (a.pareceNotaFiscal !== b.pareceNotaFiscal) return a.pareceNotaFiscal ? -1 : 1;
        return b.timestamp - a.timestamp;
      });
      return { ...grupo, candidatos: grupo.candidatos.slice(0, maxCandidatos) };
    })
    .sort((a, b) => (b.candidatos[0]?.timestamp ?? 0) - (a.candidatos[0]?.timestamp ?? 0))
    .slice(0, maxConversas);
}
