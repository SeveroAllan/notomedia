import assert from 'node:assert/strict';
import test from 'node:test';
import { leituraRealParaTurno, lerConfigLeituraReal } from './leitura-real-escopada.js';

const base = { ligada: true, telefoneProfissional: '5551981680978', contatosLiberados: ['5551999990001'], urlBase: 'http://x', apiKey: 'k' };

test('so liga para o remetente profissional (com ou sem o 9) e com tudo configurado', () => {
  assert.ok(leituraRealParaTurno(base, '5551981680978'));
  assert.ok(leituraRealParaTurno(base, '555181680978'));
  assert.equal(leituraRealParaTurno(base, '5551981936133'), null);
  assert.equal(leituraRealParaTurno({ ...base, ligada: false }, '5551981680978'), null);
  assert.equal(leituraRealParaTurno({ ...base, contatosLiberados: [] }, '5551981680978'), null);
  assert.equal(leituraRealParaTurno({ ...base, apiKey: '' }, '5551981680978'), null);
  assert.equal(leituraRealParaTurno({ ...base, telefoneProfissional: '' }, ''), null);
});

test('le so a instancia isolada do profissional e so o contato liberado; outro contato falha antes de qualquer rede', async () => {
  const chamadas: string[] = [];
  const fetchImpl = (async (url: string) => { chamadas.push(url); return { ok: true, json: async () => ({ messages: { records: [{ key: { id: 'a', fromMe: false }, message: { conversation: 'oi' }, messageTimestamp: 1764600000 }] } }) }; }) as never;
  const r = leituraRealParaTurno({ ...base, fetchImpl }, '5551981680978')!;
  await assert.rejects(() => r.fontes.abrirConversaWpp('5551888887777'), /fora do escopo/);
  assert.equal(chamadas.length, 0);
  const c = await r.fontes.abrirConversaWpp('5551999990001');
  assert.ok(chamadas[0]!.includes('harness_teste_5551981680978'));
  assert.equal((await r.fontes.extrairHistoricoWpp(c.chatId)).length, 1);
  await assert.rejects(() => r.fontes.extrairHistoricoWpp('5551888887777@s.whatsapp.net'), /fora do escopo/);
  assert.deepEqual(await r.fontes.consultarNotasPaciente('x'), []);
  assert.equal(r.capacidadesRuntime.fontes_dominio.conversas.fonte, 'real');
});

test('variaveis ausentes = desligado', () => {
  assert.equal(leituraRealParaTurno(lerConfigLeituraReal({}), '5551981680978'), null);
});

test('modo todas as conversas: sem lista, so turno do profissional, por telefone ou nome (inclui arquivadas), notas simuladas', async () => {
  const cfg = { ...base, contatosLiberados: [], todasConversas: true };
  assert.equal(leituraRealParaTurno(cfg, '5551981936133'), null);
  const chamadas: string[] = [];
  const fetchImpl = (async (url: string) => { chamadas.push(url); return { ok: true, json: async () => url.includes('findChats') ? [{ remoteJid: '5551777776666@s.whatsapp.net', pushName: 'Maria Arquivada', archive: true }] : { messages: { records: [{ key: { id: 'a', fromMe: true }, message: { conversation: 'oi' }, messageTimestamp: 1764600000 }] } } }; }) as never;
  const r = leituraRealParaTurno({ ...cfg, fetchImpl }, '555181680978')!;
  const c = await r.fontes.abrirConversaWpp('maria');
  assert.equal(c.chatId, '5551777776666@s.whatsapp.net');
  assert.equal((await r.fontes.extrairHistoricoWpp(c.chatId)).length, 1);
  assert.ok(chamadas.every(u => u.includes('harness_teste_5551981680978')));
});
