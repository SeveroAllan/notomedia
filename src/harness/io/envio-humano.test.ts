import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { criarEnvioHumano, duracaoDigitandoMs } from './envio-humano.js';
import type { PortaCanalEvolution } from './adaptador-evolution-docker.js';

function canalGravando(eventos: string[], falharSinais = false): PortaCanalEvolution {
  return {
    async marcarComoLido() { eventos.push('lido'); if (falharSinais) throw new Error('x'); },
    async sinalizarDigitando({ duracaoMs }) { eventos.push(`digitando:${duracaoMs}`); if (falharSinais) throw new Error('x'); },
    async enviarTexto({ texto }) { eventos.push(`envio:${texto}`); return { ok: true }; },
    async enviarMidiaBase64() { return { ok: true }; }
  };
}

describe('envio humano', () => {
  it('duração proporcional ao texto, com mínimo e máximo', () => {
    assert.equal(duracaoDigitandoMs('Oi'), 1_200);
    assert.equal(duracaoDigitandoMs('a'.repeat(100)), 4_500);
    assert.equal(duracaoDigitandoMs('a'.repeat(1000)), 10_000);
  });

  it('marca lido uma vez, mostra digitando, espera e só então envia', async () => {
    const eventos: string[] = [];
    const envio = criarEnvioHumano({
      canal: canalGravando(eventos), telefone: '5551', messageIdsRecebidos: ['m1'],
      esperar: async ms => { eventos.push(`espera:${ms}`); }
    });
    await envio.enviar({ texto: 'Oi!', idempotencyKey: 'k1' });
    await envio.enviar({ texto: 'Pronto', idempotencyKey: 'k2' });
    assert.deepEqual(eventos, ['lido', 'digitando:1200', 'espera:1200', 'envio:Oi!', 'digitando:1200', 'espera:1200', 'envio:Pronto']);
  });

  it('falha nos sinais não impede o envio', async () => {
    const eventos: string[] = [];
    const envio = criarEnvioHumano({ canal: canalGravando(eventos, true), telefone: '5551', messageIdsRecebidos: [], esperar: async () => {} });
    await envio.enviar({ texto: 'Oi', idempotencyKey: 'k' });
    assert.ok(eventos.includes('envio:Oi'));
  });
});
