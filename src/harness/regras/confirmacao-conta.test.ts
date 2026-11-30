import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { decidirAcaoConta } from './confirmacao-conta.js';

const base = { referenciasValidas: true, confirmacao: 'nenhuma' as const, contaExiste: false, aguardandoConfirmacao: false };

describe('decidirAcaoConta', () => {
  it('"quero contratar" só pergunta; nunca cria no mesmo turno', () => {
    assert.equal(decidirAcaoConta({ ...base, classificacao: 'contratacao', confirmacao: 'confirmada' }), 'perguntar_confirmacao');
  });
  it('cria só com confirmação afirmativa depois de perguntado', () => {
    assert.equal(decidirAcaoConta({ ...base, aguardandoConfirmacao: true, classificacao: 'saudacao_ou_confirmacao', confirmacao: 'confirmada' }), 'criar');
    assert.equal(decidirAcaoConta({ ...base, aguardandoConfirmacao: true, classificacao: 'saudacao_ou_confirmacao', confirmacao: 'recusada' }), 'nenhuma');
    assert.equal(decidirAcaoConta({ ...base, aguardandoConfirmacao: false, classificacao: 'saudacao_ou_confirmacao', confirmacao: 'confirmada' }), 'nenhuma');
  });
  it('conta que já existe não é criada de novo', () => {
    assert.equal(decidirAcaoConta({ ...base, contaExiste: true, aguardandoConfirmacao: true, classificacao: 'contratacao', confirmacao: 'confirmada' }), 'nenhuma');
  });
  it('referência inválida não autoriza', () => { assert.equal(decidirAcaoConta({ ...base, classificacao: 'saudacao_ou_confirmacao', aguardandoConfirmacao: true, confirmacao: 'confirmada', referenciasValidas: false }), 'nenhuma'); });
});
