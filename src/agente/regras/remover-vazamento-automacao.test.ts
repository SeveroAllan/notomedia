import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ehFraseBastidorAutomacao,
  removerVazamentoAutomacao
} from './remover-vazamento-automacao.js';

test('remove anúncios de checagem agendada mantendo fatos reais', () => {
  const entrada = [
    'Na conversa consultada, não vi pagamento de consulta confirmado.',
    'Em 24/11, a clínica orientou Bianca a agendar com outra profissional.',
    'A checagem ficou programada para amanhã.'
  ].join(' ');

  const saida = removerVazamentoAutomacao(entrada);
  assert.doesNotMatch(saida, /checagem ficou programada/i);
  assert.doesNotMatch(saida, /conversa consultada/i);
  assert.match(saida, /24\/11/);
  assert.match(saida, /Bianca/);
});

test('limpa códigos técnicos internos sem apagar explicação operacional legítima', () => {
  const entrada = 'Não consegui abrir todo o histórico agora (TIMEOUT_PESQUISA). Quer que eu tente novamente?';
  const saida = removerVazamentoAutomacao(entrada);
  assert.doesNotMatch(saida, /TIMEOUT_PESQUISA/);
  assert.match(saida, /Não consegui abrir todo o histórico agora/);
  assert.match(saida, /Quer que eu tente novamente\?/);
});

test('identifica corretamente frases puras de agendamento interno', () => {
  assert.equal(ehFraseBastidorAutomacao('Há uma nova checagem agendada para quando o acesso fiscal estiver disponível.'), true);
  assert.equal(ehFraseBastidorAutomacao('Vou retomar essa checagem quando o acesso estiver disponível.'), true);
  assert.equal(ehFraseBastidorAutomacao('A Bruna teve consulta em 29/09 e mandou um arquivo em 30/09.'), false);
});

test('preserva URLs intactas sem capitalizar https', () => {
  const entrada = 'Já gerei o link seguro.\nhttps://noto.test/c/amplimed-1';
  const saida = removerVazamentoAutomacao(entrada);
  assert.match(saida, /https:\/\/noto\.test\/c\/amplimed-1/);
});
