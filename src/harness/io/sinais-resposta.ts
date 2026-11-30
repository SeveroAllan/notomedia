/**
 * Sinais de presença do Noto na transição planner -> sintetizador: marca lido, reage à última
 * mensagem do contratante e mostra "digitando" enquanto o sintetizador escreve.
 * Melhor esforço: falha de um sinal nunca interrompe o turno nem os outros sinais.
 */
import type { MensagemRecebidaRef, PortaCanalEvolution } from './adaptador-evolution-docker.js';

export const EMOJI_REACAO = '👀';
/** Cobre o tempo típico do sintetizador; o envio da resposta encerra o "digitando". */
export const DIGITANDO_MS = 12_000;

export async function sinalizarInicioResposta(params: {
  canal: PortaCanalEvolution | undefined;
  telefone: string;
  mensagens: MensagemRecebidaRef[];
}): Promise<void> {
  const { canal, telefone, mensagens } = params;
  const ultima = mensagens.at(-1);
  if (!canal || !ultima) return;
  await Promise.allSettled([
    canal.marcarComoLido?.({ telefone, mensagens }),
    canal.reagir?.({ telefone, mensagem: ultima, emoji: EMOJI_REACAO }),
    canal.sinalizarDigitando?.({ telefone, duracaoMs: DIGITANDO_MS })
  ]);
}
