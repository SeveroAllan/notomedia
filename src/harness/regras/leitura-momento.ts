/**
 * Leitura do momento: o Planner (modelo) lê o tom da mensagem e do contexto e orienta o text_chat.
 * O código só valida o formato e limita o texto. Não é persistente: vale só para este turno.
 * calar_ok é só sinal: silêncio continua regido pelas regras de continuidade existentes.
 */
import { z } from 'zod';

export const MODOS_MOMENTO = ['resolver', 'desabafo', 'urgente', 'casual'] as const;

export const LeituraMomentoSchema = z.object({
  modo: z.enum(MODOS_MOMENTO),
  tom: z.string().nullable().default(null),
  calar_ok: z.boolean().default(false)
});
export type LeituraMomento = z.infer<typeof LeituraMomentoSchema>;

export function normalizarLeituraMomento(l: LeituraMomento | null | undefined): LeituraMomento | null {
  if (!l) return null;
  const tom = (l.tom ?? '').replace(/\s+/g, ' ').trim().slice(0, 80);
  return { modo: l.modo, tom: tom || null, calar_ok: l.calar_ok };
}
