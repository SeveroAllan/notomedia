/**
 * Compactador de memória de longo prazo compatível com OpenAI e endpoints
 * compatíveis (ex.: NVIDIA/Groq via NOTO_LLM_BASE_URL). Mantido isolado das
 * regras puras de janela/sanitização para preservar testes unitários sem rede.
 */

import OpenAI from 'openai';
import { MAX_CHARS_RESUMO_MEMORIA } from './memoria-config.js';
import type { CompactadorTextoMemoria, MensagemMemoria } from './memoria-repositorio.js';

const INSTRUCAO_COMPACTACAO = [
  'Você compacta o histórico de conversa de WhatsApp entre um médico e sua secretária fiscal (Noto).',
  'Produza JSON estrito no formato {"resumo":"...","fatosCombinados":["..."]}.',
  'Preserve decisões, preferências de rotina, combinados permanentes e pedidos que seguem em aberto.',
  'NUNCA registre contagens totais de notas (ex.: ADN), listas de notas antigas de pacientes sem pendência atual, nem datas antigas de histórico — dados fiscais são consultados nas ferramentas na hora.',
  'NUNCA registre assuntos já encerrados ou buscas que fecharam sem resultado como se ainda estivessem em aberto ou rodando em segundo plano.',
  'Nunca invente emissões, valores, CPFs, senhas ou promessas. Português natural, conciso e fiel.'
].join(' ');

async function chamarModeloCompactacao(
  client: OpenAI,
  modelo: string,
  usarChatCompletions: boolean,
  entradaTexto: string
): Promise<string> {
  if (usarChatCompletions) {
    const resp = await client.chat.completions.create({
      model: modelo,
      messages: [
        { role: 'system', content: INSTRUCAO_COMPACTACAO },
        { role: 'user', content: entradaTexto }
      ]
    });
    return resp.choices[0]?.message?.content?.trim() ?? '';
  }
  const resp = await client.responses.create({
    model: modelo,
    instructions: INSTRUCAO_COMPACTACAO,
    input: entradaTexto
  });
  return resp.output_text?.trim() ?? '';
}

export function criarCompactadorMemoriaOpenAi(
  apiKey: string,
  modelo = 'gpt-4.1-mini',
  opcoes?: { readonly baseURL?: string }
): CompactadorTextoMemoria {
  const baseURL = opcoes?.baseURL?.trim();
  const client = new OpenAI({
    apiKey,
    ...(baseURL ? { baseURL } : {}),
    maxRetries: 1
  });

  return {
    async compactar(entrada: {
      periodoInicio: string;
      periodoFim: string;
      mensagens: readonly MensagemMemoria[];
    }) {
      if (!apiKey || !entrada.mensagens.length) return null;
      const transcricao = entrada.mensagens
        .map(m => `[${m.diaReferencia}] ${m.autor === 'medico' ? 'Médico' : 'Noto'}: ${m.texto}`)
        .join('\n');

      try {
        const texto = await chamarModeloCompactacao(
          client,
          modelo,
          Boolean(baseURL),
          `Período ${entrada.periodoInicio} a ${entrada.periodoFim}:\n${transcricao}`
        );
        const limpo = texto.replace(/^```(?:json)?\s*|\s*```$/g, '').trim();
        const json = JSON.parse(limpo) as { resumo?: unknown; fatosCombinados?: unknown };
        if (typeof json.resumo !== 'string' || !json.resumo.trim()) return null;
        const fatos = Array.isArray(json.fatosCombinados)
          ? json.fatosCombinados.filter((f): f is string => typeof f === 'string' && f.trim().length > 0).slice(0, 10)
          : [];
        return {
          resumo: json.resumo.trim().slice(0, MAX_CHARS_RESUMO_MEMORIA),
          fatosCombinados: fatos
        };
      } catch {
        return null;
      }
    }
  };
}
