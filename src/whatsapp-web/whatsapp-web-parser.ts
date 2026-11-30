/**
 * Regras puras para interpretar `data-id`, `[data-pre-plain-text]`, JIDs,
 * nomes de arquivos e timestamps extraídos do DOM do WhatsApp Web.
 * Sem Playwright nem I/O para permitir testes diretos de unidade.
 */

import { createHash } from 'node:crypto';
import type { ItemMensagemDomBruto } from './whatsapp-web-tipos.js';

export interface DataIdParsedWweb {
  readonly fromMe: boolean;
  readonly remoteJid: string;
  readonly mensagemId: string;
}

export function nomeInstanciaWhatsappWeb(medicoId: string): string {
  return `wweb_${medicoId.replace(/-/g, '').slice(0, 12)}`;
}

export function ehInstanciaWhatsappWeb(nomeInstancia: string): boolean {
  return nomeInstancia.trim().toLowerCase().startsWith('wweb_');
}

export function normalizarJidWweb(jidBruto: string): string {
  const limpo = jidBruto.trim();
  if (limpo.endsWith('@c.us')) return `${limpo.slice(0, -5)}@s.whatsapp.net`;
  return limpo;
}

export function extrairTelefoneDeTituloOuJid(valor: string): string | null {
  const apenas = valor.replace(/\D/g, '');
  if (/^\d{10,13}$/.test(apenas)) {
    return (apenas.length === 10 || apenas.length === 11) ? `55${apenas}` : apenas;
  }
  return null;
}

export function gerarJidSinteticoContato(titulo: string): string {
  const tel = extrairTelefoneDeTituloOuJid(titulo);
  if (tel) return `${tel}@s.whatsapp.net`;
  const hash = createHash('sha1').update(titulo.trim().toLowerCase()).digest('hex').slice(0, 14);
  return `${hash}@lid`;
}

export function extrairAutorPrePlainText(prePlainText: string): string | null {
  const m = /\[\d{1,2}:\d{2},\s*\d{1,2}\/\d{1,2}\/\d{2,4}\]\s*(.+?):\s*$/.exec(prePlainText.trim());
  return m?.[1]?.trim() || null;
}

export function parseDataIdWhatsappWeb(
  dataId: string,
  opcoes?: { readonly fallbackJid?: string; readonly ehClinica?: boolean }
): DataIdParsedWweb | null {
  const limpo = dataId.trim();
  if (!limpo) return null;
  const m = /^(true|false)_([^_]+@(?:c\.us|s\.whatsapp\.net|lid|g\.us))_(.+)$/.exec(limpo);
  if (m) {
    return {
      fromMe: m[1] === 'true',
      remoteJid: normalizarJidWweb(m[2]!),
      mensagemId: m[3]!
    };
  }
  if (opcoes?.fallbackJid !== undefined || opcoes?.ehClinica !== undefined) {
    return {
      fromMe: Boolean(opcoes.ehClinica),
      remoteJid: normalizarJidWweb(opcoes.fallbackJid || 'desconhecido@lid'),
      mensagemId: limpo
    };
  }
  return null;
}

export function parseTimestampOpcionalPrePlainText(prePlainText: string): number | null {
  const m = /\[(\d{1,2}):(\d{2}),\s*(\d{1,2})\/(\d{1,2})\/(\d{2,4})\]/.exec(prePlainText);
  if (!m) return null;
  const hora = Number(m[1]);
  const minuto = Number(m[2]);
  const dia = Number(m[3]);
  const mes = Number(m[4]);
  const anoBruto = Number(m[5]);
  const ano = anoBruto < 100 ? 2000 + anoBruto : anoBruto;
  const dt = new Date(ano, mes - 1, dia, hora, minuto, 0);
  const seg = Math.floor(dt.getTime() / 1000);
  return Number.isFinite(seg) && seg > 0 ? seg : null;
}

export function parseTimestampPrePlainText(prePlainText: string, agoraSec = Math.floor(Date.now() / 1000)): number {
  return parseTimestampOpcionalPrePlainText(prePlainText) ?? agoraSec;
}

const MESES_PT: Record<string, number> = {
  janeiro: 1, fevereiro: 2, marco: 3, abril: 4, maio: 5, junho: 6,
  julho: 7, agosto: 8, setembro: 9, outubro: 10, novembro: 11, dezembro: 12
};

const DIAS_SEMANA_PT: Record<string, number> = {
  domingo: 0, segunda: 1, terca: 2, quarta: 3, quinta: 4, sexta: 5, sabado: 6
};

/**
 * Converte divisores de data do WhatsApp Web ("15/10/2026", "HOJE", "ONTEM",
 * "15 de outubro de 2026", "terça-feira") em timestamp UNIX (segundos) no fuso
 * local para evitar que mídias sem `data-pre-plain-text` herdem datas erradas.
 */
export function parseDataDivisorWhatsappWeb(
  divisorTexto: string | null | undefined,
  horaCabecalho?: string | null,
  agoraMs = Date.now()
): number | null {
  if (!divisorTexto) return null;
  const norm = divisorTexto
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toLowerCase();
  if (!norm) return null;

  let hora = 12;
  let minuto = 0;
  const mHora = /^(\d{1,2}):(\d{2})$/.exec((horaCabecalho ?? '').trim());
  if (mHora) {
    hora = Number(mHora[1]);
    minuto = Number(mHora[2]);
  }

  const mBarra = /^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/.exec(norm);
  if (mBarra) {
    const anoBruto = Number(mBarra[3]);
    const ano = anoBruto < 100 ? 2000 + anoBruto : anoBruto;
    const dt = new Date(ano, Number(mBarra[2]) - 1, Number(mBarra[1]), hora, minuto, 0);
    const seg = Math.floor(dt.getTime() / 1000);
    return Number.isFinite(seg) && seg > 0 ? seg : null;
  }

  const mExtenso = /^(\d{1,2})\s+de\s+([a-z]+)\s+de\s+(\d{4})$/.exec(norm);
  if (mExtenso && MESES_PT[mExtenso[2]!]) {
    const dt = new Date(Number(mExtenso[3]), MESES_PT[mExtenso[2]!]! - 1, Number(mExtenso[1]), hora, minuto, 0);
    const seg = Math.floor(dt.getTime() / 1000);
    return Number.isFinite(seg) && seg > 0 ? seg : null;
  }

  const ref = new Date(agoraMs);
  if (norm === 'hoje' || norm === 'today') {
    return Math.floor(new Date(ref.getFullYear(), ref.getMonth(), ref.getDate(), hora, minuto, 0).getTime() / 1000);
  }
  if (norm === 'ontem' || norm === 'yesterday') {
    const dt = new Date(ref.getFullYear(), ref.getMonth(), ref.getDate() - 1, hora, minuto, 0);
    return Math.floor(dt.getTime() / 1000);
  }

  const diaKey = norm.replace(/-feira$/, '');
  const alvoDia = DIAS_SEMANA_PT[diaKey];
  if (alvoDia !== undefined) {
    const diff = (ref.getDay() - alvoDia + 7) % 7 || 7;
    const dt = new Date(ref.getFullYear(), ref.getMonth(), ref.getDate() - diff, hora, minuto, 0);
    return Math.floor(dt.getTime() / 1000);
  }
  return null;
}

export function resolverTimestampsOrdenadosWweb(
  itens: readonly Pick<ItemMensagemDomBruto, 'prePlainText' | 'dataDivisorTexto' | 'dataHoraCabecalho'>[],
  agoraSec = Math.floor(Date.now() / 1000)
): number[] {
  const explicitos = itens.map(item =>
    parseTimestampOpcionalPrePlainText(item.prePlainText) ??
    parseDataDivisorWhatsappWeb(item.dataDivisorTexto, item.dataHoraCabecalho, agoraSec * 1000)
  );
  const resultado = [...explicitos];

  let ultimo: number | null = null;
  for (let i = 0; i < resultado.length; i++) {
    if (resultado[i] !== null) ultimo = resultado[i];
    else if (ultimo !== null) resultado[i] = ultimo;
  }

  let proximo: number | null = null;
  for (let i = resultado.length - 1; i >= 0; i--) {
    if (resultado[i] !== null) proximo = resultado[i];
    else if (proximo !== null) resultado[i] = proximo;
  }

  return resultado.map(ts => ts ?? agoraSec);
}

export function classificarAnexoDomWweb(item: ItemMensagemDomBruto): {
  tipoMidia: 'imagem' | 'documento' | null;
  ehPdf: boolean;
  ehXml: boolean;
  mimetype?: string;
} {
  if (item.ehImagem) {
    return { tipoMidia: 'imagem', ehPdf: false, ehXml: false, mimetype: item.mimeSugerido || 'image/jpeg' };
  }
  if (!item.ehDocumento) return { tipoMidia: null, ehPdf: false, ehXml: false };

  const nome = (item.nomeArquivo || '').toLowerCase();
  const texto = item.texto.toLowerCase();
  const ehPdf = nome.endsWith('.pdf') || /\bpdf\b/.test(texto);
  const ehXml = nome.endsWith('.xml') || /\bxml\b/.test(texto);
  const mimetype = ehPdf
    ? 'application/pdf'
    : ehXml
      ? 'application/xml'
      : item.mimeSugerido || 'application/octet-stream';
  return { tipoMidia: 'documento', ehPdf, ehXml, mimetype };
}

export function mesclarLotesCronologicosWweb(
  lotesScrollCima: readonly (readonly ItemMensagemDomBruto[])[]
): ItemMensagemDomBruto[] {
  if (lotesScrollCima.length === 0) return [];
  const resultado: ItemMensagemDomBruto[] = [];
  const vistos = new Map<string, number>();

  // O último lote lido fica no topo mais antigo; percorrer do mais antigo ao mais novo preserva a cronologia real.
  for (let l = lotesScrollCima.length - 1; l >= 0; l--) {
    for (const item of lotesScrollCima[l]!) {
      const idxExistente = vistos.get(item.dataId);
      if (idxExistente !== undefined) {
        const anterior = resultado[idxExistente]!;
        if (!anterior.blobUrl && item.blobUrl) {
          resultado[idxExistente] = { ...anterior, blobUrl: item.blobUrl };
        }
        continue;
      }
      vistos.set(item.dataId, resultado.length);
      resultado.push(item);
    }
  }
  return resultado;
}

export function ehHorarioMaisAntigoQueDias(
  horario: string,
  dias: number,
  agoraMs = Date.now()
): boolean {
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/.exec(horario.trim());
  if (!m) return false;
  const dia = Number(m[1]);
  const mes = Number(m[2]);
  const anoBruto = Number(m[3]);
  const ano = anoBruto < 100 ? 2000 + anoBruto : anoBruto;
  const dt = new Date(ano, mes - 1, dia, 23, 59, 59);
  const diffDias = (agoraMs - dt.getTime()) / 86_400_000;
  return Number.isFinite(diffDias) && diffDias > dias;
}

export function formatarCodigo8Digitos(bruto: string): string | null {
  const limpo = bruto.replace(/[^A-Z0-9]/gi, '').toUpperCase();
  if (limpo.length !== 8) return null;
  return `${limpo.slice(0, 4)}-${limpo.slice(4)}`;
}
