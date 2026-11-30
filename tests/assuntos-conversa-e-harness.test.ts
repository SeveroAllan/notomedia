import { describe, expect, it, vi } from 'vitest';
import type pg from 'pg';
import { ScriptedModel, assistantMessage, functionCall } from '@openai/agents/testing';
import { responderAgente } from '../src/agente/agente.js';
import { criarServicoMemoriaConversa } from '../src/agente/memoria/gerenciar-memoria-conversa.js';
import type { MemoriaConversaRepositorio, MensagemMemoria, ResumoMemoria } from '../src/agente/memoria/memoria-repositorio.js';
import { criarWorkerAcoesAgendadas } from '../src/agente/worker-acoes-agendadas.js';

describe('Ciclo de vida de assuntos no harness (filtro de encerrados e deduplicação)', () => {
  it('remove assunto encerrado do histórico e dos resumos enviados ao LLM até o usuário citar novamente', async () => {
    const modelo = new ScriptedModel([
      [assistantMessage('Nenhuma pendência em aberto agora.')],
      [assistantMessage('Sobre a Nicole Kraemer, a busca completa anterior não encontrou nenhuma nota ou conversa.')]
    ]);

    const entradaBase = {
      profissionais: [{ id: 'm1', nome: 'Alice Xavier' }],
      contexto: [
        'Médico: Baixa a nota da Nicole Kraemer',
        'Noto: A busca direta pela Nicole Kraemer não encontrou nada.',
        'Médico: Tudo bem'
      ],
      memoriaLongoPrazo: [{
        periodo: '2026-11-26',
        resumo: '[2026-11-26] Médico: Manda link | [2026-11-26] Médico: Nicole Kraemer | [2026-11-26] Noto: A busca da Nicole Kraemer tá rodando',
        fatosCombinados: ['2026-11-26: Manda link', '2026-11-26: Nicole Kraemer']
      }],
      assuntosConversa: [
        {
          contaId: 'c1',
          assuntoChave: 'nicole kraemer',
          titulo: 'Nicole Kraemer',
          categoria: 'assunto_usuario' as const,
          estado: 'encerrado_sem_resultado' as const,
          resumoCurto: 'Busca completa não encontrou conversa nem nota.',
          followUpsEnviados: 0,
          ultimaMencaoEm: '2026-11-27T15:44:00.000Z',
          atualizadoEm: '2026-11-27T15:44:00.000Z'
        },
        {
          contaId: 'c1',
          assuntoChave: 'certificado a1',
          titulo: 'Certificado A1',
          categoria: 'assunto_usuario' as const,
          estado: 'aguardando_usuario' as const,
          resumoCurto: 'Aguardando envio do certificado A1.',
          followUpsEnviados: 0,
          ultimaMencaoEm: '2026-11-27T15:50:00.000Z',
          atualizadoEm: '2026-11-27T15:50:00.000Z'
        }
      ]
    };

    const r1 = await responderAgente(
      { ...entradaBase, texto: 'Tem pendências?' },
      { modeloTeste: modelo, consultarStatus: vi.fn(), onboardingAutonomo: {} }
    );
    expect(r1).toContain('Nenhuma pendência');
    const input1 = JSON.stringify(modelo.calls[0]?.request.input ?? '');
    expect(input1).not.toContain('Nicole Kraemer');
    expect(input1).toContain('Certificado A1');

    const r2 = await responderAgente(
      { ...entradaBase, texto: 'E da Nicole Kraemer, achou alguma coisa?' },
      { modeloTeste: modelo, consultarStatus: vi.fn(), onboardingAutonomo: {} }
    );
    expect(r2).toContain('Nicole Kraemer');
    const input2 = JSON.stringify(modelo.calls[1]?.request.input ?? '');
    expect(input2).toContain('Nicole Kraemer');
    modelo.assertComplete();
  });

  it('expõe ferramenta atualizar_assunto_conversa e evita compactação duplicada concorrente', async () => {
    const atualizarAssuntoConversa = vi.fn().mockResolvedValue({ ok: true, estado: 'encerrado_sem_resultado' as const });
    const modelo = new ScriptedModel([
      [functionCall('atualizar_assunto_conversa', {
        titulo: 'Nicole Kraemer',
        categoria: 'assunto_usuario',
        estado: 'encerrado_sem_resultado',
        resumoCurto: 'Busca completa sem resultado.'
      }, { callId: 'assunto-1' })],
      [assistantMessage('Não encontrei nenhuma nota ou conversa da Nicole Kraemer.')]
    ]);

    const diag: Array<{ ferramentas: Array<{ nome: string; codigo: string }> }> = [];
    const resp = await responderAgente(
      { texto: 'Conseguiu achar a Nicole Kraemer?', profissionais: [{ id: 'm1', nome: 'Alice Xavier' }] },
      {
        arquiteturaMultiagente: true,
        modeloTeste: modelo,
        consultarStatus: vi.fn(),
        aoDiagnostico: r => diag.push(r),
        onboardingAutonomo: { atualizarAssuntoConversa }
      }
    );
    expect(resp).toContain('Nicole Kraemer');
    expect(atualizarAssuntoConversa).toHaveBeenCalledTimes(1);
    expect(diag[0]?.ferramentas).toEqual(
      expect.arrayContaining([expect.objectContaining({ nome: 'atualizar_assunto_conversa', codigo: 'ASSUNTO_CONVERSA_ATUALIZADO' })])
    );

    const msgs: MensagemMemoria[] = [
      { id: 'm1', contaId: 'c1', autor: 'medico', texto: 'Oi', diaReferencia: '2026-11-26', criadoEm: '2026-11-26T10:00:00Z' }
    ];
    let resumosSalvos = 0;
    const repo: MemoriaConversaRepositorio = {
      async registrarMensagem() {},
      async listarNaoCompactadas() { return msgs; },
      async listarRecentesDoDiaOuJanela() { return []; },
      async salvarResumoEMarcarCompactadas(e) {
        resumosSalvos += 1;
        return {
          id: 'r1',
          contaId: e.contaId,
          periodoInicio: e.periodoInicio,
          periodoFim: e.periodoFim,
          resumo: e.resumo,
          fatosCombinados: e.fatosCombinados,
          totalMensagens: e.mensagemIds.length,
          criadoEm: '2026-11-27T10:00:00Z'
        } as ResumoMemoria;
      },
      async listarResumosRecentes() { return []; },
      async buscar() { return { resumosEncontrados: [], mensagensEncontradas: [] }; }
    };
    const servico = criarServicoMemoriaConversa({ repositorio: repo });
    await Promise.all([
      servico.compactarSeNecessario('c1', new Date('2026-11-27T10:00:00Z')),
      servico.compactarSeNecessario('c1', new Date('2026-11-27T10:00:00Z'))
    ]);
    expect(resumosSalvos).toBe(1);
  });

  it('bloqueia follow-up agendado se o assunto já estiver encerrado sem chamar LLM', async () => {
    const query = vi.fn(async (sql: string) => {
      if (sql.includes('from public.medicos')) return { rows: [{ id: 'm1', nome_completo: 'Alice Xavier' }] };
      if (sql.includes('from public.noto_assuntos_conversa')) {
        return {
          rows: [{
            id: 'a1',
            conta_id: 'c1',
            assunto_chave: 'nicole kraemer',
            titulo: 'Nicole Kraemer',
            categoria: 'assunto_usuario',
            estado: 'encerrado_sem_resultado',
            resumo_curto: 'Encerrado.',
            follow_ups_enviados: 0,
            ultimo_follow_up_em: null,
            ultima_mencao_em: '2026-11-27T15:00:00Z',
            encerrado_em: '2026-11-27T15:44:00Z',
            motivo_encerramento: 'Sem resultado',
            atualizado_em: '2026-11-27T15:44:00Z'
          }]
        };
      }
      return { rows: [], rowCount: 1 };
    });

    const modelo = new ScriptedModel([]);
    const enviar = vi.fn().mockResolvedValue(true);
    const worker = criarWorkerAcoesAgendadas({
      pool: { query } as unknown as pg.Pool,
      painelUrl: 'https://noto.test',
      modeloTeste: modelo,
      consultarStatusAgendas: vi.fn(),
      carregarContextoMemoria: vi.fn().mockResolvedValue(null),
      carregarMemoriaNucleo: vi.fn().mockResolvedValue(null),
      criarOnboardingAutonomo: () => ({}),
      enviarWhatsappContratante: enviar,
      registrarMensagemSaida: vi.fn()
    });

    const desfecho = await worker.processarAcaoReservada({
      id: 'acao-1',
      contaId: 'c1',
      telefoneContratante: '5551999990001',
      origem: 'assuntos_conversa',
      tipo: 'agendar_retorno_unico',
      motivo: 'followup_assunto_aberto',
      objetivo: 'Perguntar se continua ou encerra',
      alvo: 'nicole kraemer',
      chaveDedup: 'followup_assunto_aberto:nicole_kraemer',
      oportunidades: [],
      estado: 'em_execucao',
      executarEmIso: '2026-11-27T18:00:00Z',
      repetirACadaMin: null,
      execucoes: 0,
      maxExecucoes: 1,
      requerContato: true,
      condicaoParada: 'assunto_encerrado_ou_respondido'
    });

    expect(desfecho).toBe('concluida');
    expect(enviar).not.toHaveBeenCalled();
    modelo.assertComplete();
  });

  it('saudação pura "Oie!" não recebe histórico anterior de pendências no input da LLM e pergunta de pendência força consulta real', async () => {
    const modelo = new ScriptedModel([
      [assistantMessage('Oie, boa noite!')],
      [assistantMessage('Já conferi e não tem nenhuma pendência por aqui.')],
      [functionCall('consultar_emissoes_conta', { pacienteNome: null }, { callId: 'em-1' })],
      [assistantMessage('Olha, vi aqui que não tem nenhuma pendência agora.')]
    ]);
    const consultarEmissoesConta = vi.fn().mockResolvedValue({
      casos: [],
      notasEmitidasAdn: [{ pacienteNome: 'Maria', dataEmissao: '2026-10-13' }],
      totalNotasAdn: 1519
    });

    const rOi = await responderAgente(
      {
        texto: 'Oie!',
        profissionais: [{ id: 'm1', nome: 'Alice Xavier' }],
        contexto: [
          'Médico: Têm pendências',
          'Noto: Fila de emissão vazia, varredura completa sem pendências novas.'
        ],
        ultimaInteracaoIso: new Date(Date.now() - 62 * 60_000).toISOString()
      },
      { modeloTeste: modelo, consultarStatus: vi.fn(), onboardingAutonomo: {} }
    );
    expect(rOi).toBe('Oie, boa noite!');
    const inputOi = JSON.stringify(modelo.calls[0]?.request.input ?? '');
    expect(inputOi).not.toContain('Fila de emissão vazia');

    const rPend = await responderAgente(
      {
        texto: 'Tem pendência?',
        profissionais: [{ id: 'm1', nome: 'Alice Xavier' }],
        ultimaInteracaoIso: new Date(Date.now() - 26_000).toISOString()
      },
      {
        arquiteturaMultiagente: true,
        modeloTeste: modelo,
        consultarStatus: vi.fn(),
        onboardingAutonomo: { consultarEmissoesConta }
      }
    );
    expect(consultarEmissoesConta).toHaveBeenCalledTimes(1);
    const inputToolPend = JSON.stringify(modelo.calls[3]?.request.input ?? '');
    expect(inputToolPend).not.toContain('1519');
    expect(inputToolPend).not.toContain('2026-10-13');
    expect(rPend).toContain('não tem nenhuma pendência');
    modelo.assertComplete();
  });

  it('guardrail determinístico limpa telemetria volumétrica e "fila de emissão vazia" na saída final', async () => {
    const modelo = new ScriptedModel([
      [functionCall('consultar_emissoes_conta', { pacienteNome: null }, { callId: 'em-2' })],
      [assistantMessage('Fila de emissão vazia (0 casos pendentes), ADN com 1.519 notas já emitidas, as 10 mais recentes são de 13/10/2026 (competência setembro/outubro). Não tem nenhuma pendência nova.')]
    ]);
    const consultarEmissoesConta = vi.fn().mockResolvedValue({ casos: [], notasEmitidasAdn: [], totalNotasAdn: 1519 });

    const r = await responderAgente(
      {
        texto: 'Tem pendência?',
        profissionais: [{ id: 'm1', nome: 'Alice Xavier' }]
      },
      {
        arquiteturaMultiagente: true,
        modeloTeste: modelo,
        consultarStatus: vi.fn(),
        onboardingAutonomo: { consultarEmissoesConta }
      }
    );
    expect(r).not.toMatch(/1\.519|0 casos pendentes|10 mais recentes|ADN|vazia/i);
    expect(r).toContain('Não tem nenhuma pendência nova.');
    modelo.assertComplete();
  });

  it('saudação pura "Oi" não expõe ferramentas ao modelo (impossibilita busca acidental)', async () => {
    const modelo = new ScriptedModel([[assistantMessage('Oi, boa noite!')]]);
    const r = await responderAgente(
      { texto: 'Oi', profissionais: [{ id: 'm1', nome: 'Alice Xavier' }] },
      { arquiteturaMultiagente: true, modeloTeste: modelo, consultarStatus: vi.fn(), onboardingAutonomo: {} }
    );
    expect(r).toBe('Oi, boa noite!');
    expect(modelo.calls[0]?.request.tools ?? []).toHaveLength(0);
    modelo.assertComplete();
  });
});
