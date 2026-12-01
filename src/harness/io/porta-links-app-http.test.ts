import assert from 'node:assert/strict';
import test from 'node:test';
import { criarPortaLinksAppHttp, lerConfigLinksApp } from './porta-links-app-http.js';

const base = { baseUrl: 'https://app.invalid', token: 't', caminhos: { cadastro_profissionais: '/x' }, telefonesAutorizados: ['5551'] };
const ctx = (enviados: string[], ok = true) => ({ destinatario: '5551', enviarTexto: async (t: string) => { enviados.push(t); return ok; } });
const resp = (corpo: unknown, status = 200) => (async () => new Response(JSON.stringify(corpo), { status })) as typeof fetch;

test('sem config fica desligada e nao chama nada', async () => {
  assert.equal(lerConfigLinksApp({}, ['5551']), null);
  const r = await criarPortaLinksAppHttp(null).enviarLinkCadastroProfissionais(ctx([]));
  assert.deepEqual(r, { ok: false, motivo: 'indisponivel' });
});

test('sem caminho configurado responde indisponivel sem chamar', async () => {
  let n = 0;
  const p = criarPortaLinksAppHttp({ ...base, fetchFn: (async () => { n++; return new Response('{}'); }) as typeof fetch });
  assert.equal((await p.enviarLinkAgenda({ ...ctx([]), nomeAgenda: 'a' })).motivo, 'indisponivel');
  assert.equal(n, 0);
});

test('destinatario fora da allowlist nao chama nem envia', async () => {
  let n = 0; const env: string[] = [];
  const p = criarPortaLinksAppHttp({ ...base, fetchFn: (async () => { n++; return new Response('{}'); }) as typeof fetch });
  const r = await p.enviarLinkCadastroProfissionais({ ...ctx(env), destinatario: '9999' });
  assert.equal(r.motivo, 'destinatario_nao_autorizado');
  assert.equal(n + env.length, 0);
});

test('ok: URL e entregue pelo envio do harness e nao aparece no resultado', async () => {
  const env: string[] = [];
  const p = criarPortaLinksAppHttp({ ...base, fetchFn: resp({ ok: true, url: 'https://x.invalid/c/profissionais/tok' }) });
  const r = await p.enviarLinkCadastroProfissionais(ctx(env));
  assert.deepEqual(r, { ok: true });
  assert.deepEqual(env, ['https://x.invalid/c/profissionais/tok']);
});

test('falhas: http, sem url, envio falhou e rede caida', async () => {
  const mk = (f: typeof fetch) => criarPortaLinksAppHttp({ ...base, fetchFn: f });
  assert.equal((await mk(resp({}, 500)).enviarLinkCadastroProfissionais(ctx([]))).motivo, 'app_http_500');
  assert.equal((await mk(resp({ ok: true })).enviarLinkCadastroProfissionais(ctx([]))).motivo, 'resposta_sem_url');
  assert.equal((await mk(resp({ url: 'https://x.invalid/c/a' })).enviarLinkCadastroProfissionais(ctx([], false))).motivo, 'envio_whatsapp_falhou');
  assert.equal((await mk((async () => { throw new Error('boom'); }) as typeof fetch).enviarLinkCadastroProfissionais(ctx([]))).motivo, 'app_inalcancavel');
});
