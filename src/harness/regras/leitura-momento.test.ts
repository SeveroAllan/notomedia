import assert from 'node:assert/strict';
import test from 'node:test';
import { LeituraMomentoSchema, normalizarLeituraMomento } from './leitura-momento.js';

test('normaliza tom e aceita so modos conhecidos', () => {
  assert.equal(normalizarLeituraMomento(null), null);
  const n = normalizarLeituraMomento({ modo: 'desabafo', tom: '  cansado   e  triste ' + 'x'.repeat(200), calar_ok: false });
  assert.equal(n!.tom!.length, 80);
  assert.equal(normalizarLeituraMomento({ modo: 'urgente', tom: '   ', calar_ok: true })!.tom, null);
  assert.equal(LeituraMomentoSchema.safeParse({ modo: 'qualquer' }).success, false);
  assert.equal(LeituraMomentoSchema.parse({ modo: 'resolver' }).calar_ok, false);
});
