/**
 * Detecta saudação que o Noto já respondeu há pouco: o contratante cumprimenta de
 * novo depois de demorar. O sintetizador recebe o sinal e não repete a saudação.
 */

import type { MensagemMemoriaRecente } from '../io/checkpointer-harness.js';
import { ehPreambuloCurto } from './preambulo.js';

export const JANELA_SAUDACAO_REPETIDA_MS = 15 * 60 * 1000;

export function saudacaoJaRespondida(params: {
  memoria: readonly MensagemMemoriaRecente[];
  textoTurno: string;
  agora: Date;
  janelaMs?: number;
}): boolean {
  if (!ehPreambuloCurto(params.textoTurno)) return false;
  const janela = params.janelaMs ?? JANELA_SAUDACAO_REPETIDA_MS;
  const idxResposta = params.memoria.findLastIndex(
    m => m.papel === 'noto' && params.agora.getTime() - Date.parse(m.timestamp) <= janela
  );
  if (idxResposta < 0) return false;
  return params.memoria.slice(0, idxResposta).some(m => m.papel === 'contratante' && ehPreambuloCurto(m.texto));
}
