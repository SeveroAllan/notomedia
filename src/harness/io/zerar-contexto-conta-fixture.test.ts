import assert from 'node:assert/strict';
import test from 'node:test';
import { zerarContextoSeFixture } from './zerar-contexto-conta-fixture.js';
import { CONTEXTO_USUARIO_HOMOLOGACAO } from '../regras/contexto-usuario.js';
import { CheckpointerHarness } from './checkpointer-harness.js';

test('so zera a conta fixture de telefone listado; tester e conta ja alterada ficam como estao', () => {
  const c = new CheckpointerHarness();
  const lista = ['5551981680978', '555181680978'];
  assert.equal(zerarContextoSeFixture(c, { threadId: 'olheiro_noto:555181936133', remetente: '5551981936133', telefonesContaNova: lista }), false);
  assert.equal(c.obterOuCriar('olheiro_noto:555181936133').contexto_usuario.liberado_para_emitir, true);
  assert.equal(zerarContextoSeFixture(c, { threadId: 'olheiro_noto:555181680978', remetente: '555181680978', telefonesContaNova: lista }), true);
  const novo = c.obterOuCriar('olheiro_noto:555181680978').contexto_usuario;
  assert.equal(novo.liberado_para_emitir, false);
  assert.equal(novo.onboarding.whatsapp_conectado, false);
  assert.equal(novo.medicos_da_conta.length, 0);
  c.atualizarContextoUsuario('olheiro_noto:555181680978', { nome_exibicao: 'X' });
  assert.equal(zerarContextoSeFixture(c, { threadId: 'olheiro_noto:555181680978', remetente: '555181680978', telefonesContaNova: lista }), false);
  assert.notEqual(JSON.stringify(CONTEXTO_USUARIO_HOMOLOGACAO), JSON.stringify(novo));
});
