import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { DIGITANDO_MS, EMOJI_REACAO, sinalizarInicioResposta } from './sinais-resposta.js';
import type { PortaCanalEvolution } from './adaptador-evolution-docker.js';

const canal = (eventos: string[], falhar?: string): PortaCanalEvolution => ({
  async marcarComoLido({ mensagens }) { eventos.push(`lido:${mensagens.map(m => m.id).join(',')}`); if (falhar === 'lido') throw new Error('x'); },
  async reagir({ mensagem, emoji }) { eventos.push(`reacao:${mensagem.id}:${emoji}`); if (falhar === 'reacao') throw new Error('x'); },
  async sinalizarDigitando({ duracaoMs }) { eventos.push(`digitando:${duracaoMs}`); },
  async enviarTexto() { return { ok: true }; },
  async enviarMidiaBase64() { return { ok: true }; }
});

describe('sinais de resposta', () => {
  it('marca lido, reage à última mensagem e digita', async () => {
    const eventos: string[] = [];
    await sinalizarInicioResposta({ canal: canal(eventos), telefone: '5551', mensagens: [{ id: 'm1' }, { id: 'm2', remoteJid: '1@lid' }] });
    assert.deepEqual(eventos.sort(), [`digitando:${DIGITANDO_MS}`, 'lido:m1,m2', `reacao:m2:${EMOJI_REACAO}`].sort());
  });

  it('falha de um sinal não impede os outros', async () => {
    const eventos: string[] = [];
    await sinalizarInicioResposta({ canal: canal(eventos, 'lido'), telefone: '5551', mensagens: [{ id: 'm1' }] });
    assert.ok(eventos.some(e => e.startsWith('digitando')));
    assert.ok(eventos.some(e => e.startsWith('reacao')));
  });

  it('sem canal ou sem mensagem não faz nada', async () => {
    await sinalizarInicioResposta({ canal: undefined, telefone: '5551', mensagens: [{ id: 'm1' }] });
    const eventos: string[] = [];
    await sinalizarInicioResposta({ canal: canal(eventos), telefone: '5551', mensagens: [] });
    assert.deepEqual(eventos, []);
  });
});
