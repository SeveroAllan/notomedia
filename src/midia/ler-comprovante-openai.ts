/**
 * Adaptador agnóstico de LLM (OpenAI ou qualquer endpoint OpenAI-compatível via
 * `NOTO_LLM_BASE_URL`, como NVIDIA NIM, OpenRouter, Groq, Ollama ou vLLM) para
 * identificar e extrair dados de comprovantes em PDF (texto) ou imagem (visão).
 */

import OpenAI from 'openai';
import { z } from 'zod';
import { validarCpf } from '../paciente/validar-cpf.js';
import { extrairTextoPdf } from './extrair-texto-pdf.js';
import {
  classificarMimetypeMidia,
  type DadosComprovanteExtraido,
  type MidiaBaixada,
  type PortaLerComprovante
} from './midia-tipos.js';

const MODELO_VISAO_NVIDIA_PADRAO = 'nvidia/nemotron-3.5-super-vl-120b-a12b';

const comprovanteSchema = z.object({
  ehComprovante: z.boolean(),
  confianca: z.enum(['alta', 'media', 'baixa']).default('baixa'),
  valorCentavos: z.number().int().positive().nullable().optional(),
  dataPagamento: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  nomePagador: z.string().trim().min(2).max(160).nullable().optional(),
  cpfPagador: z.string().trim().max(30).nullable().optional(),
  meioPagamento: z.enum(['pix', 'ted', 'cartao', 'boleto', 'dinheiro', 'outro']).nullable().optional(),
  identificadorTransacao: z.string().trim().max(120).nullable().optional(),
  resumoCurto: z.string().trim().max(220).nullable().optional()
});

const PROMPT_EXTRATOR_COMPROVANTE = [
  'Você analisa arquivos recebidos no WhatsApp de um consultório médico brasileiro.',
  'Decida se o arquivo é realmente um comprovante de pagamento (Pix, TED, cartão, recibo bancário).',
  'Se for exame médico, receita, foto pessoal, figurinha, boleto em aberto (sem quitação) ou documento não legível, retorne ehComprovante=false.',
  'Responda APENAS com um JSON válido com os campos:',
  '{"ehComprovante":boolean,"confianca":"alta"|"media"|"baixa","valorCentavos":number|null,"dataPagamento":"YYYY-MM-DD"|null,"nomePagador":string|null,"cpfPagador":string|null,"meioPagamento":"pix"|"ted"|"cartao"|"boleto"|"dinheiro"|"outro"|null,"identificadorTransacao":string|null,"resumoCurto":string|null}',
  'Regras: valorCentavos em centavos inteiros (R$ 350,00 -> 35000). nomePagador é quem PAGOU (origem/pagador, nunca o médico/clínica recebedora). cpfPagador apenas se os 11 dígitos completos aparecerem visíveis (se estiver mascarado com asteriscos ***, retorne null). identificadorTransacao é o ID E2E do Pix ou código de autenticação se visível.'
].join('\n');

export interface OpcoesLeitorComprovanteLlm {
  readonly baseURL?: string;
  readonly modeloVisao?: string;
  readonly apiKeyVisao?: string;
  readonly baseURLVisao?: string;
}

export interface ConfigLlmMidiaResolvida {
  readonly apiKey: string;
  readonly baseURL?: string;
  readonly modeloTexto: string;
  readonly modeloVisao: string;
}

export function resolverConfigLeitorComprovanteEnv(
  env: Record<string, string | undefined>
): ConfigLlmMidiaResolvida | null {
  const baseURL = env['NOTO_LLM_BASE_URL']?.trim() || undefined;
  const apiKey = (
    baseURL
      ? env['NOTO_LLM_API_KEY']?.trim() ||
        env['NOTO_PESQUISA_API_KEY']?.trim() ||
        (/nvidia\.com/i.test(baseURL) ? env['NVIDIA_API_KEY']?.trim() : '') ||
        env['OPENAI_API_KEY']?.trim()
      : env['OPENAI_API_KEY']?.trim() || env['NOTO_LLM_API_KEY']?.trim()
  ) || '';
  if (!apiKey) return null;

  const modeloTexto =
    env['NOTO_LLM_TEXTO_MODEL']?.trim() ||
    env['OPENAI_TEXTO_MODEL']?.trim() ||
    env['OPENAI_PESQUISA_MODEL']?.trim() ||
    'gpt-4.1-mini';

  const visaoExplicito =
    env['NOTO_LLM_VISAO_MODEL']?.trim() ||
    env['OPENAI_VISAO_MODEL']?.trim() ||
    '';

  let modeloVisao = visaoExplicito || modeloTexto;
  if (baseURL && /integrate\.api\.nvidia\.com/i.test(baseURL)) {
    const modeloPareceOpenAiOuSemVisao =
      !visaoExplicito || /^gpt-/i.test(visaoExplicito) || (!/vl|vision|gemma-3|llama-4/i.test(visaoExplicito));
    if (modeloPareceOpenAiOuSemVisao) {
      modeloVisao = MODELO_VISAO_NVIDIA_PADRAO;
    }
  } else if (!baseURL && !visaoExplicito) {
    modeloVisao = 'gpt-4.1-mini';
  }

  return {
    apiKey,
    ...(baseURL ? { baseURL } : {}),
    modeloTexto,
    modeloVisao
  };
}

export function extrairJsonComprovanteTexto(bruto: string): string {
  const semThink = bruto.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
  const semCerca = semThink.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
  if (semCerca.startsWith('{') && semCerca.endsWith('}')) return semCerca;
  const ini = semCerca.indexOf('{');
  const fim = semCerca.lastIndexOf('}');
  if (ini !== -1 && fim > ini) return semCerca.slice(ini, fim + 1);
  return semCerca;
}

function normalizarResultado(bruto: unknown): DadosComprovanteExtraido | null {
  const parsed = comprovanteSchema.safeParse(bruto);
  if (!parsed.success) return null;
  const d = parsed.data;
  const cpfLimpo = d.cpfPagador ? d.cpfPagador.replace(/\D/g, '') : '';
  const cpfValido = cpfLimpo.length === 11 && validarCpf(cpfLimpo) ? cpfLimpo : null;
  const valorOk = typeof d.valorCentavos === 'number' && d.valorCentavos > 0 ? d.valorCentavos : null;
  return {
    ehComprovante: d.ehComprovante && valorOk !== null,
    confianca: d.confianca,
    valorCentavos: valorOk,
    dataPagamento: d.dataPagamento ?? null,
    nomePagador: d.nomePagador ?? null,
    cpfPagador: cpfValido,
    meioPagamento: d.meioPagamento ?? null,
    identificadorTransacao: d.identificadorTransacao ?? null,
    resumoCurto: d.resumoCurto ?? null
  };
}

async function chamarChatJsonFlexivel(
  client: OpenAI,
  modelo: string,
  mensagens: OpenAI.Chat.Completions.ChatCompletionMessageParam[],
  tentarJsonMode: boolean
): Promise<string> {
  try {
    const resp = await client.chat.completions.create({
      model: modelo,
      temperature: 0,
      ...(tentarJsonMode ? { response_format: { type: 'json_object' as const } } : {}),
      messages: mensagens
    });
    return resp.choices[0]?.message?.content ?? '';
  } catch (err) {
    const status = (err as { status?: number })?.status;
    if (tentarJsonMode && (status === 400 || status === 422)) {
      const respSemFormat = await client.chat.completions.create({
        model: modelo,
        temperature: 0,
        messages: mensagens
      });
      return respSemFormat.choices[0]?.message?.content ?? '';
    }
    throw err;
  }
}

export function criarLeitorComprovanteOpenAi(
  apiKey: string,
  modelo = 'gpt-4.1-mini',
  opcoes?: OpcoesLeitorComprovanteLlm
): PortaLerComprovante {
  const baseURL = opcoes?.baseURL?.trim() || undefined;
  const clientTexto = new OpenAI({
    apiKey,
    ...(baseURL ? { baseURL } : {}),
    maxRetries: 1,
    timeout: 25_000
  });
  const baseURLVisao = opcoes?.baseURLVisao?.trim() || baseURL;
  const apiKeyVisao = opcoes?.apiKeyVisao?.trim() || apiKey;
  const clientVisao =
    baseURLVisao === baseURL && apiKeyVisao === apiKey
      ? clientTexto
      : new OpenAI({
          apiKey: apiKeyVisao,
          ...(baseURLVisao ? { baseURL: baseURLVisao } : {}),
          maxRetries: 1,
          timeout: 25_000
        });
  const modeloVisao = opcoes?.modeloVisao?.trim() || modelo;
  const tentarJsonMode = !baseURL;

  return {
    async ler(midia: MidiaBaixada) {
      const tipo = classificarMimetypeMidia(midia.mimetype);
      if (tipo !== 'imagem' && tipo !== 'pdf') {
        return { ok: false, motivo: 'TIPO_NAO_COMPROVANTE' };
      }

      try {
        let textoSaida = '';
        if (tipo === 'pdf') {
          const textoPdf = await extrairTextoPdf(midia.buffer);
          if (textoPdf.length >= 25) {
            textoSaida = await chamarChatJsonFlexivel(
              clientTexto,
              modelo,
              [
                { role: 'system', content: PROMPT_EXTRATOR_COMPROVANTE },
                { role: 'user', content: `Texto extraído do PDF:\n${textoPdf}` }
              ],
              tentarJsonMode
            );
          } else if (!baseURLVisao) {
            // PDF escaneado sem camada de texto: Responses API na OpenAI oficial.
            const resp = await clientVisao.responses.create({
              model: modeloVisao,
              input: [
                {
                  role: 'user',
                  content: [
                    { type: 'input_text', text: PROMPT_EXTRATOR_COMPROVANTE },
                    {
                      type: 'input_file',
                      filename: midia.nomeArquivo || 'comprovante.pdf',
                      file_data: `data:application/pdf;base64,${midia.buffer.toString('base64')}`
                    }
                  ]
                }
              ]
            });
            textoSaida = resp.output_text ?? '';
          } else {
            return { ok: false, motivo: 'PDF_ESCANEADO_NAO_SUPORTADO_NO_PROVEDOR' };
          }
        } else {
          const mimeLimpo = midia.mimetype.split(';')[0]?.trim() || 'image/jpeg';
          const mensagensVisao: OpenAI.Chat.Completions.ChatCompletionMessageParam[] = [
            { role: 'system', content: PROMPT_EXTRATOR_COMPROVANTE },
            {
              role: 'user',
              content: [
                { type: 'text', text: 'Analise esta imagem e devolva apenas o JSON especificado.' },
                { type: 'image_url', image_url: { url: `data:${mimeLimpo};base64,${midia.buffer.toString('base64')}` } }
              ]
            }
          ];
          try {
            textoSaida = await chamarChatJsonFlexivel(clientVisao, modeloVisao, mensagensVisao, tentarJsonMode);
          } catch (erroVisao) {
            if (modeloVisao !== modelo) {
              textoSaida = await chamarChatJsonFlexivel(clientTexto, modelo, mensagensVisao, tentarJsonMode);
            } else {
              throw erroVisao;
            }
          }
        }

        const limpo = extrairJsonComprovanteTexto(textoSaida);
        const dados = normalizarResultado(JSON.parse(limpo));
        if (!dados) return { ok: false, motivo: 'FORMATO_COMPROVANTE_INVALIDO' };
        return { ok: true, dados };
      } catch {
        return { ok: false, motivo: 'LEITURA_COMPROVANTE_INDISPONIVEL' };
      }
    }
  };
}
