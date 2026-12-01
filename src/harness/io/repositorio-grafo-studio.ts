/**
 * Persistência do layout visual editável do Studio (`nodes`, `edges`, posições,
 * nomes customizados e etapas adicionadas pelo usuário) junto com o histórico
 * dos motivos ("por quê?") de cada atualização.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { ARESTAS_HARNESS, NOS_HARNESS, idAresta } from '../regras/topologia-harness.js';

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

/** Grafo derivado da topologia real do harness (regras/topologia-harness.ts). */
export function criarGrafoPadraoStudio(): GrafoCustomizado {
  return {
    nodes: NOS_HARNESS.map(n => ({ id: n.id, label: n.label, x: n.x, y: n.y })),
    edges: ARESTAS_HARNESS.map(a => ({ id: idAresta(a), source: a.source, target: a.target, tipo: a.tipo }))
  };
}

/**
 * A estrutura (nós e arestas do harness) SEMPRE vem do código. O arquivo salvo só contribui com
 * posições (x,y) dos nós do código e com nós adicionados à mão (custom), sem arestas próprias.
 */
export function mesclarComTopologiaReal(salvo: GrafoCustomizado): GrafoCustomizado {
  const base = criarGrafoPadraoStudio();
  const salvos = new Map(salvo.nodes.map(n => [n.id, n]));
  const nodes = base.nodes.map(n => {
    const s = salvos.get(n.id);
    return s ? { ...n, x: s.x, y: s.y } : n;
  });
  const idsBase = new Set(base.nodes.map(n => n.id));
  const customs = salvo.nodes.filter(n => n.custom && !idsBase.has(n.id));
  return { nodes: [...nodes, ...customs], edges: base.edges };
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
      const grafo = mesclarComTopologiaReal(GrafoCustomizadoSchema.parse(bruto.grafo));
      const historico = z.array(AlteracaoGrafoSchema).parse(bruto.historico ?? []);
      return { grafo, historico };
    } catch {
      return { grafo: criarGrafoPadraoStudio(), historico: [] };
    }
  }

  /** Persiste só posições (x,y) dos nós do código: layout, não estrutura. Sem histórico. */
  salvarPosicoes(posicoes: Record<string, { x: number; y: number }>): void {
    const atual = this.carregar();
    const ids = new Set(NOS_HARNESS.map(n => n.id as string));
    const nodes = atual.grafo.nodes.map(n => {
      const p = posicoes[n.id];
      return p && ids.has(n.id) && Number.isFinite(p.x) && Number.isFinite(p.y) ? { ...n, x: Math.round(p.x), y: Math.round(p.y) } : n;
    });
    fs.mkdirSync(path.dirname(this.caminhoArquivo), { recursive: true });
    fs.writeFileSync(this.caminhoArquivo, JSON.stringify({ grafo: { ...atual.grafo, nodes }, historico: atual.historico }, null, 2), 'utf8');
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
