/**
 * Pedidos de mudança do grafo do Studio. O usuário edita o grafo no Studio (rascunho), registra
 * por que e o que significa cada mudança, e "Atualizar" cria um pedido em arquivos (.json + .md).
 * O pedido NÃO muda o harness: quem aplica no código é o agente, a partir dos motivos, em commit
 * próprio na branch feat/noto-harness-studio-standalone (nunca main). O servidor não faz git.
 *
 * Locais: `.dev-local-dados/pedidos-grafo/` (pedidos novos, fora do git) e `docs/studio/pedidos/`
 * (pedidos commitados no repo, com `aplicado_em` quando já viraram código; este tem precedência).
 */

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { ARESTAS_HARNESS, NOS_HARNESS } from '../regras/topologia-harness.js';

export const BRANCH_DESTINO_PEDIDOS = 'feat/noto-harness-studio-standalone';

const Texto = z.string().trim().min(3).max(1500);
const Id = z.string().trim().min(1).max(120);
const Comum = { porque: Texto, significa: Texto, em: z.string().trim().min(1).max(40) };

export const MudancaGrafoSchema = z.discriminatedUnion('tipo', [
  z.object({ tipo: z.literal('tag_adicionada'), id: Id, label: Id, ...Comum }),
  z.object({ tipo: z.literal('tag_removida'), id: Id, label: Id, ...Comum }),
  z.object({ tipo: z.literal('tag_renomeada'), id: Id, de: Id, para: Id, ...Comum }),
  z.object({ tipo: z.literal('linha_adicionada'), source: Id, target: Id, ...Comum }),
  z.object({ tipo: z.literal('linha_removida'), source: Id, target: Id, ...Comum }),
  z.object({
    tipo: z.literal('linha_movida'),
    de: z.object({ source: Id, target: Id }),
    para: z.object({ source: Id, target: Id }),
    ...Comum
  })
]);
export type MudancaGrafo = z.infer<typeof MudancaGrafoSchema>;

export const PedidoEntradaSchema = z.object({
  mudancas: z.array(MudancaGrafoSchema).min(1).max(100)
});

export interface PedidoGrafo {
  readonly id: string;
  readonly criado_em: string;
  readonly branch_destino: string;
  readonly base_commit: string | null;
  readonly mudancas: readonly MudancaGrafo[];
  readonly topologia_proposta: { nos: string[]; arestas: string[] };
  readonly avisos: readonly string[];
  readonly status: 'aberto' | 'aplicado';
  readonly aplicado_em?: string;
}

const chaveAresta = (s: string, t: string) => `${s}->${t}`;

/** Simula as mudanças sobre a topologia real. Divergências viram avisos, não erro (rascunho pode estar velho). */
export function simularMudancas(mudancas: readonly MudancaGrafo[]): { nos: string[]; arestas: string[]; avisos: string[] } {
  const nos = new Set<string>(NOS_HARNESS.map(n => n.id));
  const arestas = new Set<string>(ARESTAS_HARNESS.map(a => chaveAresta(a.source, a.target)));
  const avisos: string[] = [];
  mudancas.forEach((m, i) => {
    const n = i + 1;
    if (m.tipo === 'tag_adicionada') {
      if (nos.has(m.id)) avisos.push(`#${n} tag ${m.id} já existe no código.`);
      nos.add(m.id);
    } else if (m.tipo === 'tag_removida') {
      if (!nos.has(m.id)) avisos.push(`#${n} tag ${m.id} não existe no código atual.`);
      nos.delete(m.id);
      for (const a of [...arestas]) { const [s, t] = a.split('->'); if (s === m.id || t === m.id) arestas.delete(a); }
    } else if (m.tipo === 'tag_renomeada') {
      if (!nos.has(m.id)) avisos.push(`#${n} tag ${m.id} não existe no código atual.`);
    } else if (m.tipo === 'linha_adicionada') {
      if (!nos.has(m.source) || !nos.has(m.target)) avisos.push(`#${n} linha ${m.source}->${m.target} usa tag inexistente.`);
      if (arestas.has(chaveAresta(m.source, m.target))) avisos.push(`#${n} linha ${m.source}->${m.target} já existe.`);
      arestas.add(chaveAresta(m.source, m.target));
    } else if (m.tipo === 'linha_removida') {
      if (!arestas.has(chaveAresta(m.source, m.target))) avisos.push(`#${n} linha ${m.source}->${m.target} não existe no código atual.`);
      arestas.delete(chaveAresta(m.source, m.target));
    } else {
      if (!arestas.has(chaveAresta(m.de.source, m.de.target))) avisos.push(`#${n} linha ${m.de.source}->${m.de.target} não existe no código atual.`);
      arestas.delete(chaveAresta(m.de.source, m.de.target));
      if (!nos.has(m.para.source) || !nos.has(m.para.target)) avisos.push(`#${n} nova ligação ${m.para.source}->${m.para.target} usa tag inexistente.`);
      arestas.add(chaveAresta(m.para.source, m.para.target));
    }
  });
  return { nos: [...nos].sort(), arestas: [...arestas].sort(), avisos };
}

export function descreverMudanca(m: MudancaGrafo): string {
  switch (m.tipo) {
    case 'tag_adicionada': return `Adicionar tag "${m.label}" (${m.id})`;
    case 'tag_removida': return `Remover tag "${m.label}" (${m.id}) e as linhas ligadas a ela`;
    case 'tag_renomeada': return `Renomear tag ${m.id}: "${m.de}" -> "${m.para}"`;
    case 'linha_adicionada': return `Adicionar linha ${m.source} -> ${m.target}`;
    case 'linha_removida': return `Remover linha ${m.source} -> ${m.target}`;
    case 'linha_movida': return `Mover linha ${m.de.source} -> ${m.de.target} para ${m.para.source} -> ${m.para.target}`;
  }
}

export function renderizarPedidoMd(p: PedidoGrafo): string {
  const linhas = [
    `# Pedido de mudança do grafo ${p.id}`,
    '',
    `- Criado em: ${p.criado_em}`,
    `- Branch de destino: ${p.branch_destino} (nunca main)`,
    `- Commit base: ${p.base_commit ?? 'desconhecido'}`,
    `- Status: ${p.status}${p.aplicado_em ? ` (aplicado em ${p.aplicado_em})` : ''}`,
    '',
    '## Mudanças, com o motivo escrito pelo autor',
    ''
  ];
  p.mudancas.forEach((m, i) => {
    linhas.push(`### ${i + 1}. ${descreverMudanca(m)}`, '', `- Por que: ${m.porque}`, `- O que significa: ${m.significa}`, `- Registrada em: ${m.em}`, '');
  });
  if (p.avisos.length > 0) linhas.push('## Avisos (rascunho diferente do código atual)', '', ...p.avisos.map(a => `- ${a}`), '');
  linhas.push('## Topologia proposta', '', `- Tags: ${p.topologia_proposta.nos.join(', ')}`, `- Linhas: ${p.topologia_proposta.arestas.join(', ')}`, '');
  return linhas.join('\n');
}

export interface ResumoPedido { id: string; criado_em: string; n_mudancas: number; status: 'aberto' | 'aplicado'; aplicado_em?: string; origem: 'local' | 'repo' }

export class RepositorioPedidosGrafo {
  constructor(
    private readonly dirLocal: string = path.resolve('.dev-local-dados', 'pedidos-grafo'),
    private readonly dirRepo: string = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'docs', 'studio', 'pedidos'),
    private readonly baseCommit: () => string | null = () => {
      try {
        return execFileSync('git', ['rev-parse', 'HEAD'], { cwd: path.dirname(fileURLToPath(import.meta.url)), encoding: 'utf8', timeout: 3000 }).trim();
      } catch { return null; }
    }
  ) {}

  criar(entrada: unknown, agora: Date = new Date()): PedidoGrafo {
    const { mudancas } = PedidoEntradaSchema.parse(entrada);
    const sim = simularMudancas(mudancas);
    const pad = (n: number) => String(n).padStart(2, '0');
    const base = `${agora.getFullYear()}-${pad(agora.getMonth() + 1)}-${pad(agora.getDate())}-${pad(agora.getHours())}${pad(agora.getMinutes())}${pad(agora.getSeconds())}`;
    let id = base;
    for (let i = 2; fs.existsSync(path.join(this.dirLocal, `${id}.json`)); i += 1) id = `${base}-${i}`;
    const pedido: PedidoGrafo = {
      id, criado_em: agora.toISOString(), branch_destino: BRANCH_DESTINO_PEDIDOS, base_commit: this.baseCommit(),
      mudancas, topologia_proposta: { nos: sim.nos, arestas: sim.arestas }, avisos: sim.avisos, status: 'aberto'
    };
    fs.mkdirSync(this.dirLocal, { recursive: true });
    fs.writeFileSync(path.join(this.dirLocal, `${id}.json`), JSON.stringify(pedido, null, 2), 'utf8');
    fs.writeFileSync(path.join(this.dirLocal, `${id}.md`), renderizarPedidoMd(pedido), 'utf8');
    return pedido;
  }

  private ler(dir: string, id: string): PedidoGrafo | null {
    if (!/^[0-9]{4}-[0-9]{2}-[0-9]{2}-[0-9]{6}(-[0-9]+)?$/.test(id)) return null;
    const arq = path.join(dir, `${id}.json`);
    if (!fs.existsSync(arq)) return null;
    try { return JSON.parse(fs.readFileSync(arq, 'utf8')) as PedidoGrafo; } catch { return null; }
  }

  obter(id: string): { pedido: PedidoGrafo; origem: 'local' | 'repo' } | null {
    const r = this.ler(this.dirRepo, id);
    if (r) return { pedido: r, origem: 'repo' };
    const l = this.ler(this.dirLocal, id);
    return l ? { pedido: l, origem: 'local' } : null;
  }

  listar(): ResumoPedido[] {
    const vistos = new Map<string, ResumoPedido>();
    for (const [dir, origem] of [[this.dirLocal, 'local'], [this.dirRepo, 'repo']] as const) {
      if (!fs.existsSync(dir)) continue;
      for (const f of fs.readdirSync(dir)) {
        if (!f.endsWith('.json')) continue;
        const p = this.ler(dir, f.slice(0, -5));
        if (!p) continue;
        vistos.set(p.id, { id: p.id, criado_em: p.criado_em, n_mudancas: p.mudancas.length, status: p.status, aplicado_em: p.aplicado_em, origem });
      }
    }
    return [...vistos.values()].sort((a, b) => b.id.localeCompare(a.id)).slice(0, 30);
  }
}
