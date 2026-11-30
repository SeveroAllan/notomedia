import test from 'node:test';
import assert from 'node:assert/strict';
import { criarDespachanteSaidaWhatsapp } from './despachante-saida-whatsapp.js';

test('suprime repetições de "Vou conferir e te trago o resultado." mesmo após novas mensagens do usuário', async () => {
  const enviados: string[] = [];
  let relogio = 1_000_000;
  const despachante = criarDespachanteSaidaWhatsapp({
    enviarBalaoTransporte: async (_tel, balao) => {
      enviados.push(balao);
      return { sucesso: true };
    },
    pausaEntreBaloesMs: 0,
    agora: () => relogio
  });

  await despachante.enviar('555193904763', 'Vou conferir e te trago o resultado.');
  despachante.notificarMensagemUsuario('555193904763');
  relogio += 15_000;
  await despachante.enviar('555193904763', 'Vou conferir e te trago o resultado.');
  despachante.notificarMensagemUsuario('555193904763');
  relogio += 15_000;
  await despachante.enviar('555193904763', 'Vou conferir e te trago o resultado.');

  assert.equal(enviados.length, 1);
  assert.equal(enviados[0], 'Vou conferir e te trago o resultado.');

  // Após entregar o resultado final, uma nova busca futura pode voltar a confirmar.
  await despachante.enviar('555193904763', 'Encontrei a nota da Bruna nº 1518 emitida em 13/10.');
  relogio += 5_000;
  await despachante.enviar('555193904763', 'Vou conferir e te trago o resultado.');
  assert.equal(enviados.length, 3);
});

test('não descarta balões 2 e 3 quando o primeiro balão sofre timeout HTTP transitório', async () => {
  const tentativas: string[] = [];
  let chamada = 0;
  const despachante = criarDespachanteSaidaWhatsapp({
    enviarBalaoTransporte: async (_tel, balao) => {
      chamada++;
      tentativas.push(balao);
      if (chamada === 1) {
        return { sucesso: false, erro: 'The operation was aborted due to timeout' };
      }
      return { sucesso: true };
    },
    pausaEntreBaloesMs: 0
  });

  const ok = await despachante.enviar(
    '555193904763',
    'Encontrei uma nota da Bruna emitida em 13/10, nº 1518. Como a consulta foi em 29/09, ela provavelmente cobre esse atendimento. Quer que eu confirme o valor da nota?'
  );

  assert.equal(ok, true);
  assert.equal(tentativas.length, 3);
  assert.match(tentativas[1]!, /provavelmente cobre/);
  assert.match(tentativas[2]!, /Quer que eu confirme/);
});

test('interrompe envio em falha dura de conexão (Connection Closed)', async () => {
  const tentativas: string[] = [];
  const despachante = criarDespachanteSaidaWhatsapp({
    enviarBalaoTransporte: async (_tel, balao) => {
      tentativas.push(balao);
      return { sucesso: false, erro: 'Error: Connection Closed' };
    },
    pausaEntreBaloesMs: 0
  });

  const ok = await despachante.enviar('555193904763', 'Primeira frase longa. Segunda frase longa.');
  assert.equal(ok, false);
  assert.equal(tentativas.length, 1);
});
