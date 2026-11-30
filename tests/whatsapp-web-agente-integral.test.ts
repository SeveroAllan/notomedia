import { describe, expect, it, vi } from 'vitest';
import type pg from 'pg';
import { ScriptedModel, assistantMessage, functionCall } from '@openai/agents/testing';
import {
  ehHorarioMaisAntigoQueDias,
  extrairAutorPrePlainText,
  mesclarLotesCronologicosWweb,
  parseDataIdWhatsappWeb,
  resolverTimestampsOrdenadosWweb
} from '../src/whatsapp-web/whatsapp-web-parser.js';
import { INSTRUCOES_PESQUISADOR_WHATSAPP_WEB } from '../src/agente/subagentes/pesquisador-whatsapp-web.js';
import { PROXIMA_ACAO_NENHUMA } from '../src/agente/subagentes/contratos-pesquisa.js';
import {
  processarMensagensEphemerasWweb,
  sanitizarDossieEphemeroWweb
} from '../src/whatsapp-web/regras/higienizar-leitura-wweb.js';
import type {
  MensagemLidaWweb,
  PortaAgenteNavegadorWweb
} from '../src/whatsapp-web/porta-agente-navegador-wweb.js';
import {
  criarFerramentasPesquisadorWhatsapp,
  criarSubagentePesquisadorWhatsapp
} from '../src/agente/subagentes/pesquisador-whatsapp.js';
import { executarSubagentePesquisadorWhatsapp } from '../src/agente/ferramentas-pesquisa-subagentes.js';
import { criarOrquestradorInvestigacaoConta } from '../src/agente/orquestrar-investigacao-conta.js';
import type { EvolutionApiClient } from '../src/io/evolution/evolution-api-client.js';

function criarNavegadorSimulado(): PortaAgenteNavegadorWweb {
  const mensagensRecentes: MensagemLidaWweb[] = [
    {
      mensagemId: 'msg-10',
      remetente: 'paciente',
      horarioBr: '09/11 14:20',
      dataIso: '2026-11-09',
      texto: 'Oi doutora, meu marido Marcos Veiga fez o Pix de R$ 250 agora pela consulta',
      anexo: null
    },
    {
      mensagemId: 'msg-11',
      remetente: 'paciente',
      horarioBr: '09/11 14:21',
      dataIso: '2026-11-09',
      texto: 'Segue o comprovante',
      anexo: { tipo: 'imagem', nomeArquivo: null }
    }
  ];

  const mensagensAntigas: MensagemLidaWweb[] = [
    {
      mensagemId: 'msg-01',
      remetente: 'clinica',
      horarioBr: '03/11 10:00',
      dataIso: '2026-11-03',
      texto: 'Oi Natielle! Confirmado seu atendimento para 05/11 às 15h, valor R$ 300.',
      anexo: null
    },
    {
      mensagemId: 'msg-02',
      remetente: 'paciente',
      horarioBr: '03/11 10:05',
      dataIso: '2026-11-03',
      texto: 'Combinado! Meu telefone é 51999998888 e meu CPF é 111.444.777-35.',
      anexo: null
    },
    ...mensagensRecentes
  ];

  return {
    instancia: 'wweb_med1',
    listarConversasVisiveis: vi.fn(async () => ({
      ok: true,
      conversas: [
        {
          titulo: 'Natielle Carneiro',
          remoteJid: '5551999998888@s.whatsapp.net',
          telefone: '5551999998888',
          preview: 'Segue o comprovante',
          horario: '14:21',
          naoLidas: 1
        }
      ]
    })),
    pesquisarConversas: vi.fn(async () => ({ ok: true, conversas: [] })),
    abrirConversa: vi.fn(async () => ({
      ok: true,
      titulo: 'Natielle Carneiro',
      remoteJid: '5551999998888@s.whatsapp.net',
      telefone: '5551999998888',
      mensagens: mensagensRecentes,
      haMaisAntigas: true
    })),
    rolarConversaParaCima: vi.fn(async () => ({
      ok: true,
      titulo: 'Natielle Carneiro',
      remoteJid: '5551999998888@s.whatsapp.net',
      telefone: '5551999998888',
      mensagens: mensagensAntigas,
      haMaisAntigas: false
    })),
    inspecionarAnexo: vi.fn(async () => ({
      ok: true,
      tipo: 'imagem' as const,
      ehComprovante: true,
      dadosComprovante: {
        nomePagador: 'Marcos Veiga',
        cpfPagadorMascarado: null,
        valorCentavos: 25_000,
        dataPagamento: '2026-11-09',
        identificadorTransacao: 'pix-wweb-1'
      },
      cpfValidadoInterno: null,
      nomeCompletoInterno: null
    })),
    capturarTelaVisual: vi.fn(async () => ({
      ok: true,
      imagemBase64Jpeg: Buffer.from('jpeg-simulado').toString('base64')
    }))
  };
}

describe('WhatsApp Web — Agente Integral estilo humano', () => {
  it('lê conversa integralmente de forma efêmera, mascara CPF e blinda texto clínico no dossiê', () => {
    const conversaLonga: MensagemLidaWweb[] = Array.from({ length: 20 }, (_, i) => ({
      mensagemId: `m-${i}`,
      remetente: i % 2 === 0 ? 'clinica' : 'paciente',
      horarioBr: `01/11 10:${String(i).padStart(2, '0')}`,
      dataIso: '2026-11-01',
      texto:
        i === 2
          ? 'Meu celular é 51999998888 e CPF 111.444.777-35 para a nota.'
          : `Mensagem administrativa ${i + 1} do diálogo completo.`,
      anexo: null
    }));

    const { mensagensVisiveis, dadosFiscais } = processarMensagensEphemerasWweb(conversaLonga);
    expect(mensagensVisiveis).toHaveLength(20);
    expect(mensagensVisiveis[2]!.texto).toContain('51999998888');
    expect(mensagensVisiveis[2]!.texto).toContain('***.444.777-**');
    expect(mensagensVisiveis[2]!.texto).not.toContain('111.444.777-35');
    expect(dadosFiscais?.cpf).toBe('11144477735');

    const dossieBlindado = sanitizarDossieEphemeroWweb({
      ok: true,
      emAndamentoSegundoPlano: false,
      resumoExecutivo: 'Paciente CPF 111.444.777-35 relatou sintoma e dosagem de antidepressivo.',
      casos: [],
      oportunidadesRelacionadas: [],
      proximaAcaoAutomatica: {
        deveAgendar: true,
        tipo: 'agendar_retorno_unico',
        motivo: 'aguardando_data_ou_comprovante_consulta',
        objetivo: 'Checar consulta sem expor CPF 111.444.777-35.',
        alvoPacienteOuContato: 'Natielle',
        atrasoMinutos: 60,
        repetirACadaMinutos: null,
        maxExecucoes: 1,
        requerContatoComUsuarioAoDespertar: false,
        condicaoParada: null
      }
    });
    expect(dossieBlindado.resumoExecutivo).not.toContain('111.444.777-35');
    expect(dossieBlindado.resumoExecutivo).not.toContain('antidepressivo');
    expect(dossieBlindado.resumoExecutivo).toContain('***.444.777-**');
    expect(dossieBlindado.proximaAcaoAutomatica.objetivo).not.toContain('111.444.777-35');
    expect(dossieBlindado.proximaAcaoAutomatica.objetivo).toContain('***.444.777-**');
  });

  it('opera o navegador passo a passo (lista -> abre -> rola -> anexo -> screenshot -> dossiê)', async () => {
    const navegador = criarNavegadorSimulado();
    const salvarPacienteFiscal = vi.fn(async () => undefined);
    const progressos: string[] = [];

    const modelo = new ScriptedModel([
      [
        functionCall(
          'ver_lista_conversas_whatsapp',
          { rolarListaParaBaixo: false, carregarMaisAntigas: false, diasJanela: null, maxItens: 20 },
          { callId: 'c1' }
        )
      ],
      [functionCall('abrir_conversa_whatsapp', { alvo: 'Natielle Carneiro', diasHistorico: 30 }, { callId: 'c2' })],
      [functionCall('rolar_conversa_para_cima', { passos: 2 }, { callId: 'c3' })],
      [functionCall('inspecionar_anexo_whatsapp', { mensagemId: 'msg-11' }, { callId: 'c4' })],
      [functionCall('olhar_tela_whatsapp', {}, { callId: 'c5' })],
      [
        assistantMessage(
          JSON.stringify({
            ok: true,
            emAndamentoSegundoPlano: false,
            resumoExecutivo: 'Natielle teve consulta combinada de R$ 300 em 05/11 e Pix de R$ 250 por Marcos Veiga em 09/11.',
            casos: [
              {
                alvo: {
                  remoteJid: '5551999998888@s.whatsapp.net',
                  telefone: '5551999998888',
                  nomeContato: 'Natielle Carneiro',
                  pagadorNome: 'Marcos Veiga'
                },
                consulta: {
                  dataConsultaIso: '2026-11-05',
                  confiancaData: 'alta',
                  vinculoPagamento: 'ultima_consulta',
                  datasCandidatas: ['2026-11-05'],
                  hipoteseData: null,
                  justificativaCurta: 'Consulta confirmada para 05/11 na conversa.'
                },
                valores: {
                  valorReferenciaCentavos: 30_000,
                  origemValorReferencia: 'conversa_medico_secretaria',
                  valorComprovanteCentavos: 25_000,
                  exigeConsultaContratantePorValorMenor: true,
                  detalheDivergencia: 'Combinado R$ 300, comprovante veio R$ 250.'
                },
                tomador: {
                  nomeCompletoCivil: 'Natielle Carneiro',
                  cpfEncontrado: true,
                  cpfMascarado: '***.444.777-**',
                  email: null,
                  cep: null,
                  origemDadosTomador: 'conversa_whatsapp_web',
                  pagadorEhTerceiro: true
                },
                comprovante: {
                  mensagemId: 'msg-11',
                  dataPagamentoIso: '2026-11-09',
                  identificadorTransacao: 'pix-wweb-1'
                },
                provaExaustao: {
                  fontesConsultadas: [
                    {
                      fonte: 'historico_texto_whatsapp',
                      status: 'encontrado',
                      motivoIndisponibilidade: null,
                      observacao: 'Conversa completa lida até o início.'
                    }
                  ],
                  esgotouTodasFontesAlcancaveis: true,
                  lacunasIrresolutas: ['divergencia_valor'],
                  fontesBloqueadasSemAcesso: []
                }
              }
            ],
            printsCapturados: [],
            oportunidadesRelacionadas: [],
            proximaAcaoAutomatica: PROXIMA_ACAO_NENHUMA
          })
        )
      ]
    ]);

    const tools = criarFerramentasPesquisadorWhatsapp({ navegadorWhatsappWeb: navegador });
    const nomesTools = tools.map(t => t.name);
    expect(nomesTools).toContain('ver_lista_conversas_whatsapp');
    expect(nomesTools).toContain('abrir_conversa_whatsapp');
    expect(nomesTools).toContain('rolar_conversa_para_cima');
    expect(nomesTools).toContain('inspecionar_anexo_whatsapp');
    expect(nomesTools).toContain('olhar_tela_whatsapp');
    expect(nomesTools).not.toContain('varrer_comprovantes_sem_nota');
    expect(nomesTools).not.toContain('ler_conversa_paciente_completa');

    const agente = criarSubagentePesquisadorWhatsapp({ navegadorWhatsappWeb: navegador });
    expect(agente.modelSettings.parallelToolCalls).toBe(false);

    const dossie = await executarSubagentePesquisadorWhatsapp(
      {
        modelo,
        navegadorWhatsappWeb: navegador,
        salvarPacienteFiscal,
        aoProgresso: t => { progressos.push(t); }
      },
      'Veja se há pagamentos pendentes no WhatsApp'
    );

    expect(dossie.ok).toBe(true);
    expect(dossie.casos).toHaveLength(1);
    expect(dossie.casos[0]!.valores.exigeConsultaContratantePorValorMenor).toBe(true);
    expect(salvarPacienteFiscal).toHaveBeenCalledWith(
      expect.objectContaining({ cpf: '11144477735', telefone: '5551999998888' })
    );
    expect(navegador.capturarTelaVisual).toHaveBeenCalledTimes(1);
    expect(progressos.some(p => p.includes('Natielle Carneiro'))).toBe(true);
  });

  it('roteia conta wweb_* para agente navegador e mantém Evolution intacta para conta com agenda digital', async () => {
    const evolutionMock = {
      listarMensagensMidia: vi.fn(async () => []),
      listarContatosChats: vi.fn(async () => []),
      listarHistoricoCompletoConversa: vi.fn(async () => ({ mensagensTexto: [], documentosPdf: [] })),
      obterBase64MensagemMidia: vi.fn(async () => null)
    } as unknown as Pick<
      EvolutionApiClient,
      'listarMensagensMidia' | 'listarContatosChats' | 'listarHistoricoCompletoConversa' | 'obterBase64MensagemMidia'
    >;

    const navegadorMock = criarNavegadorSimulado();
    let instanciaBanco = 'wweb_med1';
    const poolMock = {
      query: vi.fn(async (sql: string) => {
        if (sql.includes('whatsapp_instancias')) {
          return { rows: [{ nome_instancia: instanciaBanco }] };
        }
        if (sql.includes('from public.medicos')) {
          return { rows: [{ id: 'med-1' }] };
        }
        return { rows: [] };
      })
    } as unknown as pg.Pool;

    const orq = criarOrquestradorInvestigacaoConta({
      pool: poolMock,
      evolution: evolutionMock,
      obterNavegadorWweb: () => navegadorMock,
      chaveCriptografia: 'chave-teste',
      pepper: 'pepper-teste',
      aoConcluirParaOrquestrador: async () => undefined
    });

    const depsWweb = orq.construirDepsPesquisador('conta-1');
    const resolvidoWweb = await depsWweb.resolverModoCanal!();
    expect(resolvidoWweb.navegadorWhatsappWeb).toBe(navegadorMock);
    expect(resolvidoWweb.varrerComprovantes).toBeUndefined();

    instanciaBanco = 'medico_123456';
    const resolvidoEvo = await depsWweb.resolverModoCanal!();
    expect(resolvidoEvo.navegadorWhatsappWeb).toBeUndefined();
  });

  it('interpreta data-id hexadecimal moderno com fallback, extrai autor e executa clicar_ou_fechar_aviso_whatsapp', async () => {
    expect(parseDataIdWhatsappWeb('3EB0DE8B5A8B05873FC0AB')).toBeNull();
    expect(
      parseDataIdWhatsappWeb('3EB0DE8B5A8B05873FC0AB', { fallbackJid: '5551@lid', ehClinica: true })
    ).toEqual({
      fromMe: true,
      remoteJid: '5551@lid',
      mensagemId: '3EB0DE8B5A8B05873FC0AB'
    });
    expect(
      parseDataIdWhatsappWeb('3EB0DE8B5A8B05873FC0AB', { fallbackJid: '555199999@c.us', ehClinica: false })
    ).toEqual({
      fromMe: false,
      remoteJid: '555199999@s.whatsapp.net',
      mensagemId: '3EB0DE8B5A8B05873FC0AB'
    });
    expect(extrairAutorPrePlainText('[13:50, 03/11/2026] Assist. Dra Alice Xavier: ')).toBe(
      'Assist. Dra Alice Xavier'
    );

    const resolvedTs = resolverTimestampsOrdenadosWweb(
      [
        { prePlainText: '' },
        { prePlainText: '[13:50, 03/11/2026] Juliano: ' },
        { prePlainText: '' },
        { prePlainText: '[14:10, 03/11/2026] Alice: ' }
      ],
      9_999_999_999
    );
    expect(resolvedTs[0]).toBe(resolvedTs[1]);
    expect(resolvedTs[2]).toBe(resolvedTs[1]);
    expect(resolvedTs[3]).toBeGreaterThan(resolvedTs[1]!);
    expect(resolvedTs[2]).toBeLessThan(9_999_999_999);

    const base = criarNavegadorSimulado();
    const interagirOuFecharAviso = vi.fn(async (opcoes?: { readonly textoBotao?: string }) => ({
      ok: true,
      fechado: true,
      detalhe: `clique em "${opcoes?.textoBotao ?? ''}"`
    }));
    const navegador: PortaAgenteNavegadorWweb = {
      ...base,
      interagirOuFecharAviso
    };

    const tools = criarFerramentasPesquisadorWhatsapp({ navegadorWhatsappWeb: navegador });
    const toolAviso = tools.find(t => t.name === 'clicar_ou_fechar_aviso_whatsapp');
    expect(toolAviso).toBeDefined();
    expect(toolAviso!.type).toBe('function');
    if (toolAviso?.type === 'function') {
      const resposta = await toolAviso.invoke({} as never, JSON.stringify({ textoBotao: 'Continuar' }));
      expect(interagirOuFecharAviso).toHaveBeenCalledWith({ textoBotao: 'Continuar' });
      expect(resposta).toMatchObject({ ok: true, fechado: true });
    }
  });

  it('mescla lotes virtualizados de scroll para cima sem perder mensagens novas e cobre regras de 1-3 meses/expirados', () => {
    const item = (dataId: string, texto: string, blobUrl?: string) => ({
      dataId,
      prePlainText: '[10:00, 10/10/2026] Paciente: ',
      texto,
      ehImagem: Boolean(blobUrl),
      ehDocumento: false,
      ...(blobUrl ? { blobUrl } : {})
    });

    const loteBottom = [item('m4', 'Comprovante enviado', 'blob:4'), item('m5', 'Obrigada')];
    const loteMeio = [item('m2', 'Valor 250'), item('m3', 'Combinado'), item('m4', 'Comprovante enviado')];
    const loteTopo = [item('m1', 'Agendamento inicial'), item('m2', 'Valor 250')];

    const mesclado = mesclarLotesCronologicosWweb([loteBottom, loteMeio, loteTopo]);
    expect(mesclado.map(m => m.dataId)).toEqual(['m1', 'm2', 'm3', 'm4', 'm5']);
    expect(mesclado[3]?.blobUrl).toBe('blob:4');

    const refMs = new Date('2026-11-24T12:00:00Z').getTime();
    expect(ehHorarioMaisAntigoQueDias('20/08/2026', 90, refMs)).toBe(true);
    expect(ehHorarioMaisAntigoQueDias('20/10/2026', 90, refMs)).toBe(false);
    expect(ehHorarioMaisAntigoQueDias('Ontem', 90, refMs)).toBe(false);

    expect(INSTRUCOES_PESQUISADOR_WHATSAPP_WEB).toContain('midiaExpirada');
    expect(INSTRUCOES_PESQUISADOR_WHATSAPP_WEB).toContain('NUNCA deixar');
  });
});
