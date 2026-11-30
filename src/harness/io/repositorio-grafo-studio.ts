/**
 * Persistência do layout visual editável do Studio (`nodes`, `edges`, posições,
 * nomes customizados e etapas adicionadas pelo usuário) junto com o histórico
 * dos motivos ("por quê?") de cada atualização.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';

export const NoGrafoCustomizadoSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  x: z.number(),
  y: z.number(),
  custom: z.boolean().optional()
});

export const ArestaGrafoCustomizadaSchema = z.object({
  id: z.string().min(1),
  source: z.string().min(1),
  target: z.string().min(1),
  tipo: z.enum(['normal', 'retry']).default('normal')
});

export const GrafoCustomizadoSchema = z.object({
  nodes: z.array(NoGrafoCustomizadoSchema).min(1),
  edges: z.array(ArestaGrafoCustomizadaSchema)
});

export const AlteracaoGrafoSchema = z.object({
  id: z.string().min(1),
  timestamp: z.string().min(1),
  motivo: z.string().min(1),
  resumo_mudancas: z.array(z.string())
});

export type NoGrafoCustomizado = z.infer<typeof NoGrafoCustomizadoSchema>;
export type ArestaGrafoCustomizada = z.infer<typeof ArestaGrafoCustomizadaSchema>;
export type GrafoCustomizado = z.infer<typeof GrafoCustomizadoSchema>;
export type AlteracaoGrafo = z.infer<typeof AlteracaoGrafoSchema>;

export function criarGrafoPadraoStudio(): GrafoCustomizado {
  return {
    nodes: [
      { id: 'start', label: 'start', x: 95, y: 20 },
      { id: 'guardrails', label: 'guardrails', x: 95, y: 90 },
      { id: 'planner', label: 'planner', x: 95, y: 160 },
      { id: 'harness', label: 'harness', x: 95, y: 230 },
      { id: 'subagent', label: 'subagent', x: 95, y: 300 },
      { id: 'validador', label: 'validador', x: 95, y: 370 },
      { id: 'text_chat', label: 'text_chat', x: 95, y: 440 },
      { id: 'end', label: 'end', x: 95, y: 510 }
    ],
    edges: [
      { id: 'e-start-guardrails', source: 'start', target: 'guardrails', tipo: 'normal' },
      { id: 'e-guardrails-planner', source: 'guardrails', target: 'planner', tipo: 'normal' },
      { id: 'e-planner-harness', source: 'planner', target: 'harness', tipo: 'normal' },
      { id: 'e-harness-subagent', source: 'harness', target: 'subagent', tipo: 'normal' },
      { id: 'e-subagent-validador', source: 'subagent', target: 'validador', tipo: 'normal' },
      { id: 'e-validador-subagent', source: 'validador', target: 'subagent', tipo: 'retry' },
      { id: 'e-validador-planner', source: 'validador', target: 'planner', tipo: 'normal' },
      { id: 'e-planner-text_chat', source: 'planner', target: 'text_chat', tipo: 'normal' },
      { id: 'e-text_chat-end', source: 'text_chat', target: 'end', tipo: 'normal' }
    ]
  };
}

export function resumirMudancasGrafo(anterior: GrafoCustomizado, novo: GrafoCustomizado): string[] {
  const resumo: string[] = [];
  const antigosPorId = new Map(anterior.nodes.map(n => [n.id, n]));
  const novosPorId = new Map(novo.nodes.map(n => [n.id, n]));

  for (const no of novo.nodes) {
    const prev = antigosPorId.get(no.id);
    if (!prev) {
      resumo.push(`+ Etapa "${no.label}" (${no.id})`);
      continue;
    }
    if (prev.label !== no.label) {
      resumo.push(`Renomeado "${prev.label}" -> "${no.label}"`);
    }
  }
  for (const no of anterior.nodes) {
    if (!novosPorId.has(no.id)) resumo.push(`- Removida etapa "${no.label}"`);
  }

  const edgesAntes = new Set(anterior.edges.map(e => `${e.source}->${e.target}:${e.tipo}`));
  const edgesDepois = new Set(novo.edges.map(e => `${e.source}->${e.target}:${e.tipo}`));
  for (const e of edgesDepois) {
    if (!edgesAntes.has(e)) resumo.push(`+ Linha ${e}`);
  }
  for (const e of edgesAntes) {
    if (!edgesDepois.has(e)) resumo.push(`- Linha ${e}`);
  }
  if (resumo.length === 0) resumo.push('Ajuste de posições no canvas');
  return resumo;
}

export class RepositorioGrafoStudio {
  private readonly caminhoArquivo: string;

  constructor(caminhoArquivo?: string) {
    const dir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'studio');
    this.caminhoArquivo = caminhoArquivo ?? path.join(dir, 'grafo-customizado.json');
  }

  carregar(): { grafo: GrafoCustomizado; historico: AlteracaoGrafo[] } {
    if (!fs.existsSync(this.caminhoArquivo)) {
      return { grafo: criarGrafoPadraoStudio(), historico: [] };
    }
    try {
      const bruto = JSON.parse(fs.readFileSync(this.caminhoArquivo, 'utf8')) as {
        grafo?: unknown;
        historico?: unknown;
      };
      const grafo = GrafoCustomizadoSchema.parse(bruto.grafo);
      const historico = z.array(AlteracaoGrafoSchema).parse(bruto.historico ?? []);
      return { grafo, historico };
    } catch {
      return { grafo: criarGrafoPadraoStudio(), historico: [] };
    }
  }

  salvar(grafoNovo: GrafoCustomizado, motivo: string): {
    grafo: GrafoCustomizado;
    historico: AlteracaoGrafo[];
    alteracao: AlteracaoGrafo;
  } {
    const atual = this.carregar();
    const grafoValidado = GrafoCustomizadoSchema.parse(grafoNovo);
    const resumo = resumirMudancasGrafo(atual.grafo, grafoValidado);
    const alteracao: AlteracaoGrafo = {
      id: `alt-${Date.now()}`,
      timestamp: new Date().toISOString(),
      motivo: motivo.trim(),
      resumo_mudancas: resumo
    };
    const historico = [alteracao, ...atual.historico].slice(0, 50);
    fs.mkdirSync(path.dirname(this.caminhoArquivo), { recursive: true });
    fs.writeFileSync(
      this.caminhoArquivo,
      JSON.stringify({ grafo: grafoValidado, historico }, null, 2),
      'utf8'
    );
    return { grafo: grafoValidado, historico, alteracao };
  }
}
