import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { skillOnboardingSeNecessaria, turnoPrecisaDeOnboarding } from './skill-onboarding.js';

const pronta = { liberado_para_emitir: true, dados_fiscais_faltantes: [] };
const pendente = { liberado_para_emitir: false, dados_fiscais_faltantes: ['inscricao_municipal'] };

describe('skill de onboarding sob demanda', () => {
  it('carrega quando o assunto é cadastro ou a conta está pendente (inclusive saudação)', () => {
    assert.equal(turnoPrecisaDeOnboarding({ classificacao: 'onboarding_conexao_wpp', conta: pronta }), true);
    assert.equal(turnoPrecisaDeOnboarding({ classificacao: 'fiscal_operacional', conta: pendente }), true);
    assert.equal(turnoPrecisaDeOnboarding({ classificacao: 'saudacao_ou_confirmacao', conta: pendente }), true);
  });
  it('não carrega com conta pronta nem em assunto pessoal', () => {
    assert.equal(turnoPrecisaDeOnboarding({ classificacao: 'saudacao_ou_confirmacao', conta: pronta }), false);
    assert.equal(turnoPrecisaDeOnboarding({ classificacao: 'fiscal_operacional', conta: pronta }), false);
    assert.equal(turnoPrecisaDeOnboarding({ classificacao: 'fora_de_escopo_pessoal', conta: pendente }), false);
  });
  it('entrega o texto só quando necessário', () => {
    assert.equal(skillOnboardingSeNecessaria({ classificacao: 'fiscal_operacional', conta: pronta, skillMd: 'S' }), null);
    assert.equal(skillOnboardingSeNecessaria({ classificacao: 'onboarding_conexao_wpp', conta: pronta, skillMd: 'S' }), 'S');
  });
});
