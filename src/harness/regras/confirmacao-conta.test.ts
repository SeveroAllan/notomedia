import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { decidirAcaoConta, ehAfirmacao } from './confirmacao-conta.js';

const base = { contaExiste: false, aguardandoConfirmacao: false };

describe('decidirAcaoConta', () => {
  it('"quero contratar" só pergunta; nunca cria no mesmo turno', () => {
    assert.equal(decidirAcaoConta({ ...base, classificacao: 'contratacao', textoTurno: 'quero contratar' }), 'perguntar_confirmacao');
  });
  it('cria só com confirmação afirmativa depois de perguntado', () => {
    assert.equal(decidirAcaoConta({ ...base, aguardandoConfirmacao: true, classificacao: 'saudacao_ou_confirmacao', textoTurno: 'Sim, pode criar' }), 'criar');
    assert.equal(decidirAcaoConta({ ...base, aguardandoConfirmacao: true, classificacao: 'saudacao_ou_confirmacao', textoTurno: 'não, espera' }), 'nenhuma');
    assert.equal(decidirAcaoConta({ ...base, aguardandoConfirmacao: false, classificacao: 'saudacao_ou_confirmacao', textoTurno: 'sim' }), 'nenhuma');
  });
  it('conta que já existe não é criada de novo', () => {
    assert.equal(decidirAcaoConta({ contaExiste: true, aguardandoConfirmacao: true, classificacao: 'contratacao', textoTurno: 'sim' }), 'nenhuma');
  });
  it('afirmação com negação não vale', () => {
    assert.equal(ehAfirmacao('sim, mas ainda não'), false);
  });
});
