/**
 * Regra pura que classifica um pagamento sem nota depois que todas as fontes
 * (comprovante, agenda e histórico do WhatsApp) já foram consultadas. Separada
 * do I/O para decidir só com os dados prontos e orientar o agente sobre o
 * próximo passo concreto, em vez de devolver uma lista crua de nomes.
 */

export type FonteDataConsulta = 'agenda' | 'conversa' | null;

export type CampoFaltante = 'cpf' | 'data_consulta' | 'valor';

export interface EntradaClassificacaoPendencia {
  readonly cpfEncontrado: boolean;
  readonly dataConsulta: string | null;
  readonly valorCentavos: number | null;
  readonly dataComprovante: string;
  readonly datasCandidatas?: readonly string[];
}

export interface ClassificacaoPendenciaEmissao {
  readonly situacao: 'pronta_para_preparar' | 'incompleta';
  readonly faltando: CampoFaltante[];
  readonly hipoteseDataConsulta: string | null;
  readonly proximaAcao: string;
}

const ACAO_PRONTA =
  'Caso completo. Chame preparar_emissao_nota com o paciente, a data da consulta e o valor para deixá-lo pronto para aprovação.';

function descreverFaltas(faltando: readonly CampoFaltante[]): string {
  const partes: string[] = [];
  if (faltando.includes('cpf')) {
    partes.push('CPF: cadastro, agenda e histórico do WhatsApp já foram consultados sem resultado, então só agora vale pedir');
  }
  if (faltando.includes('data_consulta')) {
    partes.push('data da consulta: leve sua hipótese pronta (a data do comprovante ou a mais provável) para o médico só confirmar');
  }
  if (faltando.includes('valor')) {
    partes.push('valor: o comprovante não trouxe valor legível');
  }
  return `Falta ${partes.join('; ')}. Junte o que falta de todos os casos em uma única mensagem.`;
}

export function classificarPendenciaEmissao(
  entrada: EntradaClassificacaoPendencia
): ClassificacaoPendenciaEmissao {
  const faltando: CampoFaltante[] = [];
  if (!entrada.cpfEncontrado) faltando.push('cpf');
  if (!entrada.dataConsulta) faltando.push('data_consulta');
  if (!entrada.valorCentavos) faltando.push('valor');

  if (!faltando.length) {
    return { situacao: 'pronta_para_preparar', faltando, hipoteseDataConsulta: null, proximaAcao: ACAO_PRONTA };
  }

  const hipotese = entrada.dataConsulta
    ? null
    : entrada.datasCandidatas?.[0] ?? entrada.dataComprovante;
  return {
    situacao: 'incompleta',
    faltando,
    hipoteseDataConsulta: hipotese,
    proximaAcao: descreverFaltas(faltando)
  };
}
