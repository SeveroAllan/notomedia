import { afterEach, describe, expect, it, vi } from 'vitest';
import type pg from 'pg';
import { ScriptedModel, assistantMessage, functionCall } from '@openai/agents/testing';
import {
  adaptarTextoAoTratamento,
  analisarEmocaoMensagem
} from '../src/agente/regras/analisar-emocao-mensagem.js';
import { reacaoContextual } from '../src/agente/baloes.js';
import { EvolutionApiClient } from '../src/io/evolution/evolution-api-client.js';
import { criarControladorParciaisTurno } from '../src/agente/controlador-parciais-turno.js';
import {
  higienizarComunicacaoProfissional,
  removerFrasesJaDitasNosParciais
} from '../src/agente/regras/higienizar-comunicacao-profissional.js';
import { criarFerramentasPesquisaSubagentes } from '../src/agente/ferramentas-pesquisa-subagentes.js';
import { despertarOrquestradorComDossie } from '../src/agente/despertar-orquestrador-pesquisa.js';
import { responderAgente } from '../src/agente/agente.js';
import { construirInstrucoesOrquestradorSdk } from '../src/agente/prompts/construir-instrucoes-orquestrador.js';
import { avaliarCortesiaTemporal } from '../src/agente/regras/cortesia-retomada-conversa.js';
import { criarOrquestradorInvestigacaoConta } from '../src/agente/orquestrar-investigacao-conta.js';
import type { DependenciasOnboardingAutonomo } from '../src/agente/ferramentas-onboarding-autonomo.js';
import {
  PROXIMA_ACAO_NENHUMA,
  type DossiePesquisaWhatsapp
} from '../src/agente/subagentes/contratos-pesquisa.js';

function criarDossieNatielle(): DossiePesquisaWhatsapp {
  return {
    ok: true,
    emAndamentoSegundoPlano: false,
    resumoExecutivo: 'Natielle Carneiro pagou R$ 25 em 09/11 sem nota emitida; falta data da consulta.',
    casos: [
      {
        alvo: {
          remoteJid: '5551988887777@s.whatsapp.net',
          telefone: '5551988887777',
          nomeContato: 'Natielle Carneiro da Silva Veiga',
          pagadorNome: 'Natielle Carneiro da Silva Veiga'
        },
        consulta: {
          dataConsultaIso: null,
          confiancaData: 'nenhuma',
          vinculoPagamento: 'indefinido',
          datasCandidatas: [],
          hipoteseData: null,
          justificativaCurta: 'Histórico sem data da consulta.'
        },
        valores: {
          valorReferenciaCentavos: 2_500,
          origemValorReferencia: 'comprovante',
          valorComprovanteCentavos: 2_500,
          exigeConsultaContratantePorValorMenor: false,
          detalheDivergencia: null
        },
        comprovante: {
          mensagemId: 'msg-natielle-1',
          dataPagamentoIso: '2026-11-09',
          identificadorTransacao: 'pix-1'
        },
        tomador: {
          nomeCompletoCivil: 'Natielle Carneiro da Silva Veiga',
          cpfEncontrado: false,
          cpfMascarado: null,
          email: null,
          cep: null,
          origemDadosTomador: null,
          pagadorEhTerceiro: false
        },
        provaExaustao: {
          fontesConsultadas: [
            { fonte: 'historico_texto_whatsapp', status: 'nao_encontrado', motivoIndisponibilidade: null, observacao: 'Sem data' }
          ],
          esgotouTodasFontesAlcancaveis: true,
          lacunasIrresolutas: ['data_consulta'],
          fontesBloqueadasSemAcesso: []
        }
      }
    ],
    oportunidadesRelacionadas: [],
    proximaAcaoAutomatica: PROXIMA_ACAO_NENHUMA
  };
}

describe('emoção pré-LLM, presença contínua, parciais e deduplicação de despertar', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('classifica emoções, tratamento tu/você e necessidade de abertura imediata antes da LLM', () => {
    const tuPergunta = analisarEmocaoMensagem('Tu consegue ver se tem alguém sem nota para emitir?');
    expect(tuPergunta.emocaoPrincipal).toBe('duvida_inseguro');
    expect(tuPergunta.tratamento).toBe('tu');
    expect(tuPergunta.requerRespostaImediata).toBe(true);
    expect(tuPergunta.posturaRecomendada).toContain('2ª pessoa (tu)');
    expect(tuPergunta.intencaoAbertura).toContain('calma e clareza');

    const urgente = analisarEmocaoMensagem('Paciente esperando na recepção, preciso da nota urgente agora!');
    expect(urgente.emocaoPrincipal).toBe('urgente');
    expect(urgente.intensidade).toBe('alta');
    expect(urgente.requerRespostaImediata).toBe(true);
    expect(urgente.intencaoAbertura).toContain('agindo agora');

    const irritado = analisarEmocaoMensagem('Tu já me pediu isso de novo, não funciona, tô perdendo tempo!');
    expect(irritado.emocaoPrincipal).toBe('irritado_frustrado');
    expect(irritado.tratamento).toBe('tu');
    expect(irritado.posturaRecomendada).toContain('2ª pessoa (tu)');

    const ansioso = analisarEmocaoMensagem('Tô preocupada com multa do fisco, será que deu problema?');
    expect(ansioso.emocaoPrincipal).toBe('ansioso_preocupado');

    const autoritario = analisarEmocaoMensagem('Emite a nota de hoje agora');
    expect(autoritario.emocaoPrincipal).toBe('autoritario_direto');

    const saudacao = analisarEmocaoMensagem('Oi');
    expect(saudacao.requerRespostaImediata).toBe(false);

    expect(adaptarTextoAoTratamento('Já tô conferindo isso para você agora.', 'tu')).toBe(
      'Já tô conferindo isso para ti agora.'
    );

    const tuSobreContextoVoce = analisarEmocaoMensagem(
      'Mas tu não clicou e abriu uma por uma?',
      ['Médico: O seu sistema funciona?', 'Médico: Voce consegue ver?']
    );
    expect(tuSobreContextoVoce.tratamento).toBe('tu');
  });

  it('reage corretamente à pergunta com emitir (🔎) e ajusta reação por emoção', () => {
    expect(
      reacaoContextual('Tu consegue ver se tem alguém sem nota para emitir?', {
        seletiva: true,
        emocao: 'duvida_inseguro'
      })
    ).toBe('🔎');

    expect(
      reacaoContextual('Preciso disso agora mesmo', {
        seletiva: true,
        emocao: 'urgente'
      })
    ).toBe('👀');

    expect(
      reacaoContextual('Muito obrigado', {
        seletiva: true,
        emocao: 'irritado_frustrado'
      })
    ).toBe('👀');
  });

  it('EvolutionApiClient envia delay 12000ms para composing e 0ms para paused', async () => {
    const chamadas: Array<{ url: string; body: Record<string, unknown> }> = [];
    vi.stubGlobal('fetch', vi.fn(async (url, init) => {
      chamadas.push({
        url: String(url),
        body: JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>
      });
      return new Response('{}', { status: 200 });
    }));

    const client = new EvolutionApiClient('https://evolution.invalid', 'api-key', 'otp', 'otp');
    expect(await client.enviarPresenca('assistente', '5551999998888', 'composing')).toBe(true);
    expect(await client.enviarPresenca('assistente', '5551999998888', 'paused')).toBe(true);

    expect(chamadas[0]).toEqual({
      url: 'https://evolution.invalid/chat/sendPresence/assistente',
      body: { number: '5551999998888', presence: 'composing', delay: 12000 }
    });
    expect(chamadas[1]).toEqual({
      url: 'https://evolution.invalid/chat/sendPresence/assistente',
      body: { number: '5551999998888', presence: 'paused', delay: 0 }
    });
  });

  it('dispara reação de demora, confirmação imediata em tu e cadência/dedup de parciais', async () => {
    const leituraEmocional = analisarEmocaoMensagem('Tu consegue conferir as notas?');
    const enviados: string[] = [];
    let reacoes = 0;
    let composings = 0;

    const ctrl = criarControladorParciaisTurno({
      leituraEmocional,
      permitirTextoDeAndamento: true,
      atrasoConfirmacaoMs: 15,
      intervaloMinimoParcialMs: 40,
      enviarBalao: async msg => {
        enviados.push(msg);
        return true;
      },
      garantirReacaoDemora: async () => { reacoes++; },
      manterComposing: async () => { composings++; }
    });

    ctrl.iniciarWatchdog();
    await new Promise(r => setTimeout(r, 75));

    expect(reacoes).toBe(1);
    expect(enviados).toHaveLength(1);
    expect(enviados[0]).toContain('pra ti');
    expect(composings).toBe(1);

    // Aguarda janela mínima passar para permitir parcial seguinte; bloqueia rápida e duplicada
    expect(await ctrl.emitirParcial('Tô olhando os comprovantes recebidos nos últimos dias pra ti.')).toBe(true);
    expect(await ctrl.emitirParcial('Segunda parcial rápida demais para passar.')).toBe(false);
    await new Promise(r => setTimeout(r, 60));
    expect(await ctrl.emitirParcial('Tô olhando os comprovantes recebidos nos últimos dias pra ti.')).toBe(false);

    const finais = await ctrl.encerrar();
    expect(finais).toHaveLength(2);
  });

  it('remove jargões internos (ADN / cruzar comprovantes) e falas já ditas em parciais', () => {
    const higienizado = higienizarComunicacaoProfissional(
      'Iniciei a busca para cruzar comprovantes com as notas do ADN. A agenda física não tem atendimentos disponíveis para conferência aqui. De que dia foi o atendimento?'
    );
    expect(higienizado).not.toContain('ADN');
    expect(higienizado).not.toContain('cruzar comprovantes');
    expect(higienizado).not.toContain('não tem atendimentos disponíveis para conferência aqui');
    expect(higienizado).toContain('De que dia foi o atendimento?');

    const semJargaoBastidor = higienizarComunicacaoProfissional(
      'Fiz a varredura completa e tentei cruzar tudo com segurança na fila local de emissão.'
    );
    expect(semJargaoBastidor).not.toMatch(/varredura completa|cruzar tudo com segurança|fila local de emissão/i);

    const semRepetir = removerFrasesJaDitasNosParciais(
      'Tô olhando os comprovantes recebidos nos últimos dias pra ti. Achei a Natielle em 09/11 por R$ 25.',
      ['Tô olhando os comprovantes recebidos nos últimos dias pra ti.']
    );
    expect(semRepetir).toBe('Achei a Natielle em 09/11 por R$ 25.');
  });

  it('trava segunda pesquisa no mesmo turno após overflow para segundo plano', async () => {
    const modeloLento = new ScriptedModel([
      [functionCall('varrer_comprovantes_sem_nota', { dias: 30 }, { callId: 'v1' })],
      [assistantMessage(JSON.stringify({
        ok: true,
        emAndamentoSegundoPlano: false,
        resumoExecutivo: 'Fim',
        casos: [],
        printsCapturados: [],
        oportunidadesRelacionadas: [],
        proximaAcaoAutomatica: PROXIMA_ACAO_NENHUMA
      }))]
    ]);
    const varrerComprovantes = vi.fn(async () => {
      await new Promise(r => setTimeout(r, 60));
      return { ok: true, periodoDias: 30, conversasAnalisadas: 1, comprovantesEncontrados: 0, jaComNota: 0, pendentesSemNota: [] };
    });
    const consultarAgendaAtendimentos = vi.fn();
    let backgroundIniciado = false;
    const tools = criarFerramentasPesquisaSubagentes(
      {
        habilitarSubagentesPesquisa: true,
        modeloPesquisador: modeloLento,
        timeoutSincronoPesquisaMs: 10,
        pesquisadorWhatsappDeps: { varrerComprovantes },
        pesquisadorAgendaDeps: { consultarAgendaAtendimentos },
        aoIniciarBackground: () => { backgroundIniciado = true; },
        aoContinuarPesquisaBackground: () => undefined
      },
      vi.fn()
    );

    const wppTool = tools.find(t => t.name === 'pesquisar_contexto_whatsapp')! as unknown as {
      invoke: (ctx: unknown, input: string) => Promise<string>;
    };
    const agendaTool = tools.find(t => t.name === 'pesquisar_contexto_agenda')! as unknown as {
      invoke: (ctx: unknown, input: string) => Promise<string>;
    };

    const lerSaida = (v: unknown) => (typeof v === 'string' ? JSON.parse(v) : v) as Record<string, unknown>;
    const out1 = lerSaida(await wppTool.invoke(undefined, JSON.stringify({ objetivo: 'Varrer 30 dias' })));
    const out2 = lerSaida(await wppTool.invoke(undefined, JSON.stringify({ objetivo: 'Tentar de novo' })));
    const outAgenda = lerSaida(await agendaTool.invoke(undefined, JSON.stringify({ objetivo: 'Consultar agenda' })));

    expect(out1.emAndamentoSegundoPlano).toBe(true);
    expect(out2.emAndamentoSegundoPlano).toBe(true);
    expect(outAgenda.ok).toBe(true);
    expect(backgroundIniciado).toBe(true);
    expect(varrerComprovantes).toHaveBeenCalledTimes(1);
    expect(consultarAgendaAtendimentos).not.toHaveBeenCalled();
  });

  it('despertarOrquestradorComDossie preserva tratamento tu, evita repetir turno recente e deduplica segundo despertar', async () => {
    const enviadas: string[] = [];
    const poolStub = {
      query: vi.fn(async () => ({ rows: [{ id: 'med-1', nome_completo: 'Dra. Alice Xavier' }] }))
    } as unknown as pg.Pool;
    const onboardingStub = {} as DependenciasOnboardingAutonomo;
    const modeloTeste = new ScriptedModel([
      [assistantMessage('Achei o pagamento de R$ 25 para você em 09/11. Posso emitir?')]
    ]);

    const depsDespertar = {
      pool: poolStub,
      painelUrl: 'https://app.noto.local',
      modeloTeste,
      janelaDeduplicacaoMs: 120_000,
      carregarContextoMemoria: async () => ({
        turnosCurtoPrazo: [
          'Médico: Tu consegue ver se tem alguém sem nota para emitir?',
          'Noto: Tô olhando os comprovantes recebidos nos últimos dias pra ti.'
        ],
        resumosLongoPrazo: [],
        ultimaInteracaoEm: new Date().toISOString()
      }),
      carregarMemoriaNucleo: async () => null,
      consultarStatusAgendas: async () => ({
        tribemd: { salvo: false, conectada: false },
        amplimed: { salvo: false, conectada: false }
      }),
      criarOnboardingAutonomo: () => onboardingStub,
      registrarMensagemSaida: async () => undefined,
      enviarWhatsappContratante: async (_contaId: string, _tel: string, texto: string) => {
        enviadas.push(texto);
        return true;
      }
    };

    const entrada = {
      contaId: 'conta-dedup-test',
      telefoneContratante: '5551999998888',
      gatilho: 'pedido_usuario' as const,
      dossie: criarDossieNatielle(),
      promptOriginal: 'Verificar se você tem pagamento sem nota'
    };

    await despertarOrquestradorComDossie(depsDespertar, entrada);
    await despertarOrquestradorComDossie(depsDespertar, entrada);

    expect(enviadas).toHaveLength(1);
    expect(enviadas[0]).toContain('para ti');
    expect(enviadas[0]).not.toContain('para você');
  });

  it('responderAgente injeta leituraEmocional, bloqueia repetição de parcial no mesmo turno e respeita tratamento tu', async () => {
    const modeloTeste = new ScriptedModel([
      [assistantMessage('Tô olhando os comprovantes agora. Encontrei um pagamento de R$ 25 para você. De que dia foi?')]
    ]);
    const resposta = await responderAgente(
      {
        texto: 'Tu consegue conferir isso?',
        profissionais: [{ id: 'med-1', nome: 'Dra. Alice' }],
        contexto: ['Médico: Tu consegue ver se tem alguém sem nota?'],
        parciaisJaEnviadas: ['Tô olhando os comprovantes agora.']
      },
      {
        modeloTeste,
        consultarStatus: async () => ({
          tribemd: { salvo: false, conectada: false },
          amplimed: { salvo: false, conectada: false }
        })
      }
    );

    expect(resposta).not.toContain('Tô olhando os comprovantes agora.');
    expect(resposta).toContain('para ti');
  });

  it('usa abordagem semântica sem frases-modelo literais nas instruções e orientações à LLM', () => {
    const leitura = analisarEmocaoMensagem('Tu consegue ver se tem alguém pendente?');
    expect(leitura.posturaRecomendada).not.toMatch(/"(?:tu\/pra ti|Claro!|Tudo bem\?)"/);

    const cortesia = avaliarCortesiaTemporal({
      agora: new Date('2026-11-23T21:30:00-03:00'),
      ultimaInteracaoIso: new Date('2026-11-23T15:00:00-03:00').toISOString(),
      nomeProfissional: 'Dra. Alice Xavier'
    });
    expect(cortesia.orientacaoCortesiaTurno).toContain('Alice');
    expect(cortesia.orientacaoCortesiaTurno).not.toContain('Boa noite, Alice! Tudo bem?');
    expect(cortesia.orientacaoCortesiaTurno).not.toContain('Como estão as coisas?');

    const prompt = construirInstrucoesOrquestradorSdk(
      {
        texto: 'Vê o que falta',
        profissionais: [],
        leituraEmocional: leitura
      },
      { multiagente: true }
    );
    expect(prompt).not.toContain('Claro!');
    expect(prompt).not.toContain('como sua agenda é física, sigo direto pelos comprovantes');
  });

  it('nunca silencia falha de background overflow e reaproveita varredura já ativa em cobrança do usuário', async () => {
    const conclusoes: Array<{ ok: boolean; resumoExecutivo: string }> = [];
    const poolStub = {
      query: vi.fn(async (sql: string) => {
        if (sql.includes('insert into public.noto_trabalhos_investigacao')) {
          return { rows: [{ id: 'job-1' }] };
        }
        return { rows: [] };
      })
    } as unknown as pg.Pool;

    const evolutionStub = {
      listarMensagensMidia: vi.fn(async () => []),
      listarContatosChats: vi.fn(async () => []),
      listarHistoricoCompletoConversa: vi.fn(async () => ({ mensagensTexto: [], documentosPdf: [] })),
      obterBase64MensagemMidia: vi.fn(async () => null)
    } as unknown as Pick<
      EvolutionApiClient,
      'listarMensagensMidia' | 'listarContatosChats' | 'listarHistoricoCompletoConversa' | 'obterBase64MensagemMidia'
    >;

    const orq = criarOrquestradorInvestigacaoConta({
      pool: poolStub,
      evolution: evolutionStub,
      chaveCriptografia: 'chave',
      pepper: 'pepper',
      aoConcluirParaOrquestrador: async ev => {
        conclusoes.push({ ok: ev.dossie.ok, resumoExecutivo: ev.dossie.resumoExecutivo });
      }
    });

    let rejeitarPromessa!: (e: Error) => void;
    const promessaLenta = new Promise<DossiePesquisaWhatsapp>((_res, rej) => {
      rejeitarPromessa = rej;
    });

    const pOverflow = orq.registrarPromessaOverflow({
      contaId: 'conta-overflow-1',
      telefoneContratante: '5551999998888',
      promptPesquisa: 'Varrer 3 meses',
      promessa: promessaLenta
    });

    await new Promise(r => setTimeout(r, 15));
    orq.registrarPassoAtivo('conta-overflow-1', 'Abri a conversa de Juliano/ Alice pra ler o histórico.');
    const ativo = orq.consultarAndamentoConta('conta-overflow-1');
    expect(ativo?.emAndamento).toBe(true);
    expect(ativo?.conversasAbertas).toBe(1);

    const varrerMock = vi.fn(async () => ({
      ok: true,
      periodoDias: 30,
      conversasAnalisadas: 0,
      comprovantesEncontrados: 0,
      jaComNota: 0,
      pendentesSemNota: [],
      emAndamento: false
    }));
    const tools = criarFerramentasPesquisaSubagentes(
      {
        habilitarSubagentesPesquisa: true,
        pesquisadorWhatsappDeps: { varrerComprovantes: varrerMock },
        consultarPesquisaEmAndamento: () => orq.consultarAndamentoConta('conta-overflow-1')
      },
      () => undefined
    );
    const wppTool = tools.find(t => t.name === 'pesquisar_contexto_whatsapp')!;
    const outCobranca = (await (wppTool as unknown as {
      invoke: (ctx: undefined, args: string) => Promise<DossiePesquisaWhatsapp>;
    }).invoke(undefined, JSON.stringify({ objetivo: 'Nada?' })));

    expect(outCobranca.emAndamentoSegundoPlano).toBe(true);
    expect(outCobranca.resumoExecutivo).toContain('1 conversa(s)');
    expect(varrerMock).not.toHaveBeenCalled();

    rejeitarPromessa(new Error('Max turns (28) exceeded'));
    await pOverflow;

    expect(conclusoes).toHaveLength(1);
    expect(conclusoes[0]?.ok).toBe(false);
    expect(conclusoes[0]?.resumoExecutivo).toContain('1 conversa(s)');
    expect(orq.consultarAndamentoConta('conta-overflow-1')).toBeNull();
  });
});
