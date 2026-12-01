import assert from 'node:assert/strict';
import test from 'node:test';
import { montarPainelProativo } from './painel-proativo.js';
import { CONFIG_SEGUIMENTOS_PADRAO_TESTE, type Seguimento } from './seguimentos.js';

const sg = (o: Partial<Seguimento>): Seguimento => ({ id: 'x', gatilho: 'agendado', natureza: 'obrigatorio', nota: null, motivo_devolucao: 'texto privado', origem_id: null, remetente: '5551', quando: '2026-12-01T15:00:00Z', motivo: 'texto privado', estado: 'agendado', sem_resposta: 0, criado_em: 'x', disparado_em: null, seco: false, ...o });

test('painel traz so contagens e estados, sem motivo nem texto', () => {
  const p = montarPainelProativo({ thread_id: 't', agora: new Date('2026-12-01T15:00:00Z'), config: CONFIG_SEGUIMENTOS_PADRAO_TESTE,
    seguimentos: [sg({}), sg({ estado: 'disparado', seco: true }), sg({ estado: 'devolvido_ao_planner', natureza: 'discricionario', nota: 0.6 })],
    envios: ['2026-12-01T14:00:00Z'], semResposta: 1, memoria: [{ id: 'm', texto: 'segredo', tipo: 'fala', criado_em: 'x' } as never],
    apagamento: { pendente: true, apagar_apos: null }, conta: { whatsapp_web_conectado: true, modo_conexao_preferido: 'qr', identidade_definida: true } });
  assert.deepEqual(p.seguimentos.por_estado, { agendado: 1, disparado: 1, devolvido_ao_planner: 1 });
  assert.equal(p.seguimentos.disparados_secos, 1); assert.equal(p.memoria.por_tipo.fala, 1); assert.equal(p.envios.hoje, 1);
  assert.deepEqual(p.seguimentos.devolvidos_ao_planner, [{ gatilho: 'agendado', nota: 0.6 }]);
  assert.ok(!JSON.stringify(p).includes('privado') && !JSON.stringify(p).includes('segredo'));
});
