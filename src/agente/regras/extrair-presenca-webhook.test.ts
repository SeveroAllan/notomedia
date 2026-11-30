import assert from 'node:assert/strict';
import test from 'node:test';
import { ehEventoPresencaWebhook, extrairPresencaWebhook, normalizarJidBase } from './extrair-presenca-webhook.js';

test('extrai evento presence.update composing e paused da Evolution API ignorando grupos', () => {
  const composing = extrairPresencaWebhook({
    instance: 'olheiro_noto',
    event: 'presence.update',
    data: {
      id: '555193527271@s.whatsapp.net',
      presences: {
        '555193527271@s.whatsapp.net': { lastKnownPresence: 'composing' }
      }
    }
  });
  assert.deepEqual(composing, {
    instancia: 'olheiro_noto',
    jidBruto: '555193527271@s.whatsapp.net',
    telefoneDireto: '555193527271',
    digitando: true,
    statusBruto: 'composing'
  });

  const paused = extrairPresencaWebhook({
    instance: 'olheiro_noto',
    event: 'PRESENCE_UPDATE',
    data: {
      id: '12345@lid',
      presences: { '12345@lid': { lastKnownPresence: 'paused' } }
    }
  });
  assert.deepEqual(paused, {
    instancia: 'olheiro_noto',
    jidBruto: '12345@lid',
    telefoneDireto: null,
    digitando: false,
    statusBruto: 'paused'
  });

  const grupo = extrairPresencaWebhook({
    instance: 'olheiro_noto',
    event: 'presence.update',
    data: { id: '120363@g.us', presences: { '555193527271@s.whatsapp.net': { lastKnownPresence: 'composing' } } }
  });
  assert.equal(grupo, null);

  const available = extrairPresencaWebhook({
    instance: 'olheiro_noto',
    event: 'presence.update',
    data: {
      id: '555193527271@s.whatsapp.net',
      presences: { '555193527271@s.whatsapp.net': { lastKnownPresence: 'available' } }
    }
  });
  assert.equal(available, null);
  assert.equal(ehEventoPresencaWebhook({ event: 'presence.update' }), true);

  const recordingLidSufixo = extrairPresencaWebhook({
    instance: 'olheiro_noto',
    event: 'presence.update',
    data: {
      id: '104647599636536:1@lid',
      presences: { '104647599636536:1@lid': { lastKnownPresence: 'recording' } }
    }
  });
  assert.deepEqual(recordingLidSufixo, {
    instancia: 'olheiro_noto',
    jidBruto: '104647599636536@lid',
    telefoneDireto: null,
    digitando: true,
    statusBruto: 'recording'
  });
  assert.equal(normalizarJidBase('555193904763:2@s.whatsapp.net'), '555193904763@s.whatsapp.net');
});
