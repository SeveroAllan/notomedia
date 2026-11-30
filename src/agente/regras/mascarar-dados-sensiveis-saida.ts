/**
 * Filtro determinístico de DLP e lint estilístico para respostas finais ao
 * WhatsApp: mascara qualquer CPF válido vazado em texto livre (sem afetar
 * telefones nem números de nota) e detecta/remove vícios como "se quiser".
 */

import { validarCpf } from '../../paciente/validar-cpf.js';
import { instrumentar } from '../harness-eventos.js';

export interface DiagnosticoEstiloSaida {
  readonly ok: boolean;
  readonly motivos: readonly string[];
}

const REGEX_CPF_FORMATADO = /\b(\d{3})\.(\d{3})\.(\d{3})-(\d{2})\b/g;
const REGEX_ONZE_DIGITOS = /\b(\d{11})\b/g;
const REGEX_TERMO_SISTEMA = /\b(?:adn|dfe|sefin|webhook|payload|subagente|cofre)\b/i;

const mascararCpfsSensiveisTextoImpl = instrumentar(
  'protecao-dados-pessoais',
  function mascararCpfsBase(texto: string): string {
    if (!texto) return texto;
    const passo1 = texto.replace(REGEX_CPF_FORMATADO, (m, _a, _b, _c) =>
      validarCpf(m) ? '[CPF oculto]' : m
    );
    return passo1.replace(REGEX_ONZE_DIGITOS, (m) =>
      validarCpf(m) ? '[CPF oculto]' : m
    );
  },
  { resumirEntrada: t => ({ chars: t.length }), resumirSaida: s => ({ chars: s.length }) }
);

export function mascararCpfsSensiveisTexto(texto: string): string {
  return mascararCpfsSensiveisTextoImpl(texto);
}

export function limparMuletaSeQuiser(texto: string): string {
  return texto
    .replace(/,\s*se\s+quiser\b(?=[,.!?\s]|$)/gi, '')
    .replace(/(^|[.!?\n]\s*)se\s+quiser,?\s+([a-zà-ý])/gi, (_m, p1: string, p2: string) => `${p1}${p2.toUpperCase()}`)
    .replace(/(^|[.!?\n]\s*)se\s+quiser,?\s+/gi, '$1')
    .replace(/\bse\s+quiser\s+(?=(?:posso|eu|a\s+gente)\b)/gi, '')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
}

export function diagnosticarEstiloSaida(texto: string): DiagnosticoEstiloSaida {
  const motivos: string[] = [];
  if (/\*\*[^*\n]+\*\*/.test(texto)) motivos.push('negrito_markdown');
  if (/[—–]/.test(texto)) motivos.push('travessao');
  if (/\bse\s+quiser\b/i.test(texto)) motivos.push('muleta_se_quiser');
  if (REGEX_TERMO_SISTEMA.test(texto)) motivos.push('jargao_tecnico');
  return { ok: motivos.length === 0, motivos };
}
