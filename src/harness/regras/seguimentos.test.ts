import assert from 'node:assert/strict';
import test from 'node:test';
import { aplicarAjusteConfig, aplicarOperacoesSeguimentos, CONFIG_SEGUIMENTOS_PADRAO_TESTE as CFG, type Seguimento } from './seguimentos.js';
import { decidirDisparo, gerarSeguimentosAutomaticos } from './disparo-seguimentos.js';

let n = 0; const id = () => `s${++n}`;
const seg = (o: Partial<Seguimento>): Seguimento => ({ id: id(), gatilho: 'agendado', origem_id: null, remetente: '5551', quando: '2026-12-01T15:00:00Z', motivo: 'x', estado: 'agendado', sem_resposta: 0, criado_em: '2026-12-01T00:00:00Z', disparado_em: null, seco: false, ...o });
const AGORA = new Date('2026-12-01T15:00:00Z'); // 12:00 em Sao Paulo

test('padrao de teste e seco e conservador', () => {
  assert.equal(CFG.modo, 'seco'); assert.equal(CFG.max_por_dia, 2); assert.equal(CFG.frequencia_min_minutos, 60);
});

test('agendar valida data e motivo, cancelar exige id, e o modelo nao muda o modo', () => {
  const r = aplicarOperacoesSeguimentos([], [
    { op: 'agendar', id: null, origem_id: null, quando: 'ontem', motivo: 'x' },
    { op: 'agendar', id: null, origem_id: null, quando: '2026-12-02T12:00:00Z', motivo: '  ' },
    { op: 'agendar', id: null, origem_id: null, quando: '2026-12-02T12:00:00Z', motivo: 'revisar combinado' },
    { op: 'cancelar', id: 'nao', origem_id: null, quando: null, motivo: null }
  ], '5551', '2026-12-01T00:00:00Z', id);
  assert.equal(r.rejeitadas.length, 3);
  assert.equal(r.lista.length, 1);
  assert.equal(aplicarAjusteConfig(CFG, { modo: 'real', max_por_dia: 5, frequencia_min_minutos: 15 }).modo, 'seco');
  assert.equal(aplicarAjusteConfig(CFG, { max_por_dia: 5, frequencia_min_minutos: 15 }).frequencia_min_minutos, 15);
  assert.equal(aplicarAjusteConfig(CFG, { frequencia_min_minutos: 1 }).frequencia_min_minutos, 60);
});

test('disparo respeita janela, teto do dia e frequencia, e dispara no maximo um', () => {
  const lista = [seg({}), seg({ quando: '2026-12-01T14:00:00Z' })];
  assert.equal(decidirDisparo(lista, CFG, AGORA, { enviados: [] }).disparar!.quando, '2026-12-01T14:00:00.000Z'.replace('.000', ''));
  const noite = new Date('2026-12-02T02:00:00Z'); // 23:00 local
  assert.equal(decidirDisparo(lista, CFG, noite, { enviados: [] }).adiado, 'fora_da_janela');
  assert.equal(decidirDisparo(lista, CFG, AGORA, { enviados: ['2026-12-01T13:00:00Z', '2026-12-01T14:00:00Z'] }).adiado, 'teto_do_dia');
  assert.equal(decidirDisparo(lista, { ...CFG, max_por_dia: 9 }, AGORA, { enviados: ['2026-12-01T14:30:00Z'] }).adiado, 'frequencia');
});

test('para apos N sem resposta e gera gatilhos b e c sem duplicar', () => {
  assert.deepEqual(decidirDisparo([seg({ id: 'x', sem_resposta: 2 })], CFG, AGORA, { enviados: [] }).cancelar, ['x']);
  const novos = gerarSeguimentosAutomaticos({
    existentes: [], remetente: '5551', agora: AGORA, cfg: CFG, novoId: id,
    pedidosSemResposta: [{ id: 'p1' }], tarefasAguardandoResposta: [{ id: 't1' }],
    assuntos: [{ id: 'a1', tipo: 'onboarding', titulo: 't', passo: null, proxima_acao: null, ultima_pergunta_nossa: null, dado_esperado: null, estado: 'pausado', atualizado_em: '2026-11-29T00:00:00Z' },
               { id: 'a2', tipo: 'outro', titulo: 't', passo: null, proxima_acao: null, ultima_pergunta_nossa: null, dado_esperado: null, estado: 'aberto', atualizado_em: '2026-12-01T14:00:00Z' }]
  });
  assert.deepEqual(novos.map(s => s.gatilho + ':' + s.origem_id), ['tarefa_pendente:t1', 'tarefa_pendente:p1', 'assunto_parado:a1']);
  assert.equal(gerarSeguimentosAutomaticos({ existentes: novos, remetente: '5551', agora: AGORA, cfg: CFG, novoId: id, pedidosSemResposta: [{ id: 'p1' }], tarefasAguardandoResposta: [], assuntos: [] }).length, 0);
});

test('janela de teste do operador so vale com formato valido', async () => {
  const { ConfigSeguimentosSchema } = await import('./seguimentos.js');
  assert.equal(ConfigSeguimentosSchema.parse({}).janela_inicio, '09:00');
});
