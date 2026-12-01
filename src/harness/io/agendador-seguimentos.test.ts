import assert from 'node:assert/strict';
import test from 'node:test';
import { CheckpointerHarness } from './checkpointer-harness.js';
import { executarCicloSeguimentos } from './agendador-seguimentos.js';

const AGORA = new Date('2026-12-01T15:00:00Z'); // 12:00 local
function novo() {
  const ck = new CheckpointerHarness();
  ck.obterOuCriar('t1');
  ck.registrarTurnoUsuario('t1', '5551');
  ck.aplicarProativoDoPlanner('t1', '5551', [{ op: 'agendar', id: null, origem_id: null, quando: '2026-12-01T14:00:00Z', motivo: 'revisar' }], null);
  return ck;
}

test('modo seco: registra o disparo, nao chama envio e respeita o teto', async () => {
  const ck = novo(); let chamadas = 0;
  const d = { checkpointer: ck, telefonesAllowlist: ['5551'], agora: () => AGORA, aoDisparar: async () => { chamadas++; return true; } };
  assert.deepEqual(await executarCicloSeguimentos(d), { threads: 1, secos: 1, reais: 0, adiados: 0 });
  assert.equal(chamadas, 0);
  const s = ck.obterSeguimentos('t1')[0]!;
  assert.equal(s.estado, 'disparado'); assert.equal(s.seco, true);
  assert.equal((await executarCicloSeguimentos(d)).secos, 0);
});

test('thread fora da allowlist e ignorada e fora da janela adia', async () => {
  const ck = novo();
  assert.equal((await executarCicloSeguimentos({ checkpointer: ck, telefonesAllowlist: ['9999'], agora: () => AGORA })).threads, 0);
  const noite = await executarCicloSeguimentos({ checkpointer: ck, telefonesAllowlist: ['5551'], agora: () => new Date('2026-12-02T02:00:00Z') });
  assert.equal(noite.adiados, 1); assert.equal(noite.secos, 0);
});

test('resposta do usuario zera a contagem e dois sem resposta cancelam', async () => {
  const ck = novo();
  ck.gravarProativo('t1', { seguimentos: [...ck.obterSeguimentos('t1')], semResposta: 2 });
  await executarCicloSeguimentos({ checkpointer: ck, telefonesAllowlist: ['5551'], agora: () => AGORA });
  assert.equal(ck.obterSeguimentos('t1')[0]!.estado, 'cancelado');
  ck.registrarTurnoUsuario('t1', '5551');
  assert.equal(ck.obterSemRespostaSeguimentos('t1'), 0);
});
