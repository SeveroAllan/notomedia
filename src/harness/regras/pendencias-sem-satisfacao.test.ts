import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { TrabalhoThread } from '../io/checkpointer-harness.js';
import { pendenciasSemSatisfacaoHa } from './pendencias-sem-satisfacao.js';

const agora = new Date('2026-11-30T20:00:00Z');
const t = (min: number, status: TrabalhoThread['status'] = 'em_execucao'): TrabalhoThread => ({
  subtarefa_id: 's', titulo: 'Conferir Ana', objetivo: 'o', permissoes: ['ler'], status, resumo_resultado: null,
  iniciado_em: new Date(agora.getTime() - min * 60000).toISOString()
});
const fala = (min: number) => ({ papel: 'noto' as const, texto: 'x', timestamp: new Date(agora.getTime() - min * 60000).toISOString() });

describe('pendenciasSemSatisfacaoHa', () => {
  it('lista trabalho aberto há mais de 3 min sem fala nossa', () => {
    assert.deepEqual(pendenciasSemSatisfacaoHa({ trabalho: [t(10)], memoria: [fala(9)], agora }).map(p => p.ha_minutos), [10]);
  });
  it('ignora trabalho recente, finalizado ou com fala nossa recente', () => {
    assert.deepEqual(pendenciasSemSatisfacaoHa({ trabalho: [t(1)], memoria: [], agora }), []);
    assert.deepEqual(pendenciasSemSatisfacaoHa({ trabalho: [t(10, 'finalizada')], memoria: [], agora }), []);
    assert.deepEqual(pendenciasSemSatisfacaoHa({ trabalho: [t(10)], memoria: [fala(1)], agora }), []);
  });
});
