/**
 * Regra pura para conciliar o valor combinado na conversa (médico/secretária)
 * com o valor efetivamente pago no comprovante. O combinado na conversa tem
 * precedência; somente pagamento MENOR sem explicação exige confirmação com
 * o contratante antes de preparar/emitir a nota.
 */

export type OrigemValorReferencia =
  | 'conversa_medico_secretaria'
  | 'cadastro_historico'
  | 'comprovante'
  | null;

export interface EntradaConciliacaoValor {
  readonly valorConversaMedicoCentavos: number | null;
  readonly valorHistoricoPacienteCentavos?: number | null;
  readonly valorComprovanteCentavos: number | null;
  readonly pagamentoParcialExplicadoNaConversa?: boolean;
}

export interface ResultadoConciliacaoValor {
  readonly valorReferenciaCentavos: number | null;
  readonly origemValorReferencia: OrigemValorReferencia;
  readonly valorComprovanteCentavos: number | null;
  readonly divergenciaDetectada: boolean;
  readonly exigeConsultaContratante: boolean;
  readonly motivoDivergencia: 'VALOR_PAGO_MENOR_QUE_COMBINADO' | 'VALOR_AUSENTE' | null;
  readonly resumoCurto: string | null;
}

function centavosValido(v: number | null | undefined): number | null {
  return typeof v === 'number' && Number.isSafeInteger(v) && v > 0 ? v : null;
}

function formatarBr(centavos: number): string {
  return (centavos / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

export function conciliarValorConversaRecibo(entrada: EntradaConciliacaoValor): ResultadoConciliacaoValor {
  const valConversa = centavosValido(entrada.valorConversaMedicoCentavos);
  const valHist = centavosValido(entrada.valorHistoricoPacienteCentavos);
  const valRecibo = centavosValido(entrada.valorComprovanteCentavos);

  const valorRef = valConversa ?? valHist ?? valRecibo;
  const origem: OrigemValorReferencia = valConversa
    ? 'conversa_medico_secretaria'
    : valHist
      ? 'cadastro_historico'
      : valRecibo
        ? 'comprovante'
        : null;

  if (!valorRef) {
    return {
      valorReferenciaCentavos: null,
      origemValorReferencia: null,
      valorComprovanteCentavos: valRecibo,
      divergenciaDetectada: false,
      exigeConsultaContratante: true,
      motivoDivergencia: 'VALOR_AUSENTE',
      resumoCurto: 'Nenhum valor encontrado na conversa nem legível no comprovante.'
    };
  }

  // Regra confirmada pelo negócio: somente quando entrou MENOS que o combinado
  // (e não houve acordo de sinal/parcelamento explicado no diálogo) consultar antes.
  if (valConversa && valRecibo && valRecibo < valConversa && !entrada.pagamentoParcialExplicadoNaConversa) {
    return {
      valorReferenciaCentavos: valConversa,
      origemValorReferencia: 'conversa_medico_secretaria',
      valorComprovanteCentavos: valRecibo,
      divergenciaDetectada: true,
      exigeConsultaContratante: true,
      motivoDivergencia: 'VALOR_PAGO_MENOR_QUE_COMBINADO',
      resumoCurto: `Combinado na conversa: ${formatarBr(valConversa)}; pago no comprovante: ${formatarBr(valRecibo)}. Confirmar se emite mesmo assim.`
    };
  }

  return {
    valorReferenciaCentavos: valorRef,
    origemValorReferencia: origem,
    valorComprovanteCentavos: valRecibo,
    divergenciaDetectada: Boolean(valConversa && valRecibo && valRecibo !== valConversa),
    exigeConsultaContratante: false,
    motivoDivergencia: null,
    resumoCurto: valConversa && valRecibo && valRecibo > valConversa
      ? `Usando valor combinado na conversa (${formatarBr(valConversa)}) acima do qual houve pagamento de ${formatarBr(valRecibo)}.`
      : null
  };
}
