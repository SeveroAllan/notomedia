import assert from 'node:assert/strict';
import test from 'node:test';
import { CheckpointerHarness } from './checkpointer-harness.js';
import { executarVarreduraRetencao } from './varredura-retencao.js';

const T0 = new Date('2026-12-01T12:00:00Z');
const base = () => { const ck = new CheckpointerHarness(); ck.obterOuCriar('a'); ck.registrarTurnoUsuario('a', '5551'); ck.obterOuCriar('b'); ck.registrarTurnoUsuario('b', '5552'); return ck; };

test('apagar exige solicitado antes de confirmado, e so apaga depois do atraso', () => {
  const ck = base();
  assert.equal(ck.aplicarPedidoApagar('a', 'confirmado', T0), 'nada');
  assert.equal(ck.aplicarPedidoApagar('a', 'solicitado', T0), 'aguardando_confirmacao');
  assert.equal(executarVarreduraRetencao({ checkpointer: ck, retencaoDias: 7, telefonesComRetencao: [], agora: () => T0 }), 0);
  assert.equal(ck.aplicarPedidoApagar('a', 'confirmado', T0), 'agendado');
  assert.equal(executarVarreduraRetencao({ checkpointer: ck, retencaoDias: 7, telefonesComRetencao: [], agora: () => T0 }), 0);
  assert.equal(executarVarreduraRetencao({ checkpointer: ck, retencaoDias: 7, telefonesComRetencao: [], agora: () => new Date(T0.getTime() + 180_000) }), 1);
  assert.equal(ck.listarThreads().map(t => t.thread_id).join(), 'b');
});

test('retencao vence so para telefones listados; os demais ficam', () => {
  const ck = base();
  const dia8 = new Date(Date.now() + 8 * 86_400_000);
  assert.equal(executarVarreduraRetencao({ checkpointer: ck, retencaoDias: 7, telefonesComRetencao: [], agora: () => dia8 }), 0);
  assert.equal(executarVarreduraRetencao({ checkpointer: ck, retencaoDias: 7, telefonesComRetencao: ['5552'], agora: () => dia8 }), 1);
  assert.equal(ck.listarThreads().map(t => t.thread_id).join(), 'a');
  assert.equal(executarVarreduraRetencao({ checkpointer: ck, retencaoDias: 7, telefonesComRetencao: ['5552'], agora: () => new Date() }), 0);
});
