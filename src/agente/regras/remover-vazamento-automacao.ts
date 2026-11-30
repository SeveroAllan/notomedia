/**
 * Filtro leve de higiene contra vazamento de códigos técnicos internos e
 * anúncios robóticos de agendamento em segundo plano. Mantém explicações
 * legítimas do agente quando ele precisa relatar uma limitação real ao usuário.
 */

const FRASES_AGENDAMENTO_INTERNO: readonly RegExp[] = [
  /^(?:h[aá]\s+uma\s+)?(?:nova\s+)?checagem\s+(?:agendada|programada|ficou\s+(?:agendada|programada))\b/i,
  /^a\s+checagem\s+(?:ficou|est[aá])\s+(?:agendada|programada)\b/i,
  /^(?:agendei|programei|deixei\s+(?:agendad[ao]|programad[ao]))\s+(?:uma\s+)?(?:nova\s+)?(?:checagem|verifica[çc][ãa]o|varredura|busca)\b/i,
  /^vou\s+retomar\s+essa\s+(?:checagem|verifica[çc][ãa]o|busca|varredura)\s+quando\b/i
];

const CODIGOS_INTERNOS_LIMPAR: ReadonlyArray<[RegExp, string]> = [
  [/\bna\s+conversa\s+consultada,?\s*/gi, 'na conversa, '],
  [/\s*\((?:TIMEOUT_PESQUISA|LIMITE_TEMPO_PESQUISA|CANCELADO|FALHA_EXECUCAO_PESQUISADOR|SEM_CERTIFICADO_A1)\)/g, '']
];

function capitalizarSeAlterouInicio(frase: string, alterou: boolean): string {
  const limpa = frase.trim();
  if (!limpa || !alterou || /^https?:\/\//i.test(limpa)) return limpa;
  return limpa.charAt(0).toUpperCase() + limpa.slice(1);
}

export function ehFraseBastidorAutomacao(frase: string): boolean {
  const limpa = frase.trim();
  if (!limpa) return false;
  return FRASES_AGENDAMENTO_INTERNO.some(rx => rx.test(limpa));
}

export function removerVazamentoAutomacao(texto: string): string {
  const original = texto.trim();
  if (!original || original.startsWith('{')) return original;

  const linhasSaida: string[] = [];
  for (const linhaBruta of original.split('\n')) {
    const linha = linhaBruta.trim();
    if (!linha) continue;
    const frases = linha.split(/(?<=[.!?])\s+/).map(f => f.trim()).filter(Boolean);
    const mantidas: string[] = [];
    for (const frase of frases) {
      if (ehFraseBastidorAutomacao(frase)) continue;
      if (/^https?:\/\//i.test(frase)) {
        mantidas.push(frase);
        continue;
      }
      let ajustada = frase;
      for (const [rx, troca] of CODIGOS_INTERNOS_LIMPAR) {
        ajustada = ajustada.replace(rx, troca);
      }
      ajustada = ajustada.replace(/\s{2,}/g, ' ').replace(/\s+([,.;!?])/g, '$1').trim();
      if (!ajustada || ehFraseBastidorAutomacao(ajustada)) continue;
      mantidas.push(capitalizarSeAlterouInicio(ajustada, ajustada !== frase));
    }
    if (mantidas.length) linhasSaida.push(mantidas.join(' '));
  }

  return linhasSaida.join('\n').trim() || original;
}
