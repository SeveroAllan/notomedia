/**
 * Sinais de presença do Noto na transição planner -> sintetizador: marca lido, reage à última
 * mensagem do contratante e mostra "digitando" enquanto o sintetizador escreve.
 * Melhor esforço: falha de um sinal nunca interrompe o turno nem os outros sinais.
 */
import type { PortaCanalEvolution } from './adaptador-evolution-docker.js';

export const EMOJI_REACAO = '👀';
/** Cobre o tempo típico do sintetizador; o envio da resposta encerra o "digitando". */
export const DIGITANDO_MS = 12_000;

export async function sinalizarInicioResposta(params: {
  canal: PortaCanalEvolution | undefined;
  telefone: string;
  messageIds: string[];
}): Promise<void> {
  const { canal, telefone, messageIds } = params;
  const ultimoId = messageIds.at(-1);
  if (!canal || !ultimoId) return;
  await Promise.allSettled([
    canal.marcarComoLido?.({ telefone, messageIds }),
    canal.reagir?.({ telefone, messageId: ultimoId, emoji: EMOJI_REACAO }),
    canal.sinalizarDigitando?.({ telefone, duracaoMs: DIGITANDO_MS })
  ]);
}
