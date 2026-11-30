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
    for (const proibido of ['cpf', 'cnpj', 'email', 'telefone', 'inscricao', 'serie_dps']) {
      assert.ok(!json.toLowerCase().includes(proibido), `campo sensível exposto: ${proibido}`);
    }
  });
});
