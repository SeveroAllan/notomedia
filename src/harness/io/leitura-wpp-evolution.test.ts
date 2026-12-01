import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { criarLeituraWppEvolution } from './leitura-wpp-evolution.js';

function fakeFetch(registros: unknown[], chamadas: Array<{ url: string; method: string; body: string }>, status = 200) {
  return (async (url: string, init: { method: string; body: string }) => {
    chamadas.push({ url, method: init.method, body: init.body });
    return { ok: status === 200, status, json: async () => ({ messages: { records: registros } }) };
  }) as unknown as typeof fetch;
}
const reg = (id: string, fromMe: boolean, texto: string, ts: number) => ({ key: { id, fromMe, remoteJid: 'x' }, message: { conversation: texto }, messageTimestamp: ts });
const cfg = (fetchImpl: typeof fetch, contatos: string[]) => ({ urlBase: 'http://ev', apiKey: 'k', instancia: 'inst', contatosPermitidos: contatos, fetchImpl });

describe('leitura WhatsApp via Evolution (somente leitura, escopo fechado)', () => {
  it('sem contatos permitidos nada é lido e nenhuma chamada de rede acontece', async () => {
    const chamadas: any[] = [];
    const l = criarLeituraWppEvolution(cfg(fakeFetch([], chamadas), []));
    await assert.rejects(() => l.abrirConversaWpp('5551999990000'), /fora do escopo/);
    await assert.rejects(() => l.extrairHistoricoWpp('5551999990000@s.whatsapp.net'), /fora do escopo/);
    assert.equal(chamadas.length, 0);
  });

  it('nome e telefone curto não são suportados e contato não permitido é recusado antes da rede', async () => {
    const chamadas: any[] = [];
    const l = criarLeituraWppEvolution(cfg(fakeFetch([reg('a', false, 'oi', 1764547200)], chamadas), ['5551999990000']));
    await assert.rejects(() => l.abrirConversaWpp('Maria'), /só por telefone/);
    await assert.rejects(() => l.abrirConversaWpp('5551888880000'), /fora do escopo/);
    assert.equal(chamadas.length, 0);
  });

  it('lê só o chat permitido, aceita variante sem o nono dígito, ordena e converte remetente', async () => {
    const chamadas: any[] = [];
    const l = criarLeituraWppEvolution(cfg(fakeFetch([reg('b', true, 'resposta', 1764547300), reg('a', false, 'oi', 1764547200), { key: { id: 'c' }, message: {}, messageTimestamp: 1 }], chamadas), ['5551999990000']));
    const c = await l.abrirConversaWpp('555199990000'); // sem o 9
    const h = await l.extrairHistoricoWpp(c.chatId);
    assert.deepEqual(h.map(m => [m.message_id, m.remetente, m.texto]), [['a', 'paciente', 'oi'], ['b', 'clinica', 'resposta']]);
    assert.ok(chamadas.every(x => x.method === 'POST' && x.url === 'http://ev/chat/findMessages/inst'));
    assert.match(h[0]!.data, /^\d{4}-\d{2}-\d{2}$/);
  });

  it('erro HTTP vira erro explícito, sem dado parcial', async () => {
    const l = criarLeituraWppEvolution(cfg(fakeFetch([], [], 500), ['5551999990000']));
    await assert.rejects(() => l.abrirConversaWpp('5551999990000'), /indisponível/);
  });
});
