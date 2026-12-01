/** Usuário novo (telefones listados pelo operador) que ainda carrega o cadastro fixo de homologação passa a ter a conta nova, sem passos concluídos. */
import { CONTEXTO_USUARIO_HOMOLOGACAO } from '../regras/contexto-usuario.js';
import { CONTEXTO_USUARIO_CONTA_NOVA } from '../regras/contexto-conta-nova.js';
import type { ContextoUsuario } from '../regras/contexto-usuario.js';

const dig = (s: string) => s.replace(/\D/g, '');

export function zerarContextoSeFixture(c: {
  obterOuCriar(t: string): { contexto_usuario: ContextoUsuario };
  atualizarContextoUsuario(t: string, p: Partial<ContextoUsuario>): ContextoUsuario;
}, p: { threadId: string; remetente: string; telefonesContaNova: readonly string[] }): boolean {
  const alvo = dig(p.remetente);
  const sem9 = (n: string) => (n.length === 13 && n[4] === '9' ? n.slice(0, 4) + n.slice(5) : n);
  if (!p.telefonesContaNova.some(t => sem9(dig(t)) === sem9(alvo))) return false;
  if (JSON.stringify(c.obterOuCriar(p.threadId).contexto_usuario) !== JSON.stringify(CONTEXTO_USUARIO_HOMOLOGACAO)) return false;
  c.atualizarContextoUsuario(p.threadId, structuredClone(CONTEXTO_USUARIO_CONTA_NOVA));
  return true;
}
