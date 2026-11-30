/**
 * Sinais de presença do Noto na transição planner -> sintetizador: marca lido TODAS as
 * mensagens recebidas até aqui, reage à mensagem-alvo (só quando há reação que faça sentido)
 * e mostra "digitando" enquanto o sintetizador escreve.
 * Melhor esforço: falha de um sinal nunca interrompe o turno nem os outros sinais.
 */
import type { MensagemRecebidaRef, PortaCanalEvolution } from './adaptador-evolution-docker.js';

/** Cobre o tempo típico do sintetizador; o envio da resposta encerra o "digitando". */
export const DIGITANDO_MS = 12_000;

export async function sinalizarInicioResposta(params: {
  canal: PortaCanalEvolution | undefined;
  telefone: string;
  mensagens: MensagemRecebidaRef[];
  reacao: { mensagem: MensagemRecebidaRef; emoji: string } | null;
}): Promise<void> {
  const { canal, telefone, mensagens, reacao } = params;
  if (!canal || mensagens.length === 0) return;
  await Promise.allSettled([
    canal.marcarComoLido?.({ telefone, mensagens }),
    reacao ? canal.reagir?.({ telefone, mensagem: reacao.mensagem, emoji: reacao.emoji }) : undefined,
    canal.sinalizarDigitando?.({ telefone, duracaoMs: DIGITANDO_MS })
  ]);
}

/** Une referências sem repetir ids, mantendo a ordem. */
export function unirMensagens(...listas: ReadonlyArray<readonly MensagemRecebidaRef[]>): MensagemRecebidaRef[] {
  const vistos = new Map<string, MensagemRecebidaRef>();
  for (const m of listas.flat()) if (!vistos.has(m.id)) vistos.set(m.id, m);
  return [...vistos.values()];
}
