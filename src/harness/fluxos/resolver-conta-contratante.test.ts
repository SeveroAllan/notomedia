import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { CheckpointerHarness } from '../io/checkpointer-harness.js';
import { criarContaEmMemoria } from '../io/porta-conta-harness.js';
import type { TurnoEntrada } from '../regras/harness-schemas.js';
import { resolverContaContratante, type DependenciasExecutarHarness } from './executar-harness-fluxo.js';

const turno = (texto: string): TurnoEntrada => ({ thread_id: 't:5551', tenant_id: 't', remetente_whatsapp: '5551', mensagens_acumuladas: [], texto_consolidado: texto });

describe('resolverContaContratante', () => {
  it('pergunta no primeiro turno, cria só no "sim" seguinte, e não cria sem pergunta', async () => {
    const porta = criarContaEmMemoria();
    const deps = { checkpointer: new CheckpointerHarness(), contaHarness: porta } as unknown as DependenciasExecutarHarness;
    const rodar = (texto: string, classificacao: 'contratacao' | 'saudacao_ou_confirmacao') =>
      resolverContaContratante({ deps, threadId: 't:5551', turno: turno(texto), classificacao });

    assert.equal(await rodar('sim', 'saudacao_ou_confirmacao'), null);
    assert.equal(await porta.buscarPorTelefone('5551'), null);
    assert.equal(await rodar('quero contratar', 'contratacao'), 'perguntar_confirmacao');
    assert.equal(await porta.buscarPorTelefone('5551'), null);
    assert.equal(await rodar('sim, pode', 'saudacao_ou_confirmacao'), 'criada');
    assert.notEqual(await porta.buscarPorTelefone('5551'), null);
    assert.equal(await rodar('sim', 'saudacao_ou_confirmacao'), null);
  });
  it('resposta que não confirma cancela a pergunta pendente', async () => {
    const porta = criarContaEmMemoria();
    const deps = { checkpointer: new CheckpointerHarness(), contaHarness: porta } as unknown as DependenciasExecutarHarness;
    await resolverContaContratante({ deps, threadId: 't:5551', turno: turno('quero contratar'), classificacao: 'contratacao' });
    await resolverContaContratante({ deps, threadId: 't:5551', turno: turno('não, depois'), classificacao: 'saudacao_ou_confirmacao' });
    assert.equal(await resolverContaContratante({ deps, threadId: 't:5551', turno: turno('sim'), classificacao: 'saudacao_ou_confirmacao' }), null);
    assert.equal(await porta.buscarPorTelefone('5551'), null);
  });
});
