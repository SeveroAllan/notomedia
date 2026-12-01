/**
 * Envio REAL de seguimento com destino FIXO. O telefone vem da configuração do operador, nunca do seguimento, do modelo ou da thread.
 * Sem destino fixo válido não existe função de envio. Texto composto por `compor` (modelo), enviado uma vez por seguimento (idempotência).
 */
import type { PortaCanalEvolution } from './adaptador-evolution-docker.js';
import type { Seguimento } from '../regras/seguimentos.js';

export function criarEnvioSeguimentoTravado(p: {
  canal: PortaCanalEvolution; destinoFixo: string; compor: (s: Seguimento) => Promise<string>;
}): ((s: Seguimento, threadId: string) => Promise<boolean>) | null {
  const destino = p.destinoFixo.replace(/\D/g, '');
  if (destino.length < 12 || destino.length > 13) return null;
  return async (s) => {
    const texto = (await p.compor(s)).trim().slice(0, 600);
    if (!texto) return false;
    const r = await p.canal.enviarTexto({ telefone: destino, texto, idempotencyKey: `seguimento:${s.id}` });
    return r.ok === true;
  };
}
