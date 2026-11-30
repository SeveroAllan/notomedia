/** Mensagem curta de abertura (saudação) que costuma vir antes do pedido de verdade. */

const REGEX_PREAMBULO = /^(?:oi+|ol[áa]+|bom\s+dia|boa\s+tarde|boa\s+noite|tudo\s+bem\??|e\s+a[íi]|opa)\b[!.,?\s]*$/i;
const REGEX_PEDIDO_COMPLETO = /(?:nota|nfse|emit|reenvi|consult|ana|paciente|quais|hoje|ontem|qr|c[óo]digo|\?)/i;

export function ehPreambuloCurto(texto: string): boolean {
  const limpo = texto.trim();
  if (!limpo || limpo.length > 60) return false;
  if (REGEX_PREAMBULO.test(limpo)) return true;
  if (REGEX_PEDIDO_COMPLETO.test(limpo)) return false;
  return limpo.split(/\s+/).length <= 4;
}
