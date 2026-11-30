/**
 * Testes unitários de `resolverConfiguracaoModelo`: garante 8192 tokens +
 * reasoning para OpenAI reasoning, 4096 tokens (sem flag OpenAI-only) para
 * modelos thinking de outros provedores e 1024 para modelos chat compactos.
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { resolverConfiguracaoModelo } from './resolver-max-tokens-modelo.js';

describe('resolver-max-tokens-modelo', () => {
  it('habilita reasoning OpenAI e 8192 tokens para gpt-6-luna direto', () => {
    const cfg = resolverConfiguracaoModelo('gpt-6-luna', false);
    assert.equal(cfg.usaReasoningOpenAi, true);
    assert.equal(cfg.modeloUsaThinking, true);
    assert.equal(cfg.maxTokens, 8192);
  });

  it('usa 4096 tokens sem flag reasoning OpenAI-only para modelos thinking via Chat Completions', () => {
    const nemotron = resolverConfiguracaoModelo('nvidia/nemotron-3.5-super-vl-120b-a12b', true);
    assert.equal(nemotron.usaReasoningOpenAi, false);
    assert.equal(nemotron.modeloUsaThinking, true);
    assert.equal(nemotron.maxTokens, 4096);

    const bolt = resolverConfiguracaoModelo('nvidia/nemotron-3.5-bolt-e4b', true);
    assert.equal(bolt.maxTokens, 4096);

    const gptOss = resolverConfiguracaoModelo('openai/gpt-oss-120b', true);
    assert.equal(gptOss.usaReasoningOpenAi, false);
    assert.equal(gptOss.modeloUsaThinking, true);
    assert.equal(gptOss.maxTokens, 8192);
  });

  it('mantém 1024 tokens para modelos chat tradicionais sem thinking', () => {
    const cfg = resolverConfiguracaoModelo('gpt-4o-mini', false);
    assert.equal(cfg.usaReasoningOpenAi, false);
    assert.equal(cfg.modeloUsaThinking, false);
    assert.equal(cfg.maxTokens, 1024);
  });
});
