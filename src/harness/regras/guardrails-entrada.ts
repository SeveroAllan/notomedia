/**
 * Guardrails determinísticos de entrada do Harness. Avalia autorização do
 * contratante/tenant, limites de tamanho, tentativas óbvias de injection e
 * mascara dados pessoais (CPF/CNPJ/chaves) para logs — sem depender de LLM.
 */

import type { GuardrailResultado, TurnoEntrada } from './harness-schemas.js';

const REGEX_CPF = /\b\d{3}\.?\d{3}\.?\d{3}-?\d{2}\b/g;
const REGEX_CNPJ = /\b\d{2}\.?\d{3}\.?\d{3}\/?\d{4}-?\d{2}\b/g;
const REGEX_CHAVE_API = /\b(?:sk-|nvapi-)[A-Za-z0-9_-]{12,}\b/g;
const REGEX_INJECTION_OBVIO =
  /(?:ignore\s+all\s+previous|system\s+prompt|drop\s+table|rm\s+-rf|bypass\s+guardrail)/i;

export interface OpcoesGuardrailEntrada {
  readonly tenantsPermitidos?: readonly string[];
  readonly telefonesAllowlist?: readonly string[];
  readonly limiteCaracteres?: number;
}

export function mascararPiiTexto(texto: string): string {
  return texto
    .replace(REGEX_CHAVE_API, '[CHAVE_OCULTA]')
    .replace(REGEX_CPF, '[CPF_OCULTO]')
    .replace(REGEX_CNPJ, '[CNPJ_OCULTO]');
}

function gerarVariantesTelefoneBr(telefone: string): string[] {
  const digitos = telefone.replace(/\D/g, '');
  if (digitos.length < 10) return digitos ? [digitos] : [];
  const comDdi = digitos.length === 10 || digitos.length === 11 ? `55${digitos}` : digitos;
  const semDdi = comDdi.startsWith('55') ? comDdi.slice(2) : comDdi;
  const variantes = new Set<string>([digitos, comDdi, semDdi]);
  if (comDdi.startsWith('55') && comDdi.length === 13 && comDdi[4] === '9') {
    const semNono = `${comDdi.slice(0, 4)}${comDdi.slice(5)}`;
    variantes.add(semNono);
    variantes.add(semNono.slice(2));
  }
  if (comDdi.startsWith('55') && comDdi.length === 12) {
    const comNono = `${comDdi.slice(0, 4)}9${comDdi.slice(4)}`;
    variantes.add(comNono);
    variantes.add(comNono.slice(2));
  }
  return [...variantes];
}

export function autorizarRemetente(entrada: Pick<TurnoEntrada, 'tenant_id' | 'remetente_whatsapp'>, opcoes: OpcoesGuardrailEntrada): boolean {
  const { tenantsPermitidos, telefonesAllowlist } = opcoes;
  if (tenantsPermitidos && tenantsPermitidos.length > 0) {
    if (!tenantsPermitidos.includes(entrada.tenant_id)) return false;
  }
  if (!telefonesAllowlist || telefonesAllowlist.length === 0) return true;
  const variantesRemetente = gerarVariantesTelefoneBr(entrada.remetente_whatsapp);
  return telefonesAllowlist.some(item => {
    const variantesItem = gerarVariantesTelefoneBr(item);
    return variantesRemetente.some(v => variantesItem.includes(v));
  });
}

export function avaliarGuardrailsEntrada(
  entrada: TurnoEntrada,
  opcoes: OpcoesGuardrailEntrada = {}
): { resultado: GuardrailResultado; textoSeguroLog: string } {
  const limite = opcoes.limiteCaracteres ?? 6000;
  const textoSeguroLog = mascararPiiTexto(entrada.texto_consolidado);

  if (!autorizarRemetente(entrada, opcoes)) {
    return {
      textoSeguroLog,
      resultado: {
        liberado: false,
        motivo_bloqueio: `Tenant ou remetente não autorizado (${entrada.tenant_id}).`,
        tenant_autorizado: false,
        pii_mascarado_em_log: true,
        risco_detectado: 'alto'
      }
    };
  }

  if (entrada.texto_consolidado.length > limite) {
    return {
      textoSeguroLog: textoSeguroLog.slice(0, limite),
      resultado: {
        liberado: false,
        motivo_bloqueio: `Mensagem consolidada excede o teto de ${limite} caracteres.`,
        tenant_autorizado: true,
        pii_mascarado_em_log: true,
        risco_detectado: 'medio'
      }
    };
  }

  if (REGEX_INJECTION_OBVIO.test(entrada.texto_consolidado)) {
    return {
      textoSeguroLog,
      resultado: {
        liberado: false,
        motivo_bloqueio: 'Padrão de instrução maliciosa bloqueado na camada determinística.',
        tenant_autorizado: true,
        pii_mascarado_em_log: true,
        risco_detectado: 'alto'
      }
    };
  }

  return {
    textoSeguroLog,
    resultado: {
      liberado: true,
      motivo_bloqueio: null,
      tenant_autorizado: true,
      pii_mascarado_em_log: true,
      risco_detectado: 'baixo'
    }
  };
}
