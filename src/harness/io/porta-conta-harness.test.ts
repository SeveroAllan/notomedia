import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { criarContaEmMemoria } from './porta-conta-harness.js';

describe('PortaContaHarness em memória', () => {
  it('cria uma vez por telefone (idempotente) e busca depois', async () => {
    const porta = criarContaEmMemoria();
    assert.equal(await porta.buscarPorTelefone('5551'), null);
    const a = await porta.criarContaParaContratante({ telefone: '5551' });
    const b = await porta.criarContaParaContratante({ telefone: '5551' });
    assert.equal(a.criada, true);
    assert.equal(b.criada, false);
    assert.equal(a.medicoId, b.medicoId);
    assert.deepEqual(await porta.buscarPorTelefone('5551'), { usuarioId: a.usuarioId, medicoId: a.medicoId });
  });
});
