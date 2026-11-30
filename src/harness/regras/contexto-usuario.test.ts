import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { CONTEXTO_USUARIO_HOMOLOGACAO, montarContextoUsuarioParaPlanner } from './contexto-usuario.js';

describe('contexto-usuario', () => {
  it('calcula pendências e não expõe dados sensíveis', () => {
    const c = structuredClone(CONTEXTO_USUARIO_HOMOLOGACAO);
    c.onboarding.certificado_valido = false;
    c.liberado_para_emitir = false;
    const v = montarContextoUsuarioParaPlanner(c);
    assert.deepEqual(v.pendencias_para_emitir, ['certificado digital válido']);
    const json = JSON.stringify(v).replace('solicitar_cpf_direto_paciente', '');
    for (const proibido of ['cpf', 'cnpj', 'email', 'telefone', 'serie_dps_definida_x']) {
      assert.ok(!json.toLowerCase().includes(proibido), `campo sensível exposto: ${proibido}`);
    }
  });
});

describe('contexto da conta para o sintetizador', () => {
  it('traz os 5 passos, pendências e dados principais mascarados, sem segredos', async () => {
    const { montarContextoContaParaSintetizador } = await import('./contexto-usuario.js');
    const c = structuredClone(CONTEXTO_USUARIO_HOMOLOGACAO);
    c.onboarding.certificado_valido = false;
    c.liberado_para_emitir = false;
    const snap = montarContextoContaParaSintetizador(montarContextoUsuarioParaPlanner(c));
    assert.equal(Object.keys(snap.onboarding_5_passos).length, 5);
    assert.deepEqual(snap.pendencias_para_emitir, ['certificado digital válido']);
    assert.match(snap.dados_principais?.documento_mascarado ?? '', /\*/);
    assert.ok(!JSON.stringify(snap).includes('medicos_da_conta'));
  });
});
