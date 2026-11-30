import type pg from 'pg';
import { describe, expect, it, vi } from 'vitest';
import { ScriptedModel, assistantMessage, functionCall } from '@openai/agents/testing';
import { criarWorkerAcoesAgendadas } from '../src/agente/worker-acoes-agendadas.js';
import {
  MENSAGEM_FALHA_INSTABILIDADE_SIMPLES,
  simplificarFalhaFinal
} from '../src/agente/regras/simplificar-falha-final.js';

function criarBancoAcoesMemoria(maxExecucoes = 6) {
  const linhas: Array<{
    id: string;
    conta_id: string;
    telefone_contratante: string | null;
    origem: string;
    tipo: string;
    motivo: string;
    objetivo: string;
    alvo: string | null;
    chave_dedup: string;
    oportunidades: unknown[];
    estado: string;
    executar_em: string;
    repetir_a_cada_min: number | null;
    execucoes: number;
    max_execucoes: number;
    requer_contato: boolean;
    condicao_parada: string | null;
    ultimo_erro: string | null;
    criado_em: string;
    atualizado_em: string;
  }> = [];

  linhas.push({
    id: 'acao-loop-1',
    conta_id: 'conta-1',
    telefone_contratante: '5551999998888',
    origem: 'orquestrador',
    tipo: 'verificar_periodicamente',
    motivo: 'varredura_continuacao_pendente',
    objetivo: 'Conferir pagamentos da semana no WhatsApp',
    alvo: 'varredura_geral',
    chave_dedup: 'varredura_continuacao_pendente:varredura_geral',
    oportunidades: [],
    estado: 'agendada',
    executar_em: new Date(Date.now() - 1_000).toISOString(),
    repetir_a_cada_min: 60,
    execucoes: 0,
    max_execucoes: maxExecucoes,
    requer_contato: true,
    condicao_parada: null,
    ultimo_erro: null,
    criado_em: new Date().toISOString(),
    atualizado_em: new Date().toISOString()
  });

  const pool = {
    query: vi.fn(async (sql: string, params: unknown[] = []) => {
      if (sql.includes('from public.medicos')) return { rows: [{ id: 'm1', nome_completo: 'Dra. Alice' }] };
      if (sql.includes('from public.noto_acoes_agendadas') && sql.includes('limit $2')) {
        return { rows: linhas.filter(l => l.estado === 'agendada') };
      }
      if (sql.includes('with proximo as')) {
        const alvo = linhas.find(l => l.estado === 'agendada');
        if (!alvo) return { rows: [] };
        alvo.estado = 'em_execucao';
        return { rows: [alvo] };
      }
      if (sql.includes('update public.noto_acoes_agendadas') && sql.includes("estado = 'concluida'")) {
        const l = linhas.find(x => x.id === params[0]);
        if (l) { l.estado = 'concluida'; l.execucoes = Number(params[1]); }
        return { rows: [], rowCount: 1 };
      }
      if (sql.includes('update public.noto_acoes_agendadas') && sql.includes("estado = 'falhou'")) {
        const l = linhas.find(x => x.id === params[0]);
        if (l) { l.estado = 'falhou'; l.execucoes = Number(params[1]); l.ultimo_erro = String(params[2] ?? ''); }
        return { rows: [], rowCount: 1 };
      }
      if (sql.includes('update public.noto_acoes_agendadas') && sql.includes("estado = 'agendada'")) {
        const l = linhas.find(x => x.id === params[0]);
        if (l) { l.estado = 'agendada'; l.execucoes = Number(params[1]); }
        return { rows: [], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    })
  } as unknown as Pick<pg.Pool, 'query'>;

  return { pool, linhas };
}

describe('Bloqueio de falas durante retentativas e simplificação agressiva na falha total', () => {
  it('simplificarFalhaFinal só substitui quando esgotouTentativas é true', () => {
    expect(simplificarFalhaFinal('Achei a nota da Marina.', false)).toBe('Achei a nota da Marina.');
    expect(
      simplificarFalhaFinal('Erro técnico ao listar conversas (tentativa 6 de 6): WHATSAPP_WEB_DESCONECTADO.', true)
    ).toBe(MENSAGEM_FALHA_INSTABILIDADE_SIMPLES);
  });

  it('6 falhas seguidas: não envia nada nas tentativas 1..5 e envia 1 fala simples apenas na 6ª', async () => {
    const { pool, linhas } = criarBancoAcoesMemoria(6);
    const enviados: string[] = [];

    const turnosFalha = Array.from({ length: 6 }, (_, i) => [
      [functionCall('consultar_emissoes_conta', { pacienteNome: null }, { callId: `c${i}` })],
      [assistantMessage(`A varredura geral falhou tecnicamente agora: erro técnico ao carregar a lista de conversas na tentativa ${i + 1} de 6.`)]
    ]).flat();

    const worker = criarWorkerAcoesAgendadas({
      pool,
      painelUrl: 'https://noto.test',
      modeloTeste: new ScriptedModel(turnosFalha),
      consultarStatusAgendas: vi.fn().mockResolvedValue({
        tribemd: { salvo: false, conectada: false, conectadoEm: null },
        amplimed: { salvo: false, conectada: false, conectadoEm: null }
      }),
      carregarContextoMemoria: async () => null,
      carregarMemoriaNucleo: async () => null,
      criarOnboardingAutonomo: () => ({
        consultarEmissoesConta: async () => {
          throw new Error('WWEB_TIMEOUT');
        }
      }),
      enviarWhatsappContratante: async (_c, _t, txt) => {
        enviados.push(txt);
        return true;
      },
      registrarMensagemSaida: async () => undefined
    });

    for (let tentativa = 1; tentativa <= 5; tentativa++) {
      expect(await worker.processarProxima()).toBe(true);
      expect(enviados).toHaveLength(0);
    }

    expect(await worker.processarProxima()).toBe(true);
    expect(enviados).toHaveLength(1);
    expect(enviados[0]).toBe(MENSAGEM_FALHA_INSTABILIDADE_SIMPLES);
    expect(enviados[0]).toContain('vou continuando aqui');
    expect(enviados[0]).not.toMatch(/tentativa|varredura|api|whatsapp|adn|tenta de novo|sistema|não consegui concluir/i);
    expect(linhas[0]?.execucoes).toBe(6);
  });

  it('4 falhas seguidas de sucesso na 5ª: silêncio total de 1..4 e apenas resultado final na 5ª', async () => {
    const { pool } = criarBancoAcoesMemoria(6);
    const enviados: string[] = [];
    let chamada = 0;

    const worker = criarWorkerAcoesAgendadas({
      pool,
      painelUrl: 'https://noto.test',
      modeloTeste: new ScriptedModel([
        [functionCall('consultar_emissoes_conta', { pacienteNome: null }, { callId: 't1' })],
        [assistantMessage('Erro técnico ao consultar notas agora (tentativa 1 de 6).')],
        [functionCall('consultar_emissoes_conta', { pacienteNome: null }, { callId: 't2' })],
        [assistantMessage('Erro técnico ao consultar notas agora (tentativa 2 de 6).')],
        [functionCall('consultar_emissoes_conta', { pacienteNome: null }, { callId: 't3' })],
        [assistantMessage('Erro técnico ao consultar notas agora (tentativa 3 de 6).')],
        [functionCall('consultar_emissoes_conta', { pacienteNome: null }, { callId: 't4' })],
        [assistantMessage('Erro técnico ao consultar notas agora (tentativa 4 de 6).')],
        [functionCall('consultar_emissoes_conta', { pacienteNome: null }, { callId: 't5' })],
        [assistantMessage('Achei o pagamento da Marina (R$ 400). Posso emitir a nota?')]
      ]),
      consultarStatusAgendas: vi.fn().mockResolvedValue({
        tribemd: { salvo: false, conectada: false, conectadoEm: null },
        amplimed: { salvo: false, conectada: false, conectadoEm: null }
      }),
      carregarContextoMemoria: async () => null,
      carregarMemoriaNucleo: async () => null,
      criarOnboardingAutonomo: () => ({
        consultarEmissoesConta: async () => {
          chamada++;
          if (chamada <= 4) throw new Error('WWEB_TIMEOUT');
          return [];
        }
      }),
      enviarWhatsappContratante: async (_c, _t, txt) => {
        enviados.push(txt);
        return true;
      },
      registrarMensagemSaida: async () => undefined
    });

    for (let i = 1; i <= 4; i++) {
      expect(await worker.processarProxima()).toBe(true);
      expect(enviados).toHaveLength(0);
    }

    expect(await worker.processarProxima()).toBe(true);
    expect(enviados).toHaveLength(1);
    expect(enviados[0]).toBe('Achei o pagamento da Marina (R$ 400). Posso emitir a nota?');
    expect(enviados[0]).not.toMatch(/tentativa|erro/i);
  });
});
