import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { escolherReacao } from './reacao-mensagem.js';

describe('escolherReacao', () => {
  it('pedido de trabalho reage com 👀, agradecimento com ❤️', () => {
    assert.equal(escolherReacao('Confere se a Ana pediu nota'), '👀');
    assert.equal(escolherReacao('Valeu, obrigado!'), '❤️');
  });
  it('saudação e conversa solta não recebem reação', () => {
    assert.equal(escolherReacao('Oi'), null);
    assert.equal(escolherReacao('Oi, tudo bem?'), null);
    assert.equal(escolherReacao('meu filho fez aniversário ontem'), null);
  });
});
