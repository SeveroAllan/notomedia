import assert from 'node:assert/strict';
import test from 'node:test';
import {
  detectarCorrecaoExplicitaUsuario,
  limparHistoricoAssistantParaContexto
} from './licoes-aprendidas-harness.js';

test('detecta correções explícitas do usuário para alimentar aprendizado do Sleep-Time', () => {
  const corr = detectarCorrecaoExplicitaUsuario('Não precisa mandar quantas notas já emiti toda hora');
  assert.ok(corr);
  assert.equal(corr.tipo, 'correcao_usuario');
  assert.match(corr.detalhe, /Não precisa mandar/);

  const normal = detectarCorrecaoExplicitaUsuario('Consegue ver a agenda da Dra. Alice?');
  assert.equal(normal, null);
});

test('higieniza falas antigas do Noto no histórico antes de reenviá-las ao LLM', () => {
  const sujo = 'As notas estão em dia, não tem nada pendente, 1.519 já emitidas. As 10 mais recentes são de 13/10/2026 (competência setembro/outubro).';
  const limpo = limparHistoricoAssistantParaContexto(sujo, 'Oii\nTudo bem?');
  assert.doesNotMatch(limpo, /1\.519|13\/10\/2026|setembro\/outubro/i);
  assert.match(limpo, /As notas estão em dia, não tem nada pendente/i);

  const preservado = limparHistoricoAssistantParaContexto(sujo, 'Quantas notas já emiti no total?');
  assert.match(preservado, /1\.519/);
});
