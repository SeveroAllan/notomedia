/**
 * Serviço de triagem ultrarrápida via LLM de baixa latência (com fallback
 * determinístico imediato em caso de timeout/erro): define reação emocional
 * e confirmação coloquial curta antes do orquestrador principal rodar.
 */

import OpenAI from 'openai';
import type { TipoMidiaMensagem } from './baloes.js';
import {
  INSTRUCOES_TRIAGEM_BAIXA_LATENCIA,
  ResultadoTriagemEntradaSchema,
  normalizarConfirmacaoTriagem,
  triarEntradaDeterministica,
  type ResultadoTriagemEntrada
} from './regras/triagem-entrada-regras.js';

export interface CriadorTriagemBaixaLatenciaDeps {
  readonly apiKey: string;
  readonly baseUrl?: string;
  readonly modelo: string;
  readonly timeoutMs?: number;
  readonly reacoesSeletivas?: boolean;
}

export function criarTriadorEntradaBaixaLatencia(deps: CriadorTriagemBaixaLatenciaDeps) {
  const cliente = new OpenAI({
    apiKey: deps.apiKey,
    ...(deps.baseUrl ? { baseURL: deps.baseUrl } : {}),
    maxRetries: 0
  });
  const timeoutMs = deps.timeoutMs ?? 2_200;

  return async function triarEntrada(entrada: {
    readonly texto: string;
    readonly tipoMidia?: TipoMidiaMensagem;
    readonly contexto?: readonly string[];
  }): Promise<ResultadoTriagemEntrada> {
    const base = triarEntradaDeterministica({
      texto: entrada.texto,
      tipoMidia: entrada.tipoMidia,
      contexto: entrada.contexto,
      reacoesSeletivas: deps.reacoesSeletivas
    });

    try {
      const modeloComThinking = /nemotron|mistral-large|deepseek|qwen3|kimi|gpt-[56]|o[134]/i.test(deps.modelo);
      const resp = await cliente.chat.completions.create(
        {
          model: deps.modelo,
          temperature: 0.6,
          max_tokens: modeloComThinking ? 400 : 110,
          response_format: { type: 'json_object' },
          messages: [
            { role: 'system', content: INSTRUCOES_TRIAGEM_BAIXA_LATENCIA },
            {
              role: 'user',
              content: JSON.stringify({
                tipoMidia: entrada.tipoMidia ?? 'texto',
                tratamento: base.tratamento,
                emocaoDetectada: base.emocao,
                mensagem: entrada.texto.slice(0, 600)
              })
            }
          ]
        },
        { signal: AbortSignal.timeout(timeoutMs) }
      );
      const bruto = resp.choices[0]?.message?.content ?? '';
      const json = JSON.parse(bruto.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, ''));
      const parsed = ResultadoTriagemEntradaSchema.safeParse(json);
      if (!parsed.success) return base;

      return {
        categoria: parsed.data.categoria,
        emoji: parsed.data.emoji ?? base.emoji,
        confirmacaoCurta: normalizarConfirmacaoTriagem(parsed.data.confirmacaoCurta, parsed.data.categoria),
        emocao: base.emocao,
        tratamento: base.tratamento
      };
    } catch {
      return base;
    }
  };
}
