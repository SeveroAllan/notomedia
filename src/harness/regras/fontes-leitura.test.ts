import assert from 'node:assert/strict';
import test from 'node:test';
import { montarCapacidadesRuntime, ORIENTACAO_FISCAL_SEM_FONTE_REAL, LIMITE_RUNTIME } from './capacidades-runtime.js';
import { montarFontesLeitura } from './contexto-comum-harness.js';

test('canal aberto com leitura desligada: nao e problema de conexao e emissao fica separada', () => {
  const f = montarFontesLeitura(true, montarCapacidadesRuntime());
  assert.equal(f.canal_conversa_aberto, true);
  assert.equal(f.conversas.leitura_ativa, false);
  assert.match(f.conversas.motivo_se_inativa ?? '', /disponível depois que a pessoa conectar/);
  assert.equal(f.emissao.modo, 'homologacao');
});

test('leitura real ligada com canal fechado: o passo que falta e conectar', () => {
  const f = montarFontesLeitura(false, montarCapacidadesRuntime({ conversas: 'real' }));
  assert.equal(f.conversas.leitura_ativa, false);
  assert.match(f.conversas.motivo_se_inativa ?? '', /conectar/);
});

test('leitura real ligada com canal aberto: ativa', () => {
  const f = montarFontesLeitura(true, montarCapacidadesRuntime({ conversas: 'real', notas: 'real' }));
  assert.equal(f.conversas.leitura_ativa, true);
  assert.equal(f.notas.motivo_se_inativa, null);
});

test('textos nao tratam homologacao como ausencia de fonte para tudo', () => {
  for (const t of [ORIENTACAO_FISCAL_SEM_FONTE_REAL, LIMITE_RUNTIME]) {
    assert.ok(!/esta versão de homologação não tem fonte/i.test(t));
    assert.match(t, /emiss|emitir/i);
  }
});
