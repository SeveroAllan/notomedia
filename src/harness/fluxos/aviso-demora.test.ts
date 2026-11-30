import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { agendarAvisoDemora } from './aviso-demora.js';

const esperar = (ms: number) => new Promise(r => setTimeout(r, ms));

describe('agendarAvisoDemora', () => {
  it('avisa uma vez quando passa do tempo', async () => {
    let avisos = 0;
    const aviso = agendarAvisoDemora({ aposMs: 10, avisar: async () => { avisos += 1; } });
    await esperar(40);
    await aviso.cancelar();
    assert.equal(avisos, 1);
  });

  it('não avisa se terminar antes', async () => {
    let avisos = 0;
    const aviso = agendarAvisoDemora({ aposMs: 30, avisar: async () => { avisos += 1; } });
    await aviso.cancelar();
    await esperar(50);
    assert.equal(avisos, 0);
  });

  it('falha do aviso não propaga', async () => {
    let falhou = false;
    const aviso = agendarAvisoDemora({ aposMs: 5, avisar: async () => { throw new Error('429'); }, aoFalhar: () => { falhou = true; } });
    await esperar(30);
    await aviso.cancelar();
    assert.equal(falhou, true);
  });
});
