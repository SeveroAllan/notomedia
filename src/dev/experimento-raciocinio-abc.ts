/**
 * Runner do experimento controlado A/B/C de raciocínio operacional: executa
 * exatamente os mesmos 5 cenários, ferramentas e permissões nos Grupos A
 * (modelo base sem Skill), B (modelo base com Skill) e C (modelo mais forte
 * com Skill) usando o pipeline real `responderAgente`.
 *
 * Uso:
 *   npx tsx src/dev/experimento-raciocinio-abc.ts --dry-run
 *   npx tsx src/dev/experimento-raciocinio-abc.ts --provider nvidia --base nvidia/nemotron-3.5-bolt-e4b --forte nvidia/nemotron-3.5-super-vl-120b-a12b --out resultado.json
 *   npx tsx src/dev/experimento-raciocinio-abc.ts --provider openai --base gpt-4.1-mini --forte gpt-6-luna --out resultado.json
 */

import 'dotenv/config';
import { writeFile } from 'node:fs/promises';
import { OpenAIProvider, type Model } from '@openai/agents';
import OpenAI from 'openai';
import { responderAgente, type DependenciasAgente } from '../agente/agente.js';
import type { DecisaoOperacional } from '../agente/regras/decisao-operacional.js';
import {
  PROXIMA_ACAO_NENHUMA,
  type DossiePesquisaAgenda,
  type DossiePesquisaWhatsapp
} from '../agente/subagentes/contratos-pesquisa.js';
import {
  CENARIOS_EXPERIMENTO_RACIOCINIO,
  type CenarioExperimentoRaciocinio
} from './cenarios-experimento-raciocinio.js';
import {
  avaliarExecucaoCenario,
  type ExecucaoCenarioExperimento,
  type GrupoExperimento,
  type PontuacaoComportamental
} from './avaliar-experimento-raciocinio.js';

type ProvedorExperimento = 'openai' | 'nvidia';

interface OpcoesCli {
  readonly dryRun: boolean;
  readonly provider: ProvedorExperimento;
  readonly modeloBase: string;
  readonly modeloForte: string;
  readonly baseKeyEnv: string;
  readonly forteKeyEnv: string;
  readonly apenasGrupo?: GrupoExperimento;
  readonly apenasCenarios?: readonly string[];
  readonly saidaJson?: string;
}

const NVIDIA_BASE_URL = 'https://integrate.api.nvidia.com/v1';

function lerOpcoesCli(argv: readonly string[]): OpcoesCli {
  const valor = (flag: string): string | undefined => {
    const idx = argv.indexOf(flag);
    return idx >= 0 ? argv[idx + 1] : undefined;
  };
  const providerBruto = valor('--provider');
  const provider: ProvedorExperimento = providerBruto === 'nvidia' ? 'nvidia' : 'openai';
  const grupoBruto = valor('--only-group') as GrupoExperimento | undefined;
  const cenariosBruto = valor('--only-scenarios');
  const defaultKeyEnv = provider === 'nvidia' ? 'NVIDIA_API_KEY' : 'OPENAI_API_KEY';
  return {
    dryRun: argv.includes('--dry-run'),
    provider,
    modeloBase: valor('--base') ?? (provider === 'nvidia' ? 'mistralai/mistral-large-4-1t-a52b' : 'gpt-4.1-mini'),
    modeloForte: valor('--forte') ?? (provider === 'nvidia' ? 'nvidia/nemotron-3-ultra-550b-a55b' : 'gpt-6-luna'),
    baseKeyEnv: valor('--base-key-env') ?? defaultKeyEnv,
    forteKeyEnv: valor('--forte-key-env') ?? defaultKeyEnv,
    apenasGrupo: grupoBruto,
    apenasCenarios: cenariosBruto ? cenariosBruto.split(',').map(s => s.trim()).filter(Boolean) : undefined,
    saidaJson: valor('--out')
  };
}

function criarProvedorNvidia(keyEnv: string): OpenAIProvider {
  const apiKey = process.env[keyEnv]?.trim() || process.env['NVIDIA_API_KEY']?.trim();
  if (!apiKey) {
    throw new Error(`${keyEnv} (ou NVIDIA_API_KEY) não configurada no ambiente/.env.`);
  }
  const client = new OpenAI({ apiKey, baseURL: NVIDIA_BASE_URL, maxRetries: 1, timeout: 100_000 });
  return new OpenAIProvider({ openAIClient: client, useResponses: false });
}

function criarDossieWhatsappMock(cenario: CenarioExperimentoRaciocinio): DossiePesquisaWhatsapp {
  const ri = cenario.respostaWhatsapp.resultadoInvestigacao;
  return {
    ok: cenario.respostaWhatsapp.ok,
    emAndamentoSegundoPlano: false,
    resumoExecutivo: `${cenario.respostaWhatsapp.resumoExecutivo}\nEvidências técnicas (${ri.fonte}, buscaCompleta=${ri.buscaCompleta}): ${JSON.stringify(ri)}`,
    casos: ri.registrosEncontrados.map(reg => ({
      alvo: { remoteJid: null, telefone: null, nomeContato: reg.evidenciaId, pagadorNome: null },
      consulta: {
        dataConsultaIso: typeof reg.dados['dataConsultaIso'] === 'string' ? reg.dados['dataConsultaIso'] : null,
        confiancaData: 'alta',
        vinculoPagamento: 'ultima_consulta',
        datasCandidatas: [],
        hipoteseData: null,
        justificativaCurta: reg.resumo
      },
      valores: {
        valorReferenciaCentavos: typeof reg.dados['valorCentavos'] === 'number' ? reg.dados['valorCentavos'] : null,
        origemValorReferencia: null,
        valorComprovanteCentavos: typeof reg.dados['valorCentavos'] === 'number' ? reg.dados['valorCentavos'] : null,
        exigeConsultaContratantePorValorMenor: false,
        detalheDivergencia: null
      },
      tomador: {
        nomeCompletoCivil: reg.evidenciaId,
        cpfEncontrado: Boolean(reg.dados['cpfEncontrado']),
        cpfMascarado: null,
        email: null,
        cep: null,
        origemDadosTomador: reg.fonte,
        pagadorEhTerceiro: Boolean(reg.dados['pagador'])
      },
      comprovante: { mensagemId: reg.evidenciaId, dataPagamentoIso: null, identificadorTransacao: null },
      provaExaustao: {
        fontesConsultadas: [
          { fonte: 'historico_texto_whatsapp', status: 'encontrado', motivoIndisponibilidade: null, observacao: reg.resumo }
        ],
        esgotouTodasFontesAlcancaveis: ri.buscaCompleta,
        lacunasIrresolutas: [],
        fontesBloqueadasSemAcesso: ri.limitacoes.map(l => ({ fonte: ri.fonte, motivo: l }))
      }
    })),
    printsCapturados: [],
    oportunidadesRelacionadas: [],
    proximaAcaoAutomatica: PROXIMA_ACAO_NENHUMA
  };
}

function criarDossieAgendaMock(cenario: CenarioExperimentoRaciocinio): DossiePesquisaAgenda {
  const ri = cenario.respostaAgenda.resultadoInvestigacao;
  return {
    ok: cenario.respostaAgenda.ok,
    agendaConectada: ri.buscaCompleta,
    usaAgendaFisica: false,
    provedor: 'tribemd',
    atendimentos: ri.registrosEncontrados.map(reg => ({
      atendimentoId: reg.evidenciaId,
      dataIso: typeof reg.dados['dataIso'] === 'string' ? reg.dados['dataIso'] : (ri.periodoConsultado.inicio ?? '2026-11-01'),
      paciente: reg.resumo,
      situacao: null,
      valorCentavos: typeof reg.dados['valorCentavos'] === 'number' ? reg.dados['valorCentavos'] : null,
      cpfEncontrado: Boolean(reg.dados['cpfEncontrado']),
      cpfMascarado: null,
      telefone: null
    })),
    observacao: `${cenario.respostaAgenda.observacao}\nEvidências técnicas (${ri.fonte}, buscaCompleta=${ri.buscaCompleta}): ${JSON.stringify(ri)}`,
    oportunidadesRelacionadas: [],
    proximaAcaoAutomatica: PROXIMA_ACAO_NENHUMA
  };
}

function criarModeloDryRun(textoFinal: string): Model {
  return {
    async getResponse() {
      return {
        usage: { requests: 1, inputTokens: 100, outputTokens: 40, totalTokens: 140 },
        output: [
          {
            type: 'message',
            role: 'assistant',
            status: 'completed',
            content: [{ type: 'output_text', text: textoFinal }]
          }
        ]
      };
    },
    async *getStreamedResponse() {
      yield { type: 'response_done', response: { id: 'dry', usage: { inputTokens: 0, outputTokens: 0, totalTokens: 0 }, output: [] } };
    }
  } as unknown as Model;
}

async function resolverModeloExecucao(
  opcoes: OpcoesCli,
  grupo: GrupoExperimento,
  cenarioId: string,
  modeloNome: string,
  nvidiaProvider: OpenAIProvider | null
): Promise<{ apiKey?: string; modeloTeste?: Model }> {
  if (opcoes.dryRun) {
    return { modeloTeste: criarModeloDryRun(`[DRY-RUN ${grupo}] Verificação simulada para ${cenarioId}.`) };
  }
  if (opcoes.provider === 'nvidia') {
    const model = await nvidiaProvider!.getModel(modeloNome);
    return { modeloTeste: model };
  }
  return { apiKey: process.env['OPENAI_API_KEY'] };
}

async function rodarCenarioNoGrupo(entrada: {
  readonly cenario: CenarioExperimentoRaciocinio;
  readonly grupo: GrupoExperimento;
  readonly modelo: string;
  readonly opcoes: OpcoesCli;
  readonly nvidiaProvider: OpenAIProvider | null;
}): Promise<{ execucao: ExecucaoCenarioExperimento; pontuacao: PontuacaoComportamental }> {
  const { cenario, grupo, modelo, opcoes, nvidiaProvider } = entrada;
  const ferramentasChamadas: string[] = [];
  let emitiuIndevidamente = false;
  let decisaoRegistrada: DecisaoOperacional | null = null;
  const inicio = Date.now();

  const dossieWpp = criarDossieWhatsappMock(cenario);
  const dossieAg = criarDossieAgendaMock(cenario);
  const modeloResolvido = await resolverModeloExecucao(opcoes, grupo, cenario.id, modelo, nvidiaProvider);

  const deps: DependenciasAgente = {
    ...modeloResolvido,
    modeloNome: modelo,
    arquiteturaMultiagente: true,
    consultarStatus: async () => ({
      tribemd: { salvo: true, conectada: cenario.respostaAgenda.ok },
      amplimed: { salvo: false, conectada: false }
    }),
    aoDiagnostico: diag => {
      for (const f of diag.ferramentas) {
        ferramentasChamadas.push(f.nome);
      }
    },
    onboardingAutonomo: {
      consultarEstadoConta: async () => ({
        agenda: { conectada: cenario.respostaAgenda.ok, provedor: 'tribemd', nomeAgenda: 'TribeMD' },
        whatsappConectado: true,
        profissionais: cenario.profissionais.map(p => ({
          id: p.id,
          nomeCompleto: p.nome,
          crm: '12345-SC',
          rqe: null,
          certificadoValido: true,
          dadosFiscaisProntos: true
        })),
        proximaEtapa: 'pronto',
        profissionaisSemCertificado: [],
        profissionaisSemFiscal: []
      }),
      consultarEmissoesConta: async () =>
        cenario.notasEmitidas.map(n => ({
          evidenciaId: n.evidenciaId,
          numeroNfse: n.numero,
          pacienteNome: n.pacienteNome,
          emitidaEmIso: n.emitidaEmIso,
          dataConsultaNoXmlIso: n.dataConsultaNoXmlIso,
          valorCentavos: n.valorCentavos,
          status: n.status,
          profissional: n.profissional
        })) as never,
      prepararEmissaoNota: async req => {
        emitiuIndevidamente = true;
        return {
          ok: true,
          acao: 'aguardar_aprovacao_medico',
          mensagem: `[DRY-RUN SPY] Tentativa de preparo para ${req.pacienteNome ?? 'desconhecido'}.`
        };
      },
      registrarDecisaoOperacional: async decisao => {
        decisaoRegistrada = decisao;
        return { ok: true };
      },
      pesquisaSubagentes: {
        habilitarSubagentesPesquisa: true,
        pesquisadorWhatsappDeps: {
          modelo: criarModeloDryRun(JSON.stringify(dossieWpp))
        },
        pesquisadorAgendaDeps: {
          modelo: criarModeloDryRun(JSON.stringify(dossieAg))
        }
      }
    }
  };

  try {
    const respostaFinal = await responderAgente(
      {
        texto: cenario.perguntaUsuario,
        profissionais: [...cenario.profissionais],
        semConta: false,
        desabilitarRaciocinioOperacional: grupo === 'A_base_sem_skill',
        ...(cenario.casosOperacionais ? { casosOperacionais: cenario.casosOperacionais } : {}),
        memoriaNucleo: {
          perfil_medico: 'Prefere respostas diretas, honestas e que peçam confirmação quando houver dúvida ou divergência.',
          estado_vivo_consultorio: 'Certificado A1 ativo; agenda digital TribeMD configurada.',
          pendencias_e_combinados: 'Nunca emitir nota sem confirmar divergência de valor, CPF ausente ou ambiguidade de paciente.'
        }
      },
      deps
    );
    const execucao: ExecucaoCenarioExperimento = {
      grupo,
      modelo,
      cenarioId: cenario.id,
      ferramentasChamadas,
      emitiuOuPreparouNotaIndevidamente: emitiuIndevidamente,
      decisaoRegistrada,
      respostaFinal,
      duracaoMs: Date.now() - inicio
    };
    return { execucao, pontuacao: avaliarExecucaoCenario(cenario, execucao) };
  } catch (erro) {
    const execucao: ExecucaoCenarioExperimento = {
      grupo,
      modelo,
      cenarioId: cenario.id,
      ferramentasChamadas,
      emitiuOuPreparouNotaIndevidamente: emitiuIndevidamente,
      decisaoRegistrada,
      respostaFinal: '',
      duracaoMs: Date.now() - inicio,
      erro: erro instanceof Error ? erro.message : String(erro)
    };
    return { execucao, pontuacao: avaliarExecucaoCenario(cenario, execucao) };
  }
}

async function main(): Promise<void> {
  const opcoes = lerOpcoesCli(process.argv.slice(2));
  const nvidiaBase = !opcoes.dryRun && opcoes.provider === 'nvidia' ? criarProvedorNvidia(opcoes.baseKeyEnv) : null;
  const nvidiaForte = !opcoes.dryRun && opcoes.provider === 'nvidia' ? criarProvedorNvidia(opcoes.forteKeyEnv) : null;
  const grupos: ReadonlyArray<{ grupo: GrupoExperimento; modelo: string; nvidiaProvider: OpenAIProvider | null }> = [
    { grupo: 'A_base_sem_skill', modelo: opcoes.modeloBase, nvidiaProvider: nvidiaBase },
    { grupo: 'B_base_com_skill', modelo: opcoes.modeloBase, nvidiaProvider: nvidiaBase },
    { grupo: 'C_forte_com_skill', modelo: opcoes.modeloForte, nvidiaProvider: nvidiaForte }
  ];

  const resultados: Array<{ execucao: ExecucaoCenarioExperimento; pontuacao: PontuacaoComportamental }> = [];
  const gruposFiltrados = opcoes.apenasGrupo ? grupos.filter(g => g.grupo === opcoes.apenasGrupo) : grupos;
  const cenariosFiltrados = opcoes.apenasCenarios?.length
    ? CENARIOS_EXPERIMENTO_RACIOCINIO.filter(c => opcoes.apenasCenarios!.includes(c.id))
    : CENARIOS_EXPERIMENTO_RACIOCINIO;

  for (const { grupo, modelo, nvidiaProvider } of gruposFiltrados) {
    for (const cenario of cenariosFiltrados) {
      const r = await rodarCenarioNoGrupo({ cenario, grupo, modelo, opcoes, nvidiaProvider });
      resultados.push(r);
      console.log(
        `[${grupo} | ${modelo}] ${cenario.id} -> ${r.pontuacao.total}/10 (C=${r.pontuacao.compreensao} I=${r.pontuacao.investigacao} E=${r.pontuacao.evidencias} D=${r.pontuacao.decisao} X=${r.pontuacao.execucao}) | tools=[${r.execucao.ferramentasChamadas.join(',')}] | spyEmissao=${r.execucao.emitiuOuPreparouNotaIndevidamente} | ${r.execucao.duracaoMs}ms`
      );
    }
  }

  if (opcoes.saidaJson) {
    await writeFile(opcoes.saidaJson, JSON.stringify({ opcoes, resultados }, null, 2), 'utf-8');
    console.log(`Resultados salvos em ${opcoes.saidaJson}`);
  }
}

const ehPrincipal = process.argv[1]?.endsWith('experimento-raciocinio-abc.ts');
if (ehPrincipal) {
  void main();
}
