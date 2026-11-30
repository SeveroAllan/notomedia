/**
 * Guardrail determinístico de saída que remove telemetria interna, contagens
 * volumétricas não solicitadas (ex.: "1.519 notas já emitidas", "0 casos
 * pendentes") e enumerações cruas de onboarding quando o usuário apenas fez uma
 * pergunta geral (ex.: "Tem pendência?", "??"). Separado por ser regra pura
 * sem I/O testável diretamente com Vitest / node --test.
 */

export interface OpcoesLimpezaTelemetria {
  readonly mensagemUsuario?: string;
}

const REGEX_PEDIU_QUANTIDADE_OU_HISTORICO =
  /\b(?:quantas?|quantidade|total\s+de\s+notas?|hist[óo]rico|[úu]ltimas?\s+notas?|compet[êe]ncia|relat[óo]rio|adn|emitidas?\s+no\s+ano|emitidas?\s+em)\b/i;

const REGEX_PEDIU_ONBOARDING =
  /\b(?:onboarding|prefer[êe]ncia\w*|configur\w*|certificado|a1|como\s+(?:voc[êe]|tu)\s+(?:emite|opera|trabalha))\b/i;

function usuarioPediuQuantidadeOuHistorico(mensagem?: string): boolean {
  if (!mensagem?.trim()) return false;
  return REGEX_PEDIU_QUANTIDADE_OU_HISTORICO.test(mensagem);
}

function usuarioPediuOnboarding(mensagem?: string): boolean {
  if (!mensagem?.trim()) return false;
  return REGEX_PEDIU_ONBOARDING.test(mensagem);
}

function limparContagensNaoSolicitadas(texto: string): string {
  return texto
    .replace(/\(\s*0\s+casos?\s+pendentes?\s*\)/gi, '')
    .replace(/\b(?:as\s+notas\s+em\s+andamento|fila\s+(?:local\s+)?de\s+emiss[ãa]o)\s+vazia\b/gi, 'Não tem nenhuma nota pendente')
    .replace(/(?:com\s+)?\b(?:ADN|notas\s+j[aá]\s+emitidas)\s+com\s+\d[\d.]*\s+(?:notas?\s+)?(?:j[aá]\s+)?emitidas?[^.!?\n]*/gi, '')
    .replace(/\bAs\s+\d[\d.]*\s+notas?\s+(?:(?:j[aá]\s+)?emitidas?\s+)?(?=(?:est[ãa]o|seguem|foram|ficaram|permanecem)\b)/gi, 'As notas ')
    .replace(/,?\s*(?:e\s+)?\d[\d.]*\s+(?:notas?\s+)?j[aá]\s+emitidas?(?:\s+(?:n[oa]\s+ADN|(?:nas|das|as|em|com)\s+notas\s+j[aá]\s+emitidas))?(?:,\s*as\s+\d+\s+mais\s+recentes\s+s[ãa]o\s+de\s+\d{2}\/\d{2}\/\d{4}(?:\s*\([^)]+\))?)?/gi, '')
    .replace(/,?\s*as\s+\d+\s+mais\s+recentes\s+s[ãa]o\s+de\s+\d{2}\/\d{2}\/\d{4}(?:\s*\([^)]+\))?/gi, '')
    .replace(/,?\s*(?:confer[êe]ncia|varredura)\s+(?:completa|geral)\b/gi, '')
    .replace(/\(\s*compet[êe]ncia\s+[^)]+\)/gi, '');
}

function limparEnumOnboardingNaoSolicitado(texto: string): string {
  return texto
    .replace(/\bno\s+onboarding\b/gi, 'por aqui')
    .replace(/\bas\s+prefer[êe]ncias\s+de\s+emiss[ãa]o\s*\([^)]*comprovante[^)]*\)/gi, 'as preferências de emissão')
    .replace(/\s*\(\s*comprovante\s*,\s*aprova[çc][ãa]o\s*,\s*envio[^)]*\)/gi, '')
    .replace(/\bcertificado\s+a1\b/gi, 'certificado');
}

function normalizarPontuacaoResidual(texto: string): string {
  const corrigido = texto
    .replace(/\(\s*\)/g, '')
    .replace(/([.!?\n]|^)\s*[,;:]+\s*/g, '$1 ')
    .replace(/,\s*\./g, '.')
    .replace(/\.\s*\./g, '.')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\s+([,.;!?])/g, '$1')
    .trim();
  if (!corrigido) return corrigido;
  return corrigido.charAt(0).toUpperCase() + corrigido.slice(1);
}

export function limparTelemetriaBrutaSaida(
  texto: string,
  opcoes?: OpcoesLimpezaTelemetria
): string {
  const original = texto.trim();
  if (!original || original.startsWith('{')) return original;

  let atual = original;
  if (!usuarioPediuQuantidadeOuHistorico(opcoes?.mensagemUsuario)) {
    atual = limparContagensNaoSolicitadas(atual);
  }
  if (!usuarioPediuOnboarding(opcoes?.mensagemUsuario)) {
    atual = limparEnumOnboardingNaoSolicitado(atual);
  }

  atual = atual
    .replace(/\bnotas\s+j[aá]\s+emitidas(?:\s+(?:nas|das|as|em)\s+notas\s+j[aá]\s+emitidas)+\b/gi, 'notas já emitidas')
    .replace(/\bNão tem nenhuma nota pendente\.\s*Não tem pendência nenhuma\./gi, 'Olha, vi aqui que não tem nenhuma pendência.');

  const limpo = normalizarPontuacaoResidual(atual);
  return limpo || original;
}
