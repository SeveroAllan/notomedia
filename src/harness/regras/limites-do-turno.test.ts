import assert from 'node:assert/strict';
import test from 'node:test';
import { montarCapacidadesRuntime } from './capacidades-runtime.js';
import { montarLimitesDoTurno } from './limites-do-turno.js';

const caps = (c?: Parameters<typeof montarCapacidadesRuntime>[0]) => montarCapacidadesRuntime(c);
const nomes = (l: ReturnType<typeof montarLimitesDoTurno>) => l.nao_disponivel_agora.map(x => x.capacidade);

test('padrao simulado sem links lista leitura, notas, agenda, emissao real e links', () => {
  const l = montarLimitesDoTurno({ capacidades: caps(), linksOnboardingLigado: false });
  assert.equal(l.nao_disponivel_agora.length, 5);
  assert.ok(nomes(l).includes('enviar link seguro (agenda, certificado, cadastro)'));
});

test('links ligados e leitura real saem da lista; agenda e emissao real continuam', () => {
  const l = montarLimitesDoTurno({ capacidades: caps({ conversas: 'real', notas: 'real' }), linksOnboardingLigado: true });
  assert.deepEqual(nomes(l), ['consultar agenda', 'emitir nota real']);
});
