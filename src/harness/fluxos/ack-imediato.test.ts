import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { iniciarAckImediato } from './ack-imediato.js';

const esperar = (ms: number) => new Promise(r => setTimeout(r, ms));

describe('iniciarAckImediato', () => {
  it('gera e envia o aviso sem esperar ninguém', async () => {
    const enviados: string[] = [];
    const ack = iniciarAckImediato({ gerarTexto: async () => 'Já estou vendo.', enviar: async t => { enviados.push(t); } });
    assert.equal(await ack.aguardar(), 'Já estou vendo.');
    assert.deepEqual(enviados, ['Já estou vendo.']);
  });

  it('descarta antes do envio quando o planner responde direto', async () => {
    const enviados: string[] = [];
    const ack = iniciarAckImediato({ gerarTexto: async () => { await esperar(20); return 'Oi!'; }, enviar: async t => { enviados.push(t); } });
    ack.descartar();
    assert.equal(await ack.aguardar(), null);
    assert.deepEqual(enviados, []);
  });

  it('falha do aviso não propaga e devolve null', async () => {
    let falhou: unknown = null;
    const ack = iniciarAckImediato({ gerarTexto: async () => { throw new Error('429'); }, enviar: async () => {}, aoFalhar: e => { falhou = e; } });
    assert.equal(await ack.aguardar(), null);
    assert.ok(falhou instanceof Error);
  });
});
