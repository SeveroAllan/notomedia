import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { describe, it } from 'node:test';
import { criarManipuladorRotasHarnessStudio } from './rotas-harness-studio.js';
import { CheckpointerHarness } from './checkpointer-harness.js';

function chamar(handler: ReturnType<typeof criarManipuladorRotasHarnessStudio>, body: unknown) {
  const req = new EventEmitter() as any;
  req.url = '/api/harness/webhook/evolution';
  req.method = 'POST';
  let status = 0; let corpo = '';
  const res = { writeHead(s: number) { status = s; }, end(c: string) { corpo = c; } } as any;
  const p = handler(req, res);
  req.emit('data', Buffer.from(JSON.stringify(body)));
  req.emit('end');
  return p.then(() => ({ status, corpo: JSON.parse(corpo) as Record<string, unknown> }));
}
const msg = (jid: string, id: string) => ({ event: 'messages.upsert', data: { key: { remoteJid: jid, id, fromMe: false }, message: { conversation: 'texto de teste' } } });
const pres = (jid: string) => ({ event: 'presence.update', data: { id: jid, presences: { [jid]: { lastKnownPresence: 'composing' } } } });

describe('webhook Evolution: allowlist na borda', () => {
  function montar() {
    const eventos: string[] = [];
    const checkpointer = new CheckpointerHarness();
    const handler = criarManipuladorRotasHarnessStudio({
      checkpointer,
      bufferBaloes: { enfileirar: (b: any) => { eventos.push('enfileirar:' + b.remetenteWhatsapp); return { aceito: true }; }, registrarPresencaDigitando: (_t: string, r: string) => { eventos.push('presenca:' + r); } } as any,
      depsFluxo: { opcoesGuardrails: { telefonesAllowlist: ['5551981936133'] } } as any
    });
    return { handler, eventos, checkpointer };
  }

  it('descarta mensagem e presença de remetente não autorizado sem fila nem checkpoint', async () => {
    const { handler, eventos, checkpointer } = montar();
    for (const jid of ['555195611075@s.whatsapp.net', '16508702892@s.whatsapp.net']) {
      const r = await chamar(handler, msg(jid, 'a1'));
      assert.equal(r.status, 200);
      assert.equal(r.corpo.motivo, 'remetente_nao_autorizado');
      const p = await chamar(handler, pres(jid));
      assert.equal(p.corpo.motivo, 'remetente_nao_autorizado');
    }
    assert.deepEqual(eventos, []);
    assert.deepEqual(checkpointer.listarThreads(), []);
  });

  it('mantém o remetente autorizado, inclusive na variante sem o 9', async () => {
    const { handler, eventos } = montar();
    await chamar(handler, msg('5551981936133@s.whatsapp.net', 'b1'));
    await chamar(handler, msg('555181936133@s.whatsapp.net', 'b2'));
    assert.equal(eventos.length, 2);
  });
});
