/**
 * Testes unitários do leitor de arquivos reais (`.ts`/`.md`) por etapa do Studio.
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { lerArquivosDaEtapa } from './leitor-arquivos-etapa.js';

describe('leitor-arquivos-etapa', () => {
  it('retorna os arquivos .md e .ts reais correspondentes à etapa planner', () => {
    const arquivos = lerArquivosDaEtapa('planner');
    assert.ok(arquivos.length >= 2);
    assert.ok(arquivos.some(a => a.caminho_relativo === 'prompts/planner.md' && a.tipo === 'md'));
    assert.ok(arquivos.some(a => a.caminho_relativo === 'regras/harness-schemas.ts' && a.tipo === 'ts'));
  });

  it('retorna arquivos de fallback para etapa customizada desconhecida', () => {
    const arquivos = lerArquivosDaEtapa('etapa-custom-qualquer');
    assert.ok(arquivos.some(a => a.caminho_relativo === 'fluxos/executar-harness-fluxo.ts'));
  });
});
