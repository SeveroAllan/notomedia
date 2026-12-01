import assert from 'node:assert/strict';
import test from 'node:test';
import { criarPortaLinksAppHttp, lerConfigLinksApp } from './porta-links-app-http.js';

const base = { baseUrl: 'https://app.invalid', token: 't', caminhos: { cadastro_profissionais: '/x' }, destinatario: '5551', telefonesAutorizados: ['5551'] };

test('sem config fica desligada e nao chama nada', async () => {
  assert.equal(lerConfigLinksApp({}, '5551', ['5551']), null);
  const r = await criarPortaLinksAppHttp(null).enviarLinkCadastroProfissionais();
  assert.deepEqual(r, { ok: false, motivo: 'indisponivel' });
});

test('sem caminho configurado responde indisponivel sem chamar', async () => {
  let n = 0;
  const p = criarPortaLinksAppHttp({ ...base, fetchFn: (async () => { n++; return new Response('{}'); }) as typeof fetch });
  assert.equal((await p.enviarLinkAgenda({ nomeAgenda: 'a' })).motivo, 'indisponivel');
  assert.equal(n, 0);
});

test('destinatario fora da allowlist nao chama', async () => {
  let n = 0;
  const p = criarPortaLinksAppHttp({ ...base, destinatario: '9999', fetchFn: (async () => { n++; return new Response('{}'); }) as typeof fetch });
  assert.equal((await p.enviarLinkCadastroProfissionais()).motivo, 'destinatario_nao_autorizado');
  assert.equal(n, 0);
});

test('ok, erro http e rede caida viram resultado sem vazar url', async () => {
  const ok = criarPortaLinksAppHttp({ ...base, fetchFn: (async () => new Response('{"url":"https://segredo"}')) as typeof fetch });
  assert.deepEqual(await ok.enviarLinkCadastroProfissionais(), { ok: true });
  const e = criarPortaLinksAppHttp({ ...base, fetchFn: (async () => new Response('', { status: 500 })) as typeof fetch });
  assert.equal((await e.enviarLinkCadastroProfissionais()).motivo, 'app_http_500');
  const x = criarPortaLinksAppHttp({ ...base, fetchFn: (async () => { throw new Error('boom'); }) as typeof fetch });
  assert.equal((await x.enviarLinkCadastroProfissionais()).motivo, 'app_inalcancavel');
});
