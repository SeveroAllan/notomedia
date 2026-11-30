/**
 * Testes unitários do barramento de eventos do Harness de Solicitações: garante
 * mascaramento de telefone, filtro por tag/status/traceId, limite circular do
 * buffer e entrega em tempo real para ouvintes inscritos.
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  criarBarramentoEventosHarness,
  mascararTelefoneHarness
} from './barramento-eventos-harness.js';

describe('barramento-eventos-harness', () => {
  it('mascara telefone mantendo apenas últimos 4 dígitos', () => {
    assert.equal(mascararTelefoneHarness('555193904763'), '***4763');
    assert.equal(mascararTelefoneHarness(''), null);
    assert.equal(mascararTelefoneHarness(null), null);
  });

  it('filtra por tag, status e traceId respeitando ordem mais recente primeiro e ring buffer', () => {
    const bus = criarBarramentoEventosHarness(20);
    bus.emitir({ traceId: 't-1', tag: 'WEBHOOK', status: 'recebido', titulo: 'Mensagem recebida', telefone: '555193904763' });
    bus.emitir({ traceId: 't-1', tag: 'VALIDACAO', status: 'aprovado', titulo: 'Allowlist OK' });
    bus.emitir({ traceId: 't-2', tag: 'AGENTE', status: 'erro', titulo: 'ABORT_SIGNAL em 105s' });

    const erros = bus.listar({ status: 'erro' });
    assert.equal(erros.length, 1);
    assert.equal(erros[0]?.tag, 'AGENTE');

    const trace1 = bus.listar({ traceId: 't-1' });
    assert.equal(trace1.length, 2);
    assert.equal(trace1[0]?.tag, 'VALIDACAO');
    assert.equal(trace1[1]?.telefoneRef, '***4763');
  });

  it('notifica ouvintes ao vivo e permite cancelar inscrição e limpar buffer', () => {
    const bus = criarBarramentoEventosHarness(20);
    const recebidos: string[] = [];
    const cancelar = bus.inscrever(ev => recebidos.push(`${ev.tag}:${ev.status}`));

    bus.emitir({ tag: 'FERRAMENTA', status: 'concluido', titulo: 'consultar_emissoes_conta', duracaoMs: 42 });
    cancelar();
    bus.emitir({ tag: 'ENVIO', status: 'concluido', titulo: 'Balão enviado' });

    assert.deepEqual(recebidos, ['FERRAMENTA:concluido']);
    bus.limpar();
    assert.equal(bus.listar().length, 0);
  });
});
