/**
 * Regras puras para o modo de auditoria/teste com data de corte (`ateDataCorteIso`):
 * oculta deterministicamente mensagens, anexos e notas fiscais emitidas após a
 * data limite escolhida pelo contratante, permitindo validar se o Noto encontra
 * sozinho comprovantes + consultas em conversas históricas já faturadas depois.
 */

import type { MensagemLidaWweb } from '../../whatsapp-web/porta-agente-navegador-wweb.js';

const REGEX_DATA_ISO = /\b(\d{4}-\d{2}-\d{2})\b/;
const REGEX_DATA_BR = /\b(\d{2})\/(\d{2})\/(\d{4})\b/;

export function extrairDataIsoComparavel(valor: string | null | undefined): string | null {
  if (!valor) return null;
  const matchIso = REGEX_DATA_ISO.exec(valor);
  if (matchIso?.[1]) return matchIso[1];

  const matchBr = REGEX_DATA_BR.exec(valor);
  if (!matchBr?.[1] || !matchBr[2] || !matchBr[3]) return null;
  return `${matchBr[3]}-${matchBr[2]}-${matchBr[1]}`;
}

export function dataPermitidaAteCorte(
  valorData: string | null | undefined,
  ateDataCorteIso?: string | null
): boolean {
  if (!ateDataCorteIso) return true;
  const corte = extrairDataIsoComparavel(ateDataCorteIso);
  if (!corte) return true;
  const iso = extrairDataIsoComparavel(valorData);
  if (!iso) return true;
  return iso <= corte;
}

export function filtrarMensagensWwebAteCorte(
  mensagens: readonly MensagemLidaWweb[],
  ateDataCorteIso?: string | null
): {
  visiveis: MensagemLidaWweb[];
  idsOcultadosPosCorte: string[];
} {
  if (!ateDataCorteIso) {
    return { visiveis: [...mensagens], idsOcultadosPosCorte: [] };
  }
  const visiveis: MensagemLidaWweb[] = [];
  const idsOcultadosPosCorte: string[] = [];

  for (const msg of mensagens) {
    const refData = msg.dataIso || msg.horarioBr;
    if (dataPermitidaAteCorte(refData, ateDataCorteIso)) {
      visiveis.push(msg);
    } else {
      idsOcultadosPosCorte.push(msg.mensagemId);
    }
  }

  return { visiveis, idsOcultadosPosCorte };
}
