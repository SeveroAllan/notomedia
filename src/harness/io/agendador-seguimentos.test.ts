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
  assert.deepEqual(await executarCicloSeguimentos(d), { threads: 1, secos: 1, reais: 0, adiados: 0, devolvidos: 0 });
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

test('discricionario abaixo do limiar volta ao planner sem enviar; acima dispara seco; sem porta nao chama', async () => {
  const mk = () => { const ck = novo(); const l = [...ck.obterSeguimentos('t1')]; l[0] = { ...l[0]!, natureza: 'discricionario' as const }; ck.gravarProativo('t1', { seguimentos: l }); return ck; };
  const base = { telefonesAllowlist: ['5551'], agora: () => AGORA };
  const a = mk(); const ra = await executarCicloSeguimentos({ ...base, checkpointer: a, decidirDiscricionario: async () => ({ nota: 0.6, motivo: 'da para tentar outro caminho' }) });
  assert.equal(ra.devolvidos, 1); assert.equal(ra.secos, 0);
  assert.equal(a.obterSeguimentos('t1')[0]!.estado, 'devolvido_ao_planner'); assert.equal(a.obterEnviosSeguimentos('t1').length, 0);
  const b = mk(); const rb = await executarCicloSeguimentos({ ...base, checkpointer: b, decidirDiscricionario: async () => ({ nota: 0.95, motivo: 'precisa responder' }) });
  assert.equal(rb.secos, 1); assert.equal(b.obterSeguimentos('t1')[0]!.nota, 0.95);
  const c = mk(); assert.equal((await executarCicloSeguimentos({ ...base, checkpointer: c })).devolvidos, 1);
  const e = mk(); assert.equal((await executarCicloSeguimentos({ ...base, checkpointer: e, decidirDiscricionario: async () => { throw new Error('x'); } })).devolvidos, 1);
});
