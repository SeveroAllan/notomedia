import assert from 'node:assert/strict';
import test from 'node:test';
import { RespostaContinuidadeSchema, RespostaFinalSchema } from './harness-schemas.js';

test('continuidade: nada_novo_a_dizer exige zero balões; sem ele exige ao menos um', () => {
  assert.ok(RespostaContinuidadeSchema.safeParse({ nada_novo_a_dizer: true, baloes_whatsapp: [], idempotency_key: 'k' }).success);
  assert.equal(RespostaContinuidadeSchema.safeParse({ nada_novo_a_dizer: true, baloes_whatsapp: [{ texto: 'oi' }], idempotency_key: 'k' }).success, false);
  assert.equal(RespostaContinuidadeSchema.safeParse({ baloes_whatsapp: [], idempotency_key: 'k' }).success, false);
  assert.ok(RespostaContinuidadeSchema.safeParse({ baloes_whatsapp: [{ texto: 'oi' }], idempotency_key: 'k' }).success);
});

test('resposta direta e abertura continuam exigindo ao menos um balão (sem opção de silêncio)', () => {
  assert.equal(RespostaFinalSchema.safeParse({ baloes_whatsapp: [], aguardando_confirmacao_hitl: false, idempotency_key: 'k' }).success, false);
});
