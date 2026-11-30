import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import express from 'express';
import type pg from 'pg';
import { describe, expect, it, vi } from 'vitest';
import { ScriptedModel, assistantMessage, functionCall } from '@openai/agents/testing';
import { criarRouterWebhookAgente } from '../src/agente/webhook.js';
import { criarCoalescedorMensagens } from '../src/agente/coalescer-mensagens.js';
import { avaliarCortesiaTemporal } from '../src/agente/regras/cortesia-retomada-conversa.js';

function prepararWebhook(overrides: Record<string, unknown> = {}) {
  const query = vi.fn(async (sql: string) => {
    if (sql.includes('distinct conta_id')) return { rows: [{ conta_id: 'conta-a' }] };
    if (sql.includes('from medicos')) return { rows: [{ id: 'alice-id', nome_completo: 'Alice Souza' }] };
    throw new Error(`SQL não previsto: ${sql}`);
  });
  const enviar = vi.fn().mockResolvedValue(true);
  const marcarLida = vi.fn().mockResolvedValue(true);
  const reagir = vi.fn().mockResolvedValue(true);
  const presenca = vi.fn().mockResolvedValue(true);
  const consultarStatus = vi.fn().mockResolvedValue({
    tribemd: { salvo: true, conectada: true },
    amplimed: { salvo: false, conectada: false }
  });
  const app = express();
  app.use(express.json());
  app.use('/webhook/evolution', criarRouterWebhookAgente({
    pool: { query } as unknown as pg.Pool,
    ativo: true,
    envioAtivo: true,
    segredo: 'segredo-de-teste',
    instancia: 'notomed_assistente',
    allowlist: ['51999998888'],
    consultarStatus,
    enviar,
    marcarLida,
    reagir,
    presenca,
    ...overrides
  }));
  return { app, enviar, marcarLida, reagir, presenca };
}

async function comServidor(
  app: ReturnType<typeof express>,
  fn: (postar: (body: unknown) => Promise<Response>) => Promise<void>
) {
  const server = createServer(app);
  await new Promise<void>(r => server.listen(0, '127.0.0.1', r));
  const endereco = server.address() as AddressInfo;
  const postar = (body: unknown) => fetch(
    `http://127.0.0.1:${endereco.port}/webhook/evolution`,
    {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-webhook-secret': 'segredo-de-teste' },
      body: JSON.stringify(body)
    }
  );
  try {
    await fn(postar);
  } finally {
    await new Promise<void>(r => server.close(() => r()));
  }
}

describe('coalescência, triagem de baixa latência e cortesia de saudação', () => {
  it('agrupa rajada de balões sem marcar lida antes da janela fechar e preserva todas as chaves', async () => {
    const coalescedor = criarCoalescedorMensagens<{ id: string }>({ janelaMs: 40, maxEsperaMs: 200 });
    const [p1, p2] = await Promise.all([
      coalescedor.aguardar('c1', 'eu preciso disso', { id: 'm1' }),
      new Promise<ReturnType<typeof coalescedor.aguardar> extends Promise<infer R> ? R : never>(resolve => {
        setTimeout(() => { void coalescedor.aguardar('c1', 'pra emitir nota da Maria', { id: 'm2' }).then(resolve); }, 15);
      })
    ]);

    expect(p1).toEqual({ executar: false, textoUnificado: '', metadados: [] });
    expect(p2.executar).toBe(true);
    expect(p2.textoUnificado).toBe('eu preciso disso\npra emitir nota da Maria');
    expect(p2.metadados).toEqual([{ id: 'm1' }, { id: 'm2' }]);
  });

  it('saudação solta não envia visualizado nem digitando antes do modelo principal responder', async () => {
    const modeloTeste = new ScriptedModel([[assistantMessage('Oi, boa noite!')]]);
    const ordem: string[] = [];
    const marcarLida = vi.fn(async () => { ordem.push('marcarLida'); return true; });
    const presenca = vi.fn(async (_tel: string, estado: string) => { ordem.push(`presenca:${estado}`); return true; });
    const enviar = vi.fn(async (_tel: string, msg: string) => { ordem.push(`enviar:${msg}`); return true; });

    const { app } = prepararWebhook({
      modeloTeste,
      marcarLida,
      presenca,
      enviar
    });

    await comServidor(app, async postar => {
      const r = await postar({
        instance: 'notomed_assistente',
        event: 'messages.upsert',
        data: {
          key: { id: 'oi-1', remoteJid: '5551999998888@s.whatsapp.net', fromMe: false },
          message: { conversation: 'Oi' }
        }
      });
      expect(r.status).toBe(200);
    });

    expect(marcarLida).toHaveBeenCalledTimes(1);
    expect(ordem[0]).toBe('marcarLida');
    expect(ordem).not.toContain('presenca:available');
    expect(ordem.at(-1)).toBe('presenca:paused');
    expect(enviar).toHaveBeenCalledWith('5551999998888', 'Oi, boa noite!');
  });

  it('pedido operacional permanece silencioso (sem lida, digitando ou mensagem pronta) até o orquestrador responder', async () => {
    const modeloTeste = new ScriptedModel([[assistantMessage('A agenda da Alice está em dia.')]]);
    const ordem: string[] = [];
    const marcarLidaMock = vi.fn(async () => { ordem.push('marcarLida'); return true; });
    const reagirMock = vi.fn(async (_chave: unknown, emoji: string) => { ordem.push(`reagir:${emoji}`); return true; });
    const enviarMock = vi.fn(async (_tel: string, msg: string) => { ordem.push(`enviar:${msg}`); return true; });
    const { app } = prepararWebhook({
      modeloTeste,
      marcarLida: marcarLidaMock,
      reagir: reagirMock,
      presenca: vi.fn(async (_tel: string, estado: string) => { ordem.push(`presenca:${estado}`); return true; }),
      enviar: enviarMock
    });

    await comServidor(app, async postar => {
      const r = await postar({
        instance: 'notomed_assistente',
        event: 'messages.upsert',
        data: {
          key: { id: 'ped-1', remoteJid: '5551999998888@s.whatsapp.net', fromMe: false },
          message: { conversation: 'Consegue ver a agenda da Alice?' }
        }
      });
      expect(r.status).toBe(200);
    });

    expect(marcarLidaMock).toHaveBeenCalledTimes(1);
    expect(reagirMock).toHaveBeenCalledWith(expect.objectContaining({ id: 'ped-1' }), '🔎');
    expect(ordem).toEqual([
      'marcarLida',
      'reagir:🔎',
      'presenca:composing',
      'enviar:A agenda da Alice está em dia.',
      'presenca:paused'
    ]);
    expect(enviarMock).toHaveBeenCalledTimes(1);
  });

  it('agrupa rajada pelo webhook e marca todas as chaves como lidas apenas ao encerrar a janela', async () => {
    const modeloTeste = new ScriptedModel([[assistantMessage('Certo, já anotei tudo sobre a Maria.')]]);
    const marcarLida = vi.fn().mockResolvedValue(true);
    const { app, enviar } = prepararWebhook({
      modeloTeste,
      janelaCoalescenciaMs: 50,
      marcarLida
    });

    await comServidor(app, async postar => {
      const r1 = postar({
        instance: 'notomed_assistente',
        event: 'messages.upsert',
        data: {
          key: { id: 'burst-1', remoteJid: '5551999998888@s.whatsapp.net', fromMe: false },
          message: { conversation: 'oi nota da Maria' }
        }
      });
      await new Promise(r => setTimeout(r, 15));
      const r2 = postar({
        instance: 'notomed_assistente',
        event: 'messages.upsert',
        data: {
          key: { id: 'burst-2', remoteJid: '5551999998888@s.whatsapp.net', fromMe: false },
          message: { conversation: 'ela pagou no pix' }
        }
      });
      const [res1, res2] = await Promise.all([r1, r2]);
      expect(res1.status).toBe(200);
      expect(res2.status).toBe(200);
    });

    expect(marcarLida).toHaveBeenCalledTimes(2);
    expect(marcarLida).toHaveBeenNthCalledWith(1, expect.objectContaining({ id: 'burst-1' }));
    expect(marcarLida).toHaveBeenNthCalledWith(2, expect.objectContaining({ id: 'burst-2' }));
    expect(enviar).toHaveBeenCalledTimes(1);
  });

  it('orienta horário natural na madrugada sem impor frase fixa ou proibição rígida de saudação', () => {
    const av = avaliarCortesiaTemporal({
      agora: new Date('2026-11-27T05:30:00.000Z'), // 02:30 BRT (madrugada)
      ultimaInteracaoIso: '2026-11-25T15:00:00.000Z'
    });

    expect(av.ehMadrugada).toBe(true);
    expect(av.saudacao).toBe('Boa noite');
    expect(av.orientacaoCortesiaTurno).toContain('madrugada (noite)');
    expect(av.orientacaoCortesiaTurno).not.toContain('Oi, boa noite!');
    expect(av.orientacaoCortesiaTurno).not.toContain('Não pergunte "tudo bem?"');

    const avAtiva = avaliarCortesiaTemporal({
      agora: new Date('2026-11-27T21:54:35.000Z'),
      ultimaInteracaoIso: '2026-11-27T20:52:08.000Z'
    });
    expect(avAtiva.orientacaoCortesiaTurno).toContain('Responda diretamente ao que o usuário disse agora');
  });

  it('paused precoce dentro da janela inicial não antecipa disparo e agrupa balão seguinte ("Oii" + "Tudo bem?")', async () => {
    const coalescedor = criarCoalescedorMensagens<{ id: string }>({
      janelaInicialMs: 60,
      janelaRajadaMs: 80,
      gracaAposPausarMs: 10,
      ttlDigitandoMs: 250,
      maxEsperaMs: 400
    });

    coalescedor.registrarPresencaDigitando('c-pausa', true);
    const p1 = coalescedor.aguardar('c-pausa', 'Oii', { id: 'm1' });
    await new Promise(r => setTimeout(r, 10));
    // Pausa logo após o 1º balão (antes de completar janelaInicialMs=60): não pode disparar em 10ms!
    coalescedor.registrarPresencaDigitando('c-pausa', false);
    await new Promise(r => setTimeout(r, 25));
    const p2 = coalescedor.aguardar('c-pausa', 'Tudo bem?', { id: 'm2' });

    const [r1, r2] = await Promise.all([p1, p2]);
    expect(r1.executar).toBe(false);
    expect(r2.executar).toBe(true);
    expect(r2.textoUnificado).toBe('Oii\nTudo bem?');
  });

  it('coalescência em dois estágios responde rápido em mensagem única e estende quando chega rajada dentro do limite', async () => {
    const coalescedor = criarCoalescedorMensagens<{ id: string }>({
      janelaInicialMs: 20,
      janelaRajadaMs: 70,
      maxEsperaMs: 250
    });

    const t0 = Date.now();
    const unica = await coalescedor.aguardar('c-unica', 'Tem pendência hoje?', { id: 'u1' });
    expect(Date.now() - t0).toBeLessThan(65);
    expect(unica.executar).toBe(true);
    expect(unica.textoUnificado).toBe('Tem pendência hoje?');

    const [b1, b2, b3] = await Promise.all([
      coalescedor.aguardar('c-rajada', 'Oie!', { id: 'r1' }),
      new Promise<Awaited<ReturnType<typeof coalescedor.aguardar>>>(r => setTimeout(() => void coalescedor.aguardar('c-rajada', 'Tem uma nota', { id: 'r2' }).then(r), 10)),
      new Promise<Awaited<ReturnType<typeof coalescedor.aguardar>>>(r => setTimeout(() => void coalescedor.aguardar('c-rajada', 'da Maria pra emitir', { id: 'r3' }).then(r), 45))
    ]);
    expect(b1.executar).toBe(false);
    expect(b2.executar).toBe(false);
    expect(b3.executar).toBe(true);
    expect(b3.textoUnificado).toBe('Oie!\nTem uma nota\nda Maria pra emitir');
  });

  it('pesquisa em segundo plano envia apenas a fala real do orquestrador sem mensagem pronta prévia', async () => {
    const innerPesquisa = new ScriptedModel([[assistantMessage(JSON.stringify({
      ok: true,
      emAndamentoSegundoPlano: false,
      resumoExecutivo: 'Pesquisa concluída em background.',
      casos: [],
      printsCapturados: [],
      oportunidadesRelacionadas: [],
      proximaAcaoAutomatica: { deveAgendar: false, motivo: '' }
    }))]]);
    const modeloPesquisadorLento = {
      getResponse: async (req: Parameters<ScriptedModel['getResponse']>[0]) => {
        await new Promise(r => setTimeout(r, 45));
        return innerPesquisa.getResponse(req);
      },
      getStreamedResponse: (req: Parameters<ScriptedModel['getStreamedResponse']>[0]) =>
        innerPesquisa.getStreamedResponse(req)
    };
    const modeloTeste = new ScriptedModel([
      [functionCall('pesquisar_contexto_whatsapp', { objetivo: 'Ver pagamentos da Maria no WhatsApp' }, { callId: 'p1' })],
      [assistantMessage('Pesquisa iniciada em segundo plano.')]
    ]);
    const enviarMock = vi.fn().mockResolvedValue(true);
    const { app } = prepararWebhook({
      modeloTeste,
      enviar: enviarMock,
      onboardingAutonomo: () => ({
        pesquisaSubagentes: {
          habilitarSubagentesPesquisa: true,
          timeoutSincronoPesquisaMs: 10,
          modeloPesquisador: modeloPesquisadorLento,
          pesquisadorWhatsappDeps: {},
          aoContinuarPesquisaBackground: vi.fn()
        }
      })
    });

    await comServidor(app, async postar => {
      const r = await postar({
        instance: 'notomed_assistente',
        event: 'messages.upsert',
        data: {
          key: { id: 'bg-msg-1', remoteJid: '5551999998888@s.whatsapp.net', fromMe: false },
          message: { conversation: 'Olha no whatsapp da Maria' }
        }
      });
      expect(r.status).toBe(200);
    });

    expect(enviarMock).toHaveBeenCalledTimes(1);
    expect(enviarMock.mock.calls[0]?.[1]).not.toContain('Deixa eu ver, só um segundo');
  });

  it('presença "digitando" segura coalescência durante pausa longa e libera logo após "paused"', async () => {
    const modeloTeste = new ScriptedModel([[assistantMessage('Perfeito, já vi aqui sobre a Maria.')]]);
    const enviar = vi.fn().mockResolvedValue(true);
    const { app } = prepararWebhook({
      modeloTeste,
      enviar,
      janelaInicialCoalescenciaMs: 40,
      janelaRajadaCoalescenciaMs: 60,
      ttlDigitandoCoalescenciaMs: 250,
      maxEsperaCoalescenciaMs: 400,
      gracaAposPausarCoalescenciaMs: 20
    });

    await comServidor(app, async postar => {
      const pMsg1 = postar({
        instance: 'notomed_assistente',
        event: 'messages.upsert',
        data: {
          key: { id: 'p-typ-1', remoteJid: '5551999998888@s.whatsapp.net', fromMe: false },
          message: { conversation: 'Oie!' }
        }
      });
      await new Promise(r => setTimeout(r, 10));
      const rPres1 = await postar({
        instance: 'notomed_assistente',
        event: 'presence.update',
        data: {
          id: '5551999998888@s.whatsapp.net',
          presences: { '5551999998888@s.whatsapp.net': { lastKnownPresence: 'composing' } }
        }
      });
      expect(rPres1.status).toBe(200);
      await new Promise(r => setTimeout(r, 70));
      expect(enviar).not.toHaveBeenCalled();

      const pMsg2 = postar({
        instance: 'notomed_assistente',
        event: 'messages.upsert',
        data: {
          key: { id: 'p-typ-2', remoteJid: '5551999998888@s.whatsapp.net', fromMe: false },
          message: { conversation: 'A Maria já pagou a consulta?' }
        }
      });
      await new Promise(r => setTimeout(r, 15));
      await postar({
        instance: 'notomed_assistente',
        event: 'presence.update',
        data: {
          id: '5551999998888@s.whatsapp.net',
          presences: { '5551999998888@s.whatsapp.net': { lastKnownPresence: 'paused' } }
        }
      });
      const [res1, res2] = await Promise.all([pMsg1, pMsg2]);
      expect(res1.status).toBe(200);
      expect(res2.status).toBe(200);
    });

    expect(enviar).toHaveBeenCalledTimes(1);
    const inputMerged = JSON.stringify(modeloTeste.calls[0]?.request.input ?? '');
    expect(inputMerged).toContain('Oie!');
    expect(inputMerged).toContain('A Maria já pagou a consulta?');
    modeloTeste.assertComplete();
  });

  it('saudação curta ("Oi") e preâmbulo ("Desculpa incomodar.") aguardam janela estendida para agrupar continuação sem presence.update', async () => {
    const coalescedor = criarCoalescedorMensagens<{ id: string }>({
      janelaInicialMs: 25,
      janelaPreambuloMs: 110,
      janelaRajadaMs: 80,
      maxEsperaMs: 300
    });

    const [s1, s2] = await Promise.all([
      coalescedor.aguardar('c-oi', 'Oi', { id: 's1' }),
      new Promise<Awaited<ReturnType<typeof coalescedor.aguardar>>>(r => setTimeout(() => void coalescedor.aguardar('c-oi', 'Ta acordado?', { id: 's2' }).then(r), 55))
    ]);
    expect(s1.executar).toBe(false);
    expect(s2.executar).toBe(true);
    expect(s2.textoUnificado).toBe('Oi\nTa acordado?');

    const [p1, p2] = await Promise.all([
      coalescedor.aguardar('c-pre', 'Desculpa incomodar.', { id: 'm1' }),
      new Promise<Awaited<ReturnType<typeof coalescedor.aguardar>>>(r => setTimeout(() => void coalescedor.aguardar('c-pre', 'Ficou pendência hoje?', { id: 'm2' }).then(r), 55))
    ]);
    expect(p1.executar).toBe(false);
    expect(p2.executar).toBe(true);
    expect(p2.textoUnificado).toBe('Desculpa incomodar.\nFicou pendência hoje?');
  });

  it('assina presença silenciosamente e agrupa mensagens de @lid enquanto "recording"/"composing" com graça após "paused"', async () => {
    const modeloTeste = new ScriptedModel([[assistantMessage('Tudo certo, recebi tudo junto.')]]);
    const enviar = vi.fn().mockResolvedValue(true);
    const assinarPresenca = vi.fn().mockResolvedValue(true);
    const { app } = prepararWebhook({
      modeloTeste,
      enviar,
      assinarPresenca,
      janelaInicialCoalescenciaMs: 40,
      janelaPreambuloCoalescenciaMs: 60,
      janelaRajadaCoalescenciaMs: 60,
      ttlDigitandoCoalescenciaMs: 250,
      maxEsperaCoalescenciaMs: 500,
      gracaAposPausarCoalescenciaMs: 35
    });

    await comServidor(app, async postar => {
      const pMsg1 = postar({
        instance: 'notomed_assistente',
        event: 'messages.upsert',
        data: {
          key: {
            id: 'lid-1',
            remoteJid: '104647599636536@lid',
            remoteJidAlt: '5551999998888@s.whatsapp.net',
            fromMe: false
          },
          message: { conversation: 'Oi' }
        }
      });
      await new Promise(r => setTimeout(r, 15));
      const rPresRec = await postar({
        instance: 'notomed_assistente',
        event: 'presence.update',
        data: {
          id: '104647599636536:0@lid',
          presences: { '104647599636536:0@lid': { lastKnownPresence: 'recording' } }
        }
      });
      expect(rPresRec.status).toBe(200);
      await new Promise(r => setTimeout(r, 80));
      expect(enviar).not.toHaveBeenCalled();

      const pMsg2 = postar({
        instance: 'notomed_assistente',
        event: 'messages.upsert',
        data: {
          key: {
            id: 'lid-2',
            remoteJid: '104647599636536@lid',
            remoteJidAlt: '5551999998888@s.whatsapp.net',
            fromMe: false
          },
          message: { conversation: 'Tem nota pendente?' }
        }
      });
      await new Promise(r => setTimeout(r, 15));
      await postar({
        instance: 'notomed_assistente',
        event: 'presence.update',
        data: {
          id: '104647599636536:0@lid',
          presences: { '104647599636536:0@lid': { lastKnownPresence: 'paused' } }
        }
      });
      const [res1, res2] = await Promise.all([pMsg1, pMsg2]);
      expect(res1.status).toBe(200);
      expect(res2.status).toBe(200);
    });

    expect(assinarPresenca).toHaveBeenCalledTimes(1);
    expect(assinarPresenca).toHaveBeenCalledWith('5551999998888');
    expect(enviar).toHaveBeenCalledTimes(1);
    const inputMerged = JSON.stringify(modeloTeste.calls[0]?.request.input ?? '');
    expect(inputMerged).toContain('Oi\\nTem nota pendente?');
    modeloTeste.assertComplete();
  });
});
