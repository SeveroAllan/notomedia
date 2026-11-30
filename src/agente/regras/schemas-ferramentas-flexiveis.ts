/**
 * Schemas Zod compatíveis simultaneamente com Structured Outputs (`strict: true`
 * na OpenAI) e com parsers de tool-calling de provedores Chat Completions (como
 * NVIDIA NIM, que podem serializar booleanos como `"True"`/`"False"` ou datas
 * ISO completas `YYYY-MM-DDTHH:mm:ssZ`).
 */

import { z } from 'zod';

export const SchemaBooleanoFlexivel = z
  .union([z.boolean(), z.enum(['true', 'false', 'True', 'False'])])
  .nullable();

/**
 * Groq e OpenAI rejeitam `anyOf` misto (`boolean | enum`) na validação estrita
 * de schemas JSON. Em provedores fora da NVIDIA NIM, usa `z.boolean().nullable()`.
 */
export function schemaBooleanoTool(): typeof SchemaBooleanoFlexivel {
  const baseUrl = process.env['NOTO_LLM_BASE_URL'] ?? '';
  if (/nvidia\.com/i.test(baseUrl)) return SchemaBooleanoFlexivel;
  return z.boolean().nullable() as unknown as typeof SchemaBooleanoFlexivel;
}

/**
 * Groq rejeita `z.object({})` porque Zod v4 emite `required: []` sem
 * `properties`. Na Groq, inclui um campo opcional anulável para satisfazer o
 * validador JSON Schema mantendo `{}` nos demais provedores e testes.
 */
export function schemaObjetoVazioTool() {
  const baseUrl = process.env['NOTO_LLM_BASE_URL'] ?? '';
  if (/groq\.com/i.test(baseUrl)) {
    return z.object({ motivo: z.string().nullable() });
  }
  return z.object({});
}

export function lerBooleanoFlexivel(
  valor: boolean | 'true' | 'false' | 'True' | 'False' | null | undefined
): boolean {
  return valor === true || valor === 'true' || valor === 'True';
}

export function extrairDataIsoCurta(valor: string | null | undefined): string | null {
  if (!valor) return null;
  const m = /^(\d{4}-\d{2}-\d{2})/.exec(valor.trim());
  return m?.[1] ?? null;
}

export function limparCercaJsonMarkdown(texto: string): string {
  const limpo = texto.trim();
  const bloco = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(limpo);
  if (bloco?.[1]) return bloco[1].trim();
  const inicio = limpo.indexOf('{');
  const fim = limpo.lastIndexOf('}');
  if (inicio >= 0 && fim > inicio) return limpo.slice(inicio, fim + 1);
  return limpo;
}
