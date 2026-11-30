import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { saudacaoJaRespondida } from './saudacao-repetida.js';

const agora = new Date('2026-11-30T20:00:00Z');
const m = (papel: 'contratante' | 'noto', texto: string, min: number) => ({ papel, texto, timestamp: new Date(agora.getTime() - min * 60000).toISOString() });

describe('saudacaoJaRespondida', () => {
  it('oi de novo depois de já termos respondido um oi', () => {
    assert.equal(saudacaoJaRespondida({ memoria: [m('contratante', 'Oi', 5), m('noto', 'Oi, tudo bem?', 4)], textoTurno: 'Oi', agora }), true);
  });
  it('não vale para pedido, resposta antiga ou sem saudação anterior', () => {
    assert.equal(saudacaoJaRespondida({ memoria: [m('contratante', 'Oi', 5), m('noto', 'Oi', 4)], textoTurno: 'confere a Ana', agora }), false);
    assert.equal(saudacaoJaRespondida({ memoria: [m('contratante', 'Oi', 60), m('noto', 'Oi', 59)], textoTurno: 'Oi', agora }), false);
    assert.equal(saudacaoJaRespondida({ memoria: [m('contratante', 'confere a Ana', 5), m('noto', 'ok', 4)], textoTurno: 'Oi', agora }), false);
  });
});
