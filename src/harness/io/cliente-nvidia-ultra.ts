/**
 * Adaptador HTTP para modelos OpenAI-compatible na NVIDIA NIM (como
 * `nvidia/nemotron-3-ultra-550b-a55b` e modelos independentes para Validador).
 * Isola rede, retries com backoff/jitter e parsing JSON validado por Zod.
 */

import type { ZodType } from 'zod';
import { zodToJsonSchema } from 'zod-to-json-schema';
import {
  MAX_TOKENS_THINKING_PROFUNDO,
  MODELO_NVIDIA_ULTRA,
  URL_BASE_NVIDIA_NIM
} from '../regras/harness-config.js';
import { registrarTelemetria } from './telemetria-harness.js';
import { extrairJsonLimpoResposta } from '../regras/harness-schemas.js';

export interface RequisicaoModeloJson<T> {
  readonly modelo: string;
  readonly systemPrompt: string;
  readonly userPrompt: string;
  readonly schema: ZodType<T>;
  readonly temperature?: number;
  /** 'maximo': raciocínio completo (reasoning_effort high, orçamento e max_tokens no teto do modelo, timeout longo). Usado pelo Planner. */
  readonly raciocinio?: 'maximo' | 'ativo';
  readonly timeoutMs?: number;
  /** Tentativas HTTP/parse (padrão 3). A porta de saída usa menos para não esperar a cauda lenta. */
  readonly tentativasMax?: number;
}

export interface PortaModeloJson {
  gerarJson<T>(req: RequisicaoModeloJson<T>): Promise<{
    dados: T;
    tokensEntrada: number;
    tokensSaida: number;
  }>;
}

export interface ConfigClienteNvidia {
  readonly apiKeyPrincipal: string;
  readonly apiKeySecundaria?: string;
  readonly baseUrl?: string;
  /** Opcional: modelos '@cf/...' vão ao Cloudflare Workers AI (endpoint OpenAI-compatível). Token só por ambiente/cofre. */
  readonly cloudflare?: { readonly accountId: string; readonly apiToken: string };
}

function resolverChavePorModelo(modelo: string, cfg: ConfigClienteNvidia): string {
  if (modelo === MODELO_NVIDIA_ULTRA) return cfg.apiKeyPrincipal.trim();
  return (cfg.apiKeySecundaria || cfg.apiKeyPrincipal).trim();
}

function calcularBackoffComJitterMs(tentativa: number): number {
  const base = 400 * Math.pow(2, tentativa - 1);
  const jitter = Math.floor(Math.random() * 250);
  return base + jitter;
}

export function criarClienteNvidiaUltra(cfg: ConfigClienteNvidia): PortaModeloJson {
  const baseUrl = (cfg.baseUrl || URL_BASE_NVIDIA_NIM).replace(/\/+$/, '');
  const endpointNvidia = `${baseUrl}/chat/completions`;

  return {
    async gerarJson<T>(req: RequisicaoModeloJson<T>) {
      const cf = req.modelo.startsWith('@cf/');
      if (cf && (!cfg.cloudflare?.accountId || !cfg.cloudflare?.apiToken)) {
        throw new Error(`Credencial Cloudflare ausente para o modelo ${req.modelo}.`);
      }
      const endpoint = cf
        ? `https://api.cloudflare.com/client/v4/accounts/${cfg.cloudflare!.accountId}/ai/v1/chat/completions`
        : endpointNvidia;
      const apiKey = cf ? cfg.cloudflare!.apiToken.trim() : resolverChavePorModelo(req.modelo, cfg);
      if (!apiKey) {
        throw new Error(`Chave NVIDIA ausente para o modelo ${req.modelo}.`);
      }

      const raciocinioMaximo = req.raciocinio === 'maximo';
      const raciocinioAtivo = req.raciocinio === 'ativo';
      const maxTokens = raciocinioMaximo
        ? 32768
        : raciocinioAtivo
          ? MAX_TOKENS_THINKING_PROFUNDO
        : /ultra|mistral-large|deepseek|nemotron/i.test(req.modelo)
          ? MAX_TOKENS_THINKING_PROFUNDO
          : 4096;
      const schemaJson = JSON.stringify(zodToJsonSchema(req.schema));
      const systemComSchema = `${req.systemPrompt}\n\n## Contrato JSON Obrigatório\nResponda exclusivamente com JSON válido obedecendo exatamente os nomes de campos deste JSON Schema:\n${schemaJson}`;

      let ultimoErro: Error | null = null;
      let tentativas429 = 0;
      let espera429Ms = 0;
      const inicioMs = Date.now();
      const maxTentativas = req.tentativasMax ?? 3;
      for (let tentativa = 1; tentativa <= maxTentativas; tentativa++) {
        try {
          const resp = await fetch(endpoint, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${apiKey}`
            },
            body: JSON.stringify({
              model: req.modelo,
              temperature: req.temperature ?? 0.2,
              max_tokens: maxTokens,
              response_format: { type: 'json_object' },
              ...(cf
                ? { reasoning_effort: raciocinioMaximo ? 'high' : raciocinioAtivo ? 'medium' : 'low' }
                : raciocinioMaximo
                ? { reasoning_effort: 'high', reasoning_budget: 32768 }
                : raciocinioAtivo
                  ? { reasoning_effort: 'medium', reasoning_budget: 4096, chat_template_kwargs: { thinking: true } }
                  : { chat_template_kwargs: { thinking: false } }),
              messages: [
                { role: 'system', content: systemComSchema },
                { role: 'user', content: req.userPrompt }
              ]
            }),
            signal: AbortSignal.timeout(req.timeoutMs ?? (raciocinioMaximo ? 420_000 : raciocinioAtivo ? 120_000 : 60_000))
          });

          if (resp.status === 429 && tentativas429 < 8) {
            // Limite de taxa: espera mais (respeita Retry-After) e NÃO consome as tentativas normais.
            tentativas429++;
            const ra = Number(resp.headers.get('retry-after'));
            const espera = Number.isFinite(ra) && ra > 0 ? ra * 1000 : Math.min(30_000, 2_000 * 2 ** (tentativas429 - 1));
            espera429Ms += espera;
            await new Promise(r => setTimeout(r, espera + Math.floor(Math.random() * 1000)));
            tentativa--;
            continue;
          }
          if (resp.status >= 500 && tentativa < maxTentativas) {
            await new Promise(r => setTimeout(r, calcularBackoffComJitterMs(tentativa)));
            continue;
          }

          if (!resp.ok) {
            const corpo = await resp.text().catch(() => '');
            throw new Error(`NVIDIA HTTP ${resp.status} (${req.modelo}): ${corpo.slice(0, 180)}`);
          }

          const json = (await resp.json()) as {
            choices?: Array<{ message?: { content?: string | null } }>;
            usage?: { prompt_tokens?: number; completion_tokens?: number; completion_tokens_details?: { reasoning_tokens?: number } };
          };
          const texto = json.choices?.[0]?.message?.content ?? '';
          const bruto = extrairJsonLimpoResposta(texto);
          const dados = req.schema.parse(bruto);
          registrarTelemetria('nvidia', {
            modelo: req.modelo,
            maximo: raciocinioMaximo,
            total_s: (Date.now() - inicioMs) / 1000,
            tentativa_http: tentativa,
            n429: tentativas429,
            espera429_s: espera429Ms / 1000,
            tokens_entrada: json.usage?.prompt_tokens ?? 0,
            tokens_saida: json.usage?.completion_tokens ?? 0,
            tokens_raciocinio: json.usage?.completion_tokens_details?.reasoning_tokens ?? 0
          });
          return {
            dados,
            tokensEntrada: json.usage?.prompt_tokens ?? 0,
            tokensSaida: json.usage?.completion_tokens ?? 0
          };
        } catch (erro) {
          ultimoErro = erro instanceof Error ? erro : new Error(String(erro));
          if (tentativa === maxTentativas) break;
          await new Promise(r => setTimeout(r, calcularBackoffComJitterMs(tentativa)));
        }
      }

      throw ultimoErro ?? new Error(`Falha ao chamar modelo ${req.modelo}.`);
    }
  };
}
