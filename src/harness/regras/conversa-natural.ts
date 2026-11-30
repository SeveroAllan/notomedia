/** Classificação de saudação não usa o debounce: "Ok" e pedidos curtos não são oi. */
export function temSaudacao(texto: string): boolean {
  return /^(oi+|ol[aá]|bom dia|boa tarde|boa noite|opa)\b/i.test(texto.trim());
}
export function ehAceiteCurto(texto: string): boolean {
  return /^(ok|sim|certo|beleza|combinado|t[aá] bom|obrigad[oa])[.!\s]*$/i.test(texto.trim());
}
export function ajustarAbertura(p: { texto: string; pedido: string; memoria: readonly { papel: string; texto: string }[] }): string {
  const podeCumprimentar = temSaudacao(p.pedido) && !p.memoria.some(m => m.papel === 'noto' && temSaudacao(m.texto));
  let t = p.texto.trim();
  if (!podeCumprimentar) t = t.replace(/^(?:(?:oi+|ol[aá]|bom dia|boa tarde|boa noite|opa)[,! .]*(?:tudo bem\??[!. ]*)?)+/i, '').trim();
  else t = t.replace(/^(oi+|ol[aá]|bom dia|boa tarde|boa noite|opa)[,! .]*tudo bem\??[!. ]*/i, '$1! ');
  t = t.replace(/(?:Posso ajudar com mais alguma coisa|Como posso ajudar|Precisa de algo mais|Em que posso ajudar)(?: agora)?\?\s*$/i, '').trim();
  return t || 'Combinado.';
}
