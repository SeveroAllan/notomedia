/**
 * Define o teto de `maxTokens` e o uso de `reasoning` nativo da OpenAI de
 * acordo com o modelo configurado. Evita estrangular modelos com *thinking*
 * interno (como Nemotron 3.5/Ultra, Mistral Large 4, DeepSeek, Qwen3 ou Kimi)
 * em 1024 tokens, o que truncava respostas finais no meio da frase.
 */

export interface ConfiguracaoModeloAgente {
  readonly usaReasoningOpenAi: boolean;
  readonly modeloUsaThinking: boolean;
  readonly maxTokens: number;
}

const REGEX_REASONING_OPENAI = /^(?:gpt-[56]|o[134])/i;
const REGEX_THINKING_PROFUNDO = /nemotron-3-ultra|mistral-large-4|gpt-oss/i;
const REGEX_MODELO_THINKING =
  /^(?:gpt-[56]|o[134])|nemotron|mistral-large|gpt-oss|deepseek|qwen3|kimi|thinking|reasoning/i;

export function resolverConfiguracaoModelo(
  modeloNome: string,
  usandoModeloTeste: boolean
): ConfiguracaoModeloAgente {
  const limpo = modeloNome.trim();
  const usaReasoningOpenAi = !usandoModeloTeste && REGEX_REASONING_OPENAI.test(limpo);
  const modeloUsaThinking = REGEX_MODELO_THINKING.test(limpo);
  const maxTokens = usaReasoningOpenAi || REGEX_THINKING_PROFUNDO.test(limpo)
    ? 8192
    : modeloUsaThinking
      ? 4096
      : 1024;

  return { usaReasoningOpenAi, modeloUsaThinking, maxTokens };
}
