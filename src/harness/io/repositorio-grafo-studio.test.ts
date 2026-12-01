/**
 * Testes unitários da persistência do grafo editável do Studio e registro do
 * motivo ("por quê?") em cada atualização.
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { NOS_HARNESS } from '../regras/topologia-harness.js';
import { criarGrafoPadraoStudio, RepositorioGrafoStudio } from './repositorio-grafo-studio.js';

describe('repositorio-grafo-studio', () => {
  it('salva nova etapa, renomeação, alteração de linha e registra o motivo', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-grafo-'));
    const repo = new RepositorioGrafoStudio(path.join(tmpDir, 'grafo.json'));

    const inicial = repo.carregar();
    assert.equal(inicial.grafo.nodes.length, NOS_HARNESS.length);

    const modificado = criarGrafoPadraoStudio();
    modificado.nodes[2] = { ...modificado.nodes[2]!, label: 'cérebro' };
    modificado.nodes.push({ id: 'etapa-audio', label: 'triagem_audio', x: 260, y: 102, custom: true });
    modificado.edges.push({ id: 'e-custom-1', source: 'guardrails', target: 'etapa-audio', tipo: 'normal' });

    const salvo = repo.salvar(modificado, 'Preciso transcrever áudios antes do Planner');
    assert.ok(salvo.alteracao.resumo_mudancas.some(m => m.includes('triagem_audio')));
    assert.ok(salvo.alteracao.resumo_mudancas.some(m => m.includes('cérebro')));

    const recarregado = repo.carregar();
    // Estrutura vem do código: nó custom fica, aresta custom e renomeação de nó do harness não.
    assert.equal(recarregado.grafo.nodes.length, NOS_HARNESS.length + 1);
    assert.equal(recarregado.grafo.edges.length, criarGrafoPadraoStudio().edges.length);
    assert.equal(recarregado.historico[0]?.motivo, 'Preciso transcrever áudios antes do Planner');
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });
});
