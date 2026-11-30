/** Só inicia pareamento quando há pedido atual, ou resposta afirmativa ao convite. */
export function modoConexaoSolicitado(texto: string, memoria: readonly { papel: string; texto: string }[]): 'codigo' | 'qr' | null {
  const t = texto.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  if (/\b(nao|depois|espera|cancela)\b/.test(t)) return null;
  const convite = [...memoria].reverse().find(m => m.papel === 'noto')?.texto || '';
  const respondeuConvite = /\b(sim|pode\w*|vamos|quero|bora|ok)\b/.test(t) && /conect|parea|qr code/i.test(convite);
  if (/\bqr\s*(code|codigo)?\b/.test(t)) return 'qr';
  if (/\b(conectar|conecta|parear|pareamento)\b/.test(t) || respondeuConvite) return 'codigo';
  return null;
}
