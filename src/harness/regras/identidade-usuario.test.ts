import assert from 'node:assert/strict';
import test from 'node:test';
import { aplicarIdentidade, lerApresentacaoAtendimento, montarEstadoIdentidade } from './identidade-usuario.js';

test('sem identidade, apresentacao completa bloqueada e nao expoe a configuracao', () => {
  const e = montarEstadoIdentidade(undefined);
  assert.deepEqual(e.faltam, ['nome', 'forma_de_tratamento']);
  assert.equal(e.apresentacao_completa, 'bloqueada_ate_saber_nome_e_tratamento');
  assert.equal('apresentacao_atendimento' in e, false);
});

test('proposta parcial mantem o que ja existe e vazio nao apaga', () => {
  const a = aplicarIdentidade(undefined, { nome: '  Ana  Paula ', tratamento: null });
  assert.deepEqual(a, { nome: 'Ana Paula', tratamento: null });
  const b = aplicarIdentidade(a, { nome: '   ', tratamento: 'Dra.' });
  assert.deepEqual(b, { nome: 'Ana Paula', tratamento: 'Dra.' });
  assert.equal(aplicarIdentidade(b, null).nome, 'Ana Paula');
});

test('completa libera a apresentacao com a configuracao marcada como hipotese', () => {
  const cfg = lerApresentacaoAtendimento({ HARNESS_APRESENTACAO_QUEM_ATENDE: 'assistente', HARNESS_APRESENTACAO_OUTRA_PESSOA: 'true' });
  const e = montarEstadoIdentidade({ nome: 'Ana', tratamento: 'Dra.' }, cfg);
  assert.equal(e.apresentacao_completa, 'liberada');
  assert.deepEqual(e.apresentacao_atendimento, { quem_atende: 'assistente', contato_depois_com_outra_pessoa: true, status: 'hipotese_configuravel' });
  assert.deepEqual(lerApresentacaoAtendimento({}), { quem_atende: null, contato_depois_com_outra_pessoa: false });
});

test('nome e limitado a 60 caracteres', () => {
  assert.equal(aplicarIdentidade(undefined, { nome: 'x'.repeat(200), tratamento: null }).nome!.length, 60);
});
