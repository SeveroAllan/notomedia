/**
 * Regra pura de autorização de telefone para o webhook do agente e para as
 * boas-vindas pós-pareamento. Mantém o modo piloto restrito (`piloto_unico`,
 * fail-closed) como padrão, enquanto oferece `allowlist` (multi-número,
 * fail-closed quando vazia) e `aberto` (qualquer telefone válido quando a
 * allowlist está vazia).
 */

import { gerarVariantesTelefoneBrasileiro } from '../../whatsapp/variantes-telefone-brasileiro.js';
import { instrumentar } from '../harness-eventos.js';

export type ModoAutorizacaoTelefone = 'piloto_unico' | 'allowlist' | 'aberto';

export function ehTelefoneBrasileiroWhatsapp(telefone: string): boolean {
  const digitos = telefone.replace(/\D/g, '');
  if (digitos.startsWith('55') && (digitos.length === 12 || digitos.length === 13)) return true;
  if (digitos.length === 11 && /^[1-9]{2}9\d{8}$/.test(digitos)) return true;
  if (digitos.length === 10 && /^[1-9]{2}[2-9]\d{7}$/.test(digitos)) return true;
  return false;
}

const telefonePermitidoNaAllowlistImpl = instrumentar(
  'autorizacao-webhook',
  function telefonePermitidoBase(entrada: {
    variantes: readonly string[];
    allowlist: readonly string[];
    modo?: ModoAutorizacaoTelefone;
    telefoneBruto?: string;
  }): boolean {
    if (!entrada.variantes.length) return false;
    const modo = entrada.modo ?? 'piloto_unico';

    if (modo === 'piloto_unico') {
      if (entrada.allowlist.length !== 1) return false;
      const autorizado = gerarVariantesTelefoneBrasileiro(entrada.allowlist[0]!);
      return entrada.variantes.some(v => autorizado.includes(v));
    }

    if (entrada.allowlist.length === 0) {
      if (modo !== 'aberto') return false;
      return entrada.telefoneBruto ? ehTelefoneBrasileiroWhatsapp(entrada.telefoneBruto) : true;
    }

    return entrada.allowlist.some(numero =>
      gerarVariantesTelefoneBrasileiro(numero).some(v => entrada.variantes.includes(v))
    );
  },
  {
    tipo: 'decisao',
    resumirEntrada: e => ({ modo: e.modo ?? 'piloto_unico', allowlistLen: e.allowlist.length }),
    resumirSaida: permitido => ({ permitido })
  }
);

export function telefonePermitidoNaAllowlist(entrada: {
  variantes: readonly string[];
  allowlist: readonly string[];
  modo?: ModoAutorizacaoTelefone;
  telefoneBruto?: string;
}): boolean {
  return telefonePermitidoNaAllowlistImpl(entrada);
}

export function resolverDestinoAutorizado(entrada: {
  telefone: string;
  allowlist: readonly string[];
  modo?: ModoAutorizacaoTelefone;
}): string | null {
  const variantes = gerarVariantesTelefoneBrasileiro(entrada.telefone);
  const destino = variantes.find(v => /^55\d{10,11}$/.test(v)) ?? null;
  if (!destino) return null;
  const permitido = telefonePermitidoNaAllowlist({
    variantes,
    allowlist: entrada.allowlist,
    modo: entrada.modo
  });
  return permitido ? destino : null;
}
