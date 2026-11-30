import test from 'node:test';
import assert from 'node:assert/strict';
import { separarBaloes } from './baloes.js';

test('não quebra abreviações como Dra. Alice ou Dr. Paulo em balões separados', () => {
  const baloes = separarBaloes('Em 24/11, a clínica orientou consultar outra profissional durante a licença da Dra. Alice. Ela citou receita com a Dra. Alice em 02/10.');
  assert.equal(baloes.length, 2);
  assert.match(baloes[0]!, /Dra\. Alice\.$/);
  assert.match(baloes[1]!, /Dra\. Alice em 02\/10\.$/);
});

test('limpa ponto-e-vírgula e capitaliza início ao dividir frase longa', () => {
  const baloes = separarBaloes(
    'Até 01/10, há um pedido de R$ 800 em 01/09 seguido de uma imagem encaminhada pela paciente na conversa do consultório; em 30/09, a Bruna avisou que enviaria o comprovante da consulta de 29/09.'
  );
  assert.equal(baloes.length, 2);
  assert.ok(!baloes[0]!.endsWith(';'));
  assert.match(baloes[1]!, /^Em 30\/09/);
});
