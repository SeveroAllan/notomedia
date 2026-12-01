import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

const html = fs.readFileSync(new URL('../studio/studio-harness.html', import.meta.url), 'utf8');
const trecho = html.split('// ESCOLHA_THREAD_INICIO')[1]!.split('// ESCOLHA_THREAD_FIM')[1 - 1]!;
const escolher = new Function(`${trecho}; return escolherThreadStudio;`)() as (
  t: Array<{ thread_id: string; atualizado_em?: string }>, atual: string, vistos: Record<string, string>, seguir: boolean
) => { ordenadas: Array<{ thread_id: string }>; alvo: string };

const threads = [
  { thread_id: 'olheiro_noto:111', atualizado_em: '2026-12-01T01:08:20Z' },
  { thread_id: 'olheiro_noto:222', atualizado_em: '2026-12-01T03:52:02Z' },
  { thread_id: 'teste-x', atualizado_em: '2026-12-01T04:00:00Z' },
];

test('ao abrir, ordena por atualizacao e escolhe a conversa de WhatsApp mais recente', () => {
  const r = escolher(threads, 'studio-demo-1', {}, true);
  assert.equal(r.ordenadas[0]!.thread_id, 'teste-x');
  assert.equal(r.alvo, 'olheiro_noto:222');
});

test('segue a conversa que recebeu turno novo', () => {
  const vistos = { 'olheiro_noto:111': '2026-12-01T01:08:20Z', 'olheiro_noto:222': '2026-12-01T03:52:02Z' };
  const novas = threads.map(t => t.thread_id === 'olheiro_noto:111' ? { ...t, atualizado_em: '2026-12-01T05:00:00Z' } : t);
  assert.equal(escolher(novas, 'olheiro_noto:222', vistos, true).alvo, 'olheiro_noto:111');
});

test('sem mudanca ou com seguir desligado, mantem a thread atual', () => {
  const vistos = { 'olheiro_noto:111': '2026-12-01T01:08:20Z', 'olheiro_noto:222': '2026-12-01T03:52:02Z' };
  assert.equal(escolher(threads, 'olheiro_noto:111', vistos, true).alvo, 'olheiro_noto:111');
  assert.equal(escolher(threads, 'studio-demo-1', {}, false).alvo, 'studio-demo-1');
});
