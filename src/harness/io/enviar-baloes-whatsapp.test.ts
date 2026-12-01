import assert from 'node:assert/strict';
import { it } from 'node:test';
import { enviarBaloesWhatsapp } from './enviar-baloes-whatsapp.js';
import { RespostaFinalSchema } from '../regras/harness-schemas.js';
import type { PortaCanalEvolution } from './adaptador-evolution-docker.js';

it('envia balões na ordem do text_chat e registra só comprovantes reais', async () => {
  const envios: Array<{ texto: string; idempotencyKey: string }> = [];
  const canal: PortaCanalEvolution = {
    async enviarTexto({ texto, idempotencyKey }) {
      envios.push({ texto, idempotencyKey });
      return { ok: true, messageId: `msg-${envios.length}`, duplicado: envios.length === 2 };
    },
    async enviarMidiaBase64() { return { ok: true }; }
  };

  const comprovantes = await enviarBaloesWhatsapp({
    canal,
    telefone: '5551981936133',
    baloes: [
      { texto: 'Abra Aparelhos conectados e escolha conectar com número.', papel: 'instrucao' },
      { texto: 'ABCD-1234', papel: 'valor_para_copiar' },
      { texto: 'Conseguiu parear?', papel: 'pergunta' }
    ],
    idempotencyBase: 'thread:turno'
  });

  assert.deepEqual(envios.map(e => e.texto), [
    'Abra Aparelhos conectados e escolha conectar com número.',
    'ABCD-1234',
    'Conseguiu parear?'
  ]);
  assert.deepEqual(envios.map(e => e.idempotencyKey), [
    'thread:turno:balao-1',
    'thread:turno:balao-2',
    'thread:turno:balao-3'
  ]);
  assert.deepEqual(comprovantes.map(c => [c.ordem, c.message_id, c.duplicado]), [
    [1, 'msg-1', false],
    [2, 'msg-2', true],
    [3, 'msg-3', false]
  ]);
});

it('não envia o balão seguinte quando a Evolution não confirma o anterior', async () => {
  const envios: string[] = [];
  const canal: PortaCanalEvolution = {
    async enviarTexto({ texto }) {
      envios.push(texto);
      return envios.length === 1 ? { ok: true, messageId: 'msg-1' } : { ok: false, erro: 'sem rede' };
    },
    async enviarMidiaBase64() { return { ok: true }; }
  };

  await assert.rejects(
    () => enviarBaloesWhatsapp({
      canal,
      telefone: '5551981936133',
      baloes: [
        { texto: 'primeiro', papel: 'contexto' },
        { texto: 'segundo', papel: 'valor_para_copiar' },
        { texto: 'terceiro', papel: 'pergunta' }
      ],
      idempotencyBase: 'base'
    }),
    /balão 2 de 3/
  );
  assert.deepEqual(envios, ['primeiro', 'segundo']);
});

it('contrato do text_chat nasce em balões e deriva o texto consolidado para memória/API', () => {
  const resposta = RespostaFinalSchema.parse({
    baloes_whatsapp: [
      { texto: 'Use este código:', papel: 'instrucao' },
      { texto: '1234-ABCD', papel: 'valor_para_copiar' }
    ],
    aguardando_confirmacao_hitl: false,
    idempotency_key: 'k'
  });

  assert.equal(resposta.mensagem_whatsapp, 'Use este código:\n\n1234-ABCD');
  assert.equal(resposta.baloes_whatsapp[1]?.papel, 'valor_para_copiar');
});
