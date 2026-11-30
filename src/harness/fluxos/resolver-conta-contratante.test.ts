import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { CheckpointerHarness } from '../io/checkpointer-harness.js';
import { criarContaEmMemoria } from '../io/porta-conta-harness.js';
import { InterpretacaoTurnoSchema, type TurnoEntrada } from '../regras/harness-schemas.js';
import { resolverContaContratante, type DependenciasExecutarHarness } from './executar-harness-fluxo.js';

const turno = (texto: string): TurnoEntrada => ({ thread_id: 't:5551', tenant_id: 't', remetente_whatsapp: '5551', mensagens_acumuladas: [{message_id:'m',timestamp:'2026-11-30T22:00:00Z',texto,tipo:'texto'}], texto_consolidado: texto });

describe('resolverContaContratante', () => {
  it('pergunta no primeiro turno, cria só no "sim" seguinte, e não cria sem pergunta', async () => {
    const porta = criarContaEmMemoria();
    const deps = { checkpointer: new CheckpointerHarness(), contaHarness: porta } as unknown as DependenciasExecutarHarness;
    const rodar = (texto: string, classificacao: 'contratacao' | 'saudacao_ou_confirmacao', confirmacao: 'nenhuma' | 'confirmada' = 'nenhuma') =>
      resolverContaContratante({ deps, threadId: 't:5551', turno: turno(texto), classificacao, interpretacao: InterpretacaoTurnoSchema.parse({confirmacao_conta:confirmacao,mensagens_confirmacao_ids:['m']}) });

    assert.equal(await rodar('sim', 'saudacao_ou_confirmacao'), null);
    assert.equal(await porta.buscarPorTelefone('5551'), null);
    assert.equal(await rodar('quero contratar', 'contratacao'), 'perguntar_confirmacao');
    assert.equal(await porta.buscarPorTelefone('5551'), null);
    assert.equal(await rodar('sim, pode', 'saudacao_ou_confirmacao', 'confirmada'), 'criada');
    assert.notEqual(await porta.buscarPorTelefone('5551'), null);
    assert.equal(await rodar('sim', 'saudacao_ou_confirmacao'), null);
  });
  it('resposta que não confirma cancela a pergunta pendente', async () => {
    const porta = criarContaEmMemoria();
    const deps = { checkpointer: new CheckpointerHarness(), contaHarness: porta } as unknown as DependenciasExecutarHarness;
    await resolverContaContratante({ deps, threadId: 't:5551', turno: turno('quero contratar'), classificacao: 'contratacao' });
    await resolverContaContratante({ deps, threadId: 't:5551', turno: turno('não, depois'), classificacao: 'saudacao_ou_confirmacao', interpretacao: InterpretacaoTurnoSchema.parse({confirmacao_conta:'recusada'}) });
    assert.equal(await resolverContaContratante({ deps, threadId: 't:5551', turno: turno('sim'), classificacao: 'saudacao_ou_confirmacao' }), null);
    assert.equal(await porta.buscarPorTelefone('5551'), null);
  });
});
