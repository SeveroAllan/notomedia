/**
 * Testes unitários do parser de webhook da Evolution API (incluindo `@lid` com
 * `remoteJidAlt` e filtragem de eventos que não sejam `messages.upsert`).
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  extrairBalaoWebhookEvolution,
  extrairPresencaWebhookEvolution
} from './adaptador-evolution-docker.js';

describe('adaptador-evolution-docker', () => {
  it('resolve telefone real via remoteJidAlt quando remoteJid usa @lid', () => {
    const balao = extrairBalaoWebhookEvolution(
      {
        event: 'messages.upsert',
        instance: 'olheiro_noto',
        data: {
          key: {
            id: 'MSG-123',
            fromMe: false,
            remoteJid: '188313579303022@lid',
            remoteJidAlt: '555182169150@s.whatsapp.net'
          },
          message: { conversation: 'Confere a nota da Ana Paula' },
          messageTimestamp: 1795884683
        }
      },
      'olheiro_noto'
    );

    assert.ok(balao);
    assert.equal(balao.remetenteWhatsapp, '555182169150');
    assert.equal(balao.texto, 'Confere a nota da Ana Paula');
  });

  it('ignora eventos que não são messages.upsert ou mensagens enviadas por mim', () => {
    const ack = extrairBalaoWebhookEvolution({ event: 'messages.update', data: { key: { id: '1', remoteJid: '5551999990000@s.whatsapp.net' } } });
    assert.equal(ack, null);

    const propria = extrairBalaoWebhookEvolution({
      event: 'messages.upsert',
      data: { key: { id: '2', fromMe: true, remoteJid: '5551999990000@s.whatsapp.net' }, message: { conversation: 'oi' } }
    });
    assert.equal(propria, null);
  });

  it('extrai sinal de presença composing e paused em PRESENCE_UPDATE', () => {
    const comp = extrairPresencaWebhookEvolution(
      {
        event: 'presence.update',
        instance: 'olheiro_noto',
        data: {
          id: '5551993904763@s.whatsapp.net',
          presences: { '5551993904763@s.whatsapp.net': { lastKnownPresence: 'composing' } }
        }
      },
      'olheiro_noto'
    );
    assert.deepEqual(comp, {
      tenantId: 'olheiro_noto',
      remetenteWhatsapp: '5551993904763',
      digitando: true
    });
  });
});
