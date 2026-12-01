import assert from 'node:assert/strict';
import test from 'node:test';
import { z } from 'zod';
import { criarClienteNvidiaUltra } from './cliente-nvidia-ultra.js';

test('modelo @cf/ usa endpoint Cloudflare, token Cloudflare e sem parâmetros de raciocínio da NVIDIA', async () => {
  const original = globalThis.fetch;
  let url = ''; let auth = ''; let corpo: Record<string, unknown> = {};
  globalThis.fetch = (async (u: string, init: RequestInit) => {
    url = u; auth = String((init.headers as Record<string, string>)['Authorization']); corpo = JSON.parse(String(init.body));
    return new Response(JSON.stringify({ choices: [{ message: { content: '{"ok":true}' } }], usage: { prompt_tokens: 1, completion_tokens: 1 } }), { status: 200 });
  }) as typeof fetch;
  try {
    const c = criarClienteNvidiaUltra({ apiKeyPrincipal: 'nv', cloudflare: { accountId: 'acc', apiToken: 'cf-token' } });
    const r = await c.gerarJson({ modelo: '@cf/openai/gpt-oss-20b', systemPrompt: 's', userPrompt: 'u', schema: z.object({ ok: z.boolean() }) });
    assert.equal(r.dados.ok, true);
    assert.equal(url, 'https://api.cloudflare.com/client/v4/accounts/acc/ai/v1/chat/completions');
    assert.equal(auth, 'Bearer cf-token');
    assert.equal('chat_template_kwargs' in corpo, false);
    assert.equal(corpo['reasoning_effort'], 'low');
    await assert.rejects(criarClienteNvidiaUltra({ apiKeyPrincipal: 'nv' }).gerarJson({ modelo: '@cf/openai/gpt-oss-20b', systemPrompt: 's', userPrompt: 'u', schema: z.object({}) }), /Cloudflare ausente/);
  } finally { globalThis.fetch = original; }
});
