import assert from 'node:assert/strict';
import test from 'node:test';
import { criarEnvioSeguimentoTravado } from './envio-seguimento-travado.js';

const seg = { id: 'sg-1', motivo: 'x' } as never;
test('envia so para o destino fixo, com idempotencia por seguimento', async () => {
  const env: Array<{ telefone: string; idempotencyKey: string }> = [];
  const canal = { enviarTexto: async (a: { telefone: string; idempotencyKey: string }) => { env.push(a); return { ok: true }; } } as never;
  const f = criarEnvioSeguimentoTravado({ canal, destinoFixo: '+55 51 99352-7271', compor: async () => 'oi' })!;
  assert.equal(await f(seg, 'qualquer-thread'), true);
  assert.deepEqual(env.map(e => [e.telefone, e.idempotencyKey]), [['5551993527271', 'seguimento:sg-1']]);
});
test('destino invalido ou vazio nao cria funcao de envio; texto vazio nao envia', async () => {
  const canal = { enviarTexto: async () => { throw new Error('nao deveria'); } } as never;
  assert.equal(criarEnvioSeguimentoTravado({ canal, destinoFixo: '', compor: async () => 'x' }), null);
  assert.equal(criarEnvioSeguimentoTravado({ canal, destinoFixo: '123', compor: async () => 'x' }), null);
  assert.equal(await criarEnvioSeguimentoTravado({ canal, destinoFixo: '5551993527271', compor: async () => '  ' })!(seg, 't'), false);
});
