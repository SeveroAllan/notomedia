import assert from 'node:assert/strict';
import test from 'node:test';
import { EntregaTextChatSchema } from './harness-schemas.js';
import { TIMEOUT_PORTA_SAIDA_MS, verificarFalaDeSaida } from './porta-saida-harness.js';

const base = { modeloTextChat: '@cf/openai/gpt-oss-20b', baloes: ['Oi'], contrato: EntregaTextChatSchema.parse({}), orientacao: null, memoria: [], mensagemUsuario: 'Oi', capacidades: { ofertas_ao_usuario: [], limite: 'x' } };

test('porta usa timeout curto e poucas tentativas no provedor', async () => {
  let visto: { timeoutMs?: number; tentativasMax?: number } = {};
  const modelo = { async gerarJson(req: any) { visto = { timeoutMs: req.timeoutMs, tentativasMax: req.tentativasMax }; return { dados: req.schema.parse({ decisoes: ['enviar'] }), tokensEntrada: 0, tokensSaida: 0 }; } };
  await verificarFalaDeSaida({ ...base, modelo } as any);
  assert.equal(visto.timeoutMs, TIMEOUT_PORTA_SAIDA_MS);
  assert.equal(visto.tentativasMax, 2);
});

test('estouro de tempo da porta é fail-closed: nenhum balão aprovado e erro explícito', async () => {
  const modelo = { async gerarJson() { throw new Error('The operation was aborted due to timeout'); } };
  const r = await verificarFalaDeSaida({ ...base, modelo } as any);
  assert.deepEqual(r.baloesAprovados, []);
  assert.ok(r.erro);
});
