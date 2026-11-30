import assert from 'node:assert/strict';
import { it } from 'node:test';
import { ajustarAbertura, temSaudacao } from './conversa-natural.js';
it('Ok nunca vira saudação ou oferta vazia; oi com pedido mantém resposta principal', () => {
  assert.equal(temSaudacao('Ok'),false);
  assert.equal(temSaudacao('Podemos conectar'),false);
  assert.equal(temSaudacao('Oi noto\nFicou algo pra amanhã?'),true);
  assert.equal(ajustarAbertura({texto:'Oi, tudo bem? Posso ajudar com mais alguma coisa?',pedido:'Ok',memoria:[]}), 'Combinado.');
  assert.equal(ajustarAbertura({texto:'Oi, tudo bem? Não consegui conferir o que ficou para amanhã.',pedido:'Oi noto\nFicou algo pra amanhã?',memoria:[]}), 'Oi! Não consegui conferir o que ficou para amanhã.');
  assert.equal(ajustarAbertura({texto:'Oi, tudo bem? O código ainda aguarda pareamento.',pedido:'Oi',memoria:[{papel:'noto',texto:'Oi!'}]}),'O código ainda aguarda pareamento.');
});
