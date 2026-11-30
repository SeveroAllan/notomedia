/**
 * Envio com ritmo de pessoa: o "lido" e o "digitando" só aparecem quando há resposta a enviar.
 * Sinais são melhor esforço; falha deles nunca impede o envio do texto.
 */
import type { PortaCanalEvolution } from './adaptador-evolution-docker.js';

const MS_POR_CARACTERE = 45;
const DIGITANDO_MIN_MS = 1_200;
const DIGITANDO_MAX_MS = 10_000;

export function duracaoDigitandoMs(texto: string): number {
  return Math.min(DIGITANDO_MAX_MS, Math.max(DIGITANDO_MIN_MS, texto.length * MS_POR_CARACTERE));
}

export interface EnvioHumano {
  enviar(params: { texto: string; idempotencyKey: string }): Promise<void>;
}

export function criarEnvioHumano(params: {
  canal: PortaCanalEvolution | undefined;
  telefone: string;
  messageIdsRecebidos: string[];
  esperar?: (ms: number) => Promise<void>;
}): EnvioHumano {
  const esperar = params.esperar ?? (ms => new Promise<void>(r => setTimeout(r, ms)));
  let lido = false;
  return {
    async enviar({ texto, idempotencyKey }) {
      const { canal, telefone } = params;
      if (!canal) return;
      if (!lido) {
        lido = true;
        await canal.marcarComoLido?.({ telefone, messageIds: params.messageIdsRecebidos }).catch(() => undefined);
      }
      const duracaoMs = duracaoDigitandoMs(texto);
      await canal.sinalizarDigitando?.({ telefone, duracaoMs }).catch(() => undefined);
      await esperar(duracaoMs);
      await canal.enviarTexto({ telefone, texto, idempotencyKey });
    }
  };
}
