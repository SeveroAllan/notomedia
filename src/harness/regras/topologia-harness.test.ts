/**
 * Trava contra grafo desatualizado: a topologia é a fonte única do Studio e precisa bater com o que o
 * código realmente emite. Lint estrutural sobre o código-fonte (ids de nó), não julgamento de sentido.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it } from 'node:test';
import { ARESTAS_HARNESS, NOS_HARNESS, idAresta } from './topologia-harness.js';
import { construirNosStudio } from './construir-estado-studio.js';
import { RepositorioGrafoStudio, criarGrafoPadraoStudio } from '../io/repositorio-grafo-studio.js';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function fontes(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(e => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return e.name === 'avaliacao' ? [] : fontes(p);
    return e.name.endsWith('.ts') && !e.name.endsWith('.test.ts') ? [p] : [];
  });
}
const CODIGO = fontes(RAIZ).filter(p => !p.endsWith('topologia-harness.ts')).map(p => ({ p, s: fs.readFileSync(p, 'utf8') }));
const IDS = new Set<string>(NOS_HARNESS.map(n => n.id));

describe('topologia do harness (fonte única do grafo)', () => {
  it('ids de nó únicos e arestas só entre nós existentes, sem duplicata', () => {
    assert.equal(IDS.size, NOS_HARNESS.length);
    const vistas = new Set<string>();
    for (const a of ARESTAS_HARNESS) {
      assert.ok(IDS.has(a.source) && IDS.has(a.target), `aresta ${idAresta(a)} aponta para nó inexistente`);
      assert.ok(!vistas.has(idAresta(a)), `aresta duplicada ${idAresta(a)}`);
      vistas.add(idAresta(a));
    }
  });

  it('todo nó é alcançável a partir de start', () => {
    const vistos = new Set<string>(['start']);
    const fila = ['start'];
    while (fila.length) {
      const atual = fila.shift()!;
      for (const a of ARESTAS_HARNESS) if (a.source === atual && !vistos.has(a.target)) { vistos.add(a.target); fila.push(a.target); }
    }
    assert.deepEqual([...IDS].filter(id => !vistos.has(id)), []);
  });

  it('todo node_id que o código grava existe na topologia', () => {
    const usados = new Set<string>();
    for (const { s } of CODIGO) for (const m of s.matchAll(/node_id:\s*'([a-z_]+)'/g)) usados.add(m[1]!);
    assert.deepEqual([...usados].filter(id => !IDS.has(id)), [], 'node_id emitido pelo código mas ausente de topologia-harness.ts');
  });

  it("nó 'etapa' tem emissão real de node_id; nó 'status' tem status visual real no fluxo", () => {
    const todo = CODIGO.map(c => c.s).join('\n');
    const fluxo = CODIGO.find(c => c.p.endsWith('executar-harness-fluxo.ts'))!.s;
    for (const n of NOS_HARNESS) {
      if (n.emissao === 'etapa') assert.ok(todo.includes(`node_id: '${n.id}'`), `nó ${n.id} nunca é emitido como etapa`);
      else assert.ok(new RegExp(`\\b${n.id}:\\s*'(done|running|interrupted|skipped|idle|error|retry)'`).test(fluxo), `nó ${n.id} nunca recebe status no fluxo`);
    }
  });

  it('status por nó do Studio e arestas do painel derivam da topologia', () => {
    const nos = construirNosStudio({ statusPorNo: {} });
    assert.deepEqual(nos.map(n => n.id), NOS_HARNESS.map(n => n.id));
    const porta = nos.find(n => n.id === 'porta_saida')!;
    assert.deepEqual(porta.source_ids, ['text_chat']);
    assert.deepEqual([...porta.target_ids].sort(), ['end', 'pendente', 'text_chat']);
  });

  it('grafo servido vem do código: arquivo salvo só contribui com posições e nós custom', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'grafo-'));
    const arq = path.join(dir, 'g.json');
    const velho = { grafo: { nodes: [{ id: 'planner', label: 'RENOMEADO', x: 7, y: 9 }, { id: 'antigo', label: 'antigo', x: 1, y: 1 }, { id: 'nota', label: 'nota', x: 5, y: 5, custom: true }], edges: [{ id: 'e-x', source: 'planner', target: 'antigo', tipo: 'normal' }] }, historico: [] };
    fs.writeFileSync(arq, JSON.stringify(velho));
    const { grafo } = new RepositorioGrafoStudio(arq).carregar();
    const padrao = criarGrafoPadraoStudio();
    assert.deepEqual(grafo.edges, padrao.edges);
    assert.ok(!grafo.nodes.some(n => n.id === 'antigo'));
    const planner = grafo.nodes.find(n => n.id === 'planner')!;
    assert.equal(planner.label, 'planner');
    assert.equal(planner.x, 7);
    assert.ok(grafo.nodes.some(n => n.id === 'nota' && n.custom));
    assert.ok(NOS_HARNESS.every(n => grafo.nodes.some(g => g.id === n.id)));
  });
});
