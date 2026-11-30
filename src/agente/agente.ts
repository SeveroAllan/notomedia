import { extrairInicioConferencia, janelaConferencia } from './leitura-atendimentos.js';
import { Agent, assistant, OpenAIProvider, Runner, tool, user, type Model } from '@openai/agents';
import OpenAI from 'openai';
import type pg from 'pg';
import {ProvedorAgenteComOrcamento} from './modelo-com-limite.js';
import {PausaCustoPiloto,FALA_LIMITE_TESTE} from './limite-gasto-rodada.js';
import { z } from 'zod';
import { normalizarNomeMedico, linkCertificadoMedico } from '../conta/medicos-conta.js';
import { contemCredencialAgenda } from '../cofre/links.js';
import { normalizarCrm,nomeProfissionalValido } from '../conta/validar-dados-emissao.js';
import { semUso, type CodigoFerramenta, type DiagnosticoAgente, type EventoFerramenta, type FerramentaNoto } from './diagnostico.js';
import type { PortaObservabilidade } from './regras/observabilidade-harness.js';
import { schemaObjetoVazioTool } from './regras/schemas-ferramentas-flexiveis.js';
import { CONTRATO_CONTINUAR_ONBOARDING, INSTRUCOES_NOTO } from './instrucoes.js';
import {
  CONFIRMACOES_SEGUNDO_PLANO,
  ENVIAR_ANDAMENTO_INTERMEDIARIO,
  escolherConfirmacaoSegundoPlano
} from './andamento-config.js';
import {
  avaliarCicloTentativasFalha,
  detectarFalhaOperacionalResposta,
  simplificarFalhaFinal
} from './regras/simplificar-falha-final.js';
import {
  construirInstrucoesOrquestradorSdk,
  type ContextoOperacionalEstruturado
} from './prompts/construir-instrucoes-orquestrador.js';
import { montarBlocoEvidenciasTurno } from './prompts/montar-evidencias-turno.js';
import { criarFerramentaCarregarCapacidade, selecionarCapacidadesTurno } from './capacidades/selecionar-capacidades.js';
import { montarFerramentasMultiagenteSdk } from './especialistas/montar-ferramentas-multiagente-sdk.js';
import { escolhaAgendaExplicita, type EstadoConversa, type AgendaEscolhida } from './estado-conversa.js';
import type { ComprovanteTarefa } from './tarefas.js';
import { descreverPanoramaFiscal, type ResultadoPanoramaFiscal } from './panorama-operacional.js';
import { descreverConferencia, type ResultadoConferencia } from './conferencia-atendimentos.js';
import { contaDoCofreId } from '../cofre/identidade-conta.js';
import { decidirVinculo, explicarVinculoNaoExecutado } from './confirmacao-contextual.js';
import type { ResultadoEnfileirar, TipoTrabalhoNoto, SituacaoTrabalhoNoto } from './trabalhos-duraveis.js';
import {
  criarFerramentasOnboardingAutonomo,
  type DependenciasOnboardingAutonomo
} from './ferramentas-onboarding-autonomo.js';
import type { ContextoMemoriaAgente } from './memoria/memoria-repositorio.js';
import type { MemoriaNucleoPrompt } from './memoria/blocos-memoria-config.js';
import {
  ehEstadoAssuntoEncerrado,
  filtrarTurnosPorAssuntosEncerrados,
  type AssuntoConversaRegistro
} from './memoria/assuntos-conversa-regras.js';
import type { CasoOperacionalRegistro } from './memoria/casos-operacionais-regras.js';
import {
  avaliarCompletudeDossie,
  respostaRespeitaCompletudePesquisa,
  type CompletudePesquisa
} from './regras/validar-completude-pesquisa.js';
import { auditarFontesAfirmadas } from './regras/auditar-fontes-afirmadas.js';
import { resolverConfiguracaoModelo } from './regras/resolver-max-tokens-modelo.js';
import type { DossiePesquisaWhatsapp, OportunidadeRelacionada } from './subagentes/contratos-pesquisa.js';
import type { AcaoAgendadaRegistro } from './acoes-agendadas-repositorio.js';
import { humanizarSaidaWhatsApp } from './humanizar-saida-whatsapp.js';
import { limparTelemetriaBrutaSaida } from './regras/limpar-telemetria-bruta-saida.js';
import {
  limparHistoricoAssistantParaContexto,
  type SinalErroHarness
} from './regras/licoes-aprendidas-harness.js';
import { removerFrasesJaDitasNosParciais } from './regras/higienizar-comunicacao-profissional.js';
import {
  adaptarTextoAoTratamento,
  analisarEmocaoMensagem,
  ehSaudacaoPuraMensagem,
  type LeituraEmocionalMensagem
} from './regras/analisar-emocao-mensagem.js';
import { avaliarCortesiaTemporal } from './regras/cortesia-retomada-conversa.js';
import {
  acompanhamentoVerificado,
  agendaDaPergunta,
  descreverReconexao,
  diagnosticarCompatibilidadeFala,
  respostaCompativelComFerramentas
} from './regras/validar-fala-com-evidencias.js';
import {
  descreverCertificado,
  descreverEstadoSemAcao,
  descreverPeriodoRegistrado,
  descreverRevisaoRegistro,
  explicarResultadoVinculo,
  falaEnvioRegistro,
  profissionalComVinculoConfirmado,
  type DecisaoPeriodo,
  type OrientacaoCertificado
} from './regras/relatar-transicoes-piloto.js';
import { instrumentar } from './harness-eventos.js';

export { acompanhamentoVerificado, respostaCompativelComFerramentas };

export interface ProfissionalAgente { id: string; nome: string }
export interface EstadoFonte { salvo: boolean; conectada: boolean; indisponivel?: boolean;
  motivo?: 'INTEGRACAO_NAO_CONFIGURADA' | 'FALHA_CONSULTA_INTEGRACAO' }
export interface StatusFontes { tribemd: EstadoFonte; amplimed: EstadoFonte }

export interface EntradaAgente {
  texto: string;
  profissionais: ProfissionalAgente[];
  semConta?: boolean;
  painelUrl?: string;
  contexto?: readonly string[];
  memoriaLongoPrazo?: ContextoMemoriaAgente['resumosLongoPrazo'];
  /** Blocos de memória núcleo (Letta): perfil do médico, estado vivo do banco e combinados. */
  memoriaNucleo?: MemoriaNucleoPrompt;
  /** Memória operacional longitudinal por caso/paciente (linha do tempo de evidências e estado da tarefa). */
  casosOperacionais?: readonly CasoOperacionalRegistro[];
  /** Ciclo de vida dos assuntos da conversa (ativos vs encerrados). */
  assuntosConversa?: readonly AssuntoConversaRegistro[];
  /** Estado estruturado da conta (substitui inferência por substring em texto livre). */
  contextoOperacional?: ContextoOperacionalEstruturado;
  /** Permite desligar a Skill `raciocinio_operacional` apenas em experimentos controlados A/B. */
  desabilitarRaciocinioOperacional?: boolean;
  estadoConversa?: EstadoConversa;
  /** Estado consultado em banco, sem token/URL/ID; aceite nao e entrega. */
  verificacaoAgendaPendente?:boolean;
  situacaoUltimoLink?: {agenda:AgendaEscolhida;estado:string};
  trabalhos?: SituacaoTrabalhoNoto[];
  /** Resultado já processado quando o médico encaminha um comprovante (imagem/PDF) neste turno. */
  comprovanteRecebidoNoTurno?: Record<string, unknown>;
  /** Dossiê retornado por investigação em segundo plano ao acordar o Orquestrador. */
  dossiePesquisaRecebido?: { gatilho: string; dossie: DossiePesquisaWhatsapp };
  acaoAgendadaRecebida?: {
    id: string;
    tipo: string;
    motivo: string;
    objetivo: string;
    alvo: string | null;
    execucaoAtual: number;
    maxExecucoes: number;
    requerContato: boolean;
    condicaoParada: string | null;
    oportunidades: readonly OportunidadeRelacionada[];
  };
  agendamentosAtivos?: readonly AcaoAgendadaRegistro[];
  /** Timestamp ISO da última mensagem trocada na conversa para cálculo de cortesia pós-hiato. */
  ultimaInteracaoIso?: string | null;
  /** Leitura emocional pré-LLM e registro linguístico (`tu` vs `você`). */
  leituraEmocional?: LeituraEmocionalMensagem;
  /** Atualizações parciais já enviadas no turno/memória recente para evitar repetição. */
  parciaisJaEnviadas?: readonly string[];
  /** Callback para emitir progresso parcial em tempo real ao WhatsApp. */
  aoNotificarProgresso?: (texto: string) => Promise<void> | void;
  /** Consulta parciais enviadas pelo watchdog/controlador durante a execução do turno. */
  obterParciaisEnviadasNoTurno?: () => readonly string[];
}

type ResultadoContinuidade={
  fatos:{vinculo:'confirmado';crm:'pendente'|'adiado'|'confirmado';crmValor:string|null;periodo:'pendente'|'registrado';inicioPeriodo:string|null;emitiuNota:false;consultouNotas:boolean};
  acoesConcluidas:string[];
  resultados:unknown[];
  falaAgenda?:string;
};
const falaContinuidadeSchema=z.object({
  texto:z.string().trim().min(1).max(1200),
  fatos:z.object({vinculo:z.literal('confirmado'),crm:z.enum(['pendente','adiado','confirmado']),crmValor:z.string().nullable(),
    periodo:z.enum(['pendente','registrado']),inicioPeriodo:z.string().nullable(),emitiuNota:z.literal(false),consultouNotas:z.boolean()}).strict(),
  acoesConcluidas:z.array(z.string()).max(5)
}).strict();

export interface DependenciasAgente {
  consultarStatus: (medicoId: string) => Promise<StatusFontes>;
  consultarPanorama?: (medicoIds: string[]) => Promise<ResultadoPanoramaFiscal>;
  consultarConferencia?: (medicoId: string, agenda: AgendaEscolhida, inicioPeriodo?:string) => Promise<ResultadoConferencia>;
  solicitarTrabalho?: (tipo: TipoTrabalhoNoto, agenda: AgendaEscolhida, medicoId: string | null, inicioPeriodo?:string) => Promise<ResultadoEnfileirar>;
  aoTrabalho?: (trabalho: { tipo:TipoTrabalhoNoto; agenda:AgendaEscolhida; estado:ResultadoEnfileirar }) => void;
  aoConsultaEntregaLink?: (agenda:AgendaEscolhida, estado:{estado:string;comId:boolean}|null) => void;
  aoConferencia?: (resultado: ResultadoConferencia) => void;
  aoPanorama?: (foco: string | null, resultado: ResultadoPanoramaFiscal) => void;
  /** Referência técnica existente do Cofre da conta autenticada, NÃO representa um médico escolhido. */
  referenciaContaAgenda?: () => Promise<string | null>;
  descobrirProfissionais?: (medicoId: string, agenda: AgendaEscolhida) => Promise<{ ok: boolean; nomes?: string[]; motivo?: string }>;
  confirmarProfissionais?: (medicoBaseId: string, nomes: string[]) => Promise<{
    ok:boolean; nomes?:string[]; motivo?:string; medicos?: {id:string;nome:string}[]
  }>;
  aoVinculoResultado?: (resultado: {ok:true;nome:string;registrado:boolean;pesquisa:'agendada'|'ja_existe'|'indisponivel'}|{ok:false;motivo:string}) => void;
  aoVinculo?: (agenda:AgendaEscolhida,medico:{id:string;nome:string}) => Promise<{
    registrado:boolean; pesquisa:'agendada'|'ja_existe'|'indisponivel'
  }>;
  proporCorrecaoPesquisa?: (medicoId:string,dados:{crm:string;rqe?:string}) => Promise<boolean>;
  concluirRevisaoPesquisa?: (medicoId:string) => Promise<boolean>;
  solicitarLinkRegistro?: (medicoId:string,acao?:'solicitar'|'consultar'|'substituir') => Promise<{ok:boolean;motivo?:string;anteriorInvalidado?:boolean}>;
  registrarPeriodoConferencia?: (profissionalId:string,inicio:string,substituirInicio?:string)=>Promise<boolean>;
  aoPeriodoConferencia?: (r:DecisaoPeriodo)=>void;
  aoContinuidadeOnboarding?: (r:ResultadoContinuidade)=>void;
  aoDiagnosticoContinuidade?: (r:NonNullable<DiagnosticoAgente['continuidade']>)=>void;
  aoCertificadoSeguro?: (r:OrientacaoCertificado)=>void;
  adiarConfirmacaoRegistro?: (medicoId:string)=>Promise<boolean>;
  aprovarRegistroProfissional?: (medicoId:string,opcoes?:{confirmarRqe:boolean})=>Promise<{ok:true;nome:string;crm:string;rqe:string|null}|{ok:false;motivo:string}>;
  aoLinkRegistro?: (r:{ok:boolean;nome:string;motivo?:string;anteriorInvalidado?:boolean})=>void;
  aoRevisaoRegistro?: (resultado:{ok:true;tipo:'aprovacao';nome:string;crm:string;rqe:string|null;rqeConfirmado?:boolean}|{ok:true;tipo:'correcao';nome:string;motivo?:string}|{ok:true;tipo:'adiamento';nome:string}|{ok:false;motivo:string}) => void;
  solicitarLinkAgenda?: (medicoId: string, agenda: AgendaEscolhida) => Promise<{ aceitoParaEnvio: boolean; motivo?: string }>;
  consultarEntregaLink?: (referencia: string, agenda: AgendaEscolhida) => Promise<{
    estado:string; comId:boolean; segundosDesdeAceite:number
  }|null>;
  consultarProntidao?: (medicoId: string) => Promise<{ certificadoValido: boolean; dadosProfissionaisCompletos: boolean; dadosFiscaisConfirmados: boolean; liberadoParaEmitir: boolean }>;
  salvarDadosProfissionais?: (medicoId: string, dados: { nome?: string; crm?: string; rqe?: string }) => Promise<{ ok: boolean; nome?: string; crm?: string | null; rqe?: string | null; motivo?: string }>;
  apiKey?: string;
  modeloNome?: string;
  /** Modelo determinístico para os testes do próprio loop do SDK. */
  modeloTeste?: Model;
  /** Obrigatório nos testes pagos do piloto; se o banco falhar, não chamar IA. */
  controleCusto?:pg.Pool;
  /** Garante que processo de piloto read-only não contorne o ledger. */
  exigirControleCusto?:boolean;
  tracesAtivos?: boolean;
  aoDiagnostico?: (registro: DiagnosticoAgente) => void;
  aoEventoObservabilidade?: PortaObservabilidade;
  aoSinalErroHarness?: (sinal: SinalErroHarness) => void;
  registrarFerramenta?: (evento: EventoFerramenta) => void;
  /** Evidência de ferramenta real, privada ao turno; nunca exposta no diagnóstico. */
  aoComprovante?: (comprovante: ComprovanteTarefa) => void;
  /** Ferramentas do onboarding autônomo via cofre (qualquer agenda, múltiplos médicos e A1 individual). */
  onboardingAutonomo?: DependenciasOnboardingAutonomo;
  /** Ativa composição por especialistas (`Agent.asTool`) com contexto reduzido no Orquestrador. */
  arquiteturaMultiagente?: boolean;
  /** Modelos determinísticos opcionais por especialista para testes do fluxo multiagente. */
  modelosEspecialistas?: {
    onboarding?: string | Model;
    emissao?: string | Model;
  };
}

function painelSeguro(origem?: string): string {
  if (!origem) return 'pelo painel do Noto';
  try {
    const url = new URL(origem);
    if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash || url.pathname !== '/') {
      return 'pelo painel do Noto';
    }
    return 'pelo painel do Noto (' + url.origin + ')';
  } catch { return 'pelo painel do Noto'; }
}

function identificar(nome: string | null, profissionais: ProfissionalAgente[]): { encontrados: ProfissionalAgente[]; erro?: string } {
  if (nome === null) return { encontrados: profissionais };
  const chave = normalizarNomeMedico(nome);
  if (!chave) return { encontrados: [], erro: 'Nome não identificado. Pergunte de qual profissional se trata.' };
  const encontrados = profissionais.filter(p => {
    const canonico = normalizarNomeMedico(p.nome);
    return canonico === chave || canonico.split(' ').includes(chave);
  });
  if (!encontrados.length) return { encontrados: [], erro: 'Profissional não localizado na conta autorizada. Não presumir cadastro.' };
  if (encontrados.length > 1) return { encontrados: [], erro: 'Nome ambíguo. Peça o nome completo; não escolha um profissional.' };
  return { encontrados };
}

/** Roteamento somente pela descoberta autenticada persistida.
 * Não tenta inferir "sim" com regex: a ferramenta interpreta a fala.
 */
function exigeDecisaoVinculo(entrada:EntradaAgente,deps:DependenciasAgente):boolean{
  const fonte=entrada.estadoConversa?.descoberta;
  return Boolean(!entrada.semConta&&deps.confirmarProfissionais&&
    entrada.estadoConversa?.faseAgenda==='CONFIRMACAO_PENDENTE'&&fonte&&
    ['tribemd','amplimed'].includes(fonte.agenda)&&
    Array.isArray(fonte.nomes)&&fonte.nomes.length>0);
}

function exigeRegistroPeriodo(entrada:EntradaAgente,deps:DependenciasAgente):boolean{
  const e=entrada.estadoConversa;
  const medico=entrada.profissionais.find(p=>p.id===e?.profissionalConfirmadoId);
  const pesquisa=medico?e?.pesquisasRegistro?.[medico.id]:undefined;
  const legadoSemPergunta=profissionalComVinculoConfirmado(entrada)&&e?.perguntaPendente==null&&
    !e?.periodoConferencia&&pesquisa?.nome===medico?.nome&&
    pesquisa?.estado==='aguardando_confirmacao'&&pesquisa.confirmacaoAdiada===true;
  return Boolean(deps.registrarPeriodoConferencia&&medico&&
    (e?.perguntaPendente==='periodo'||legadoSemPergunta));
}

function exigeRevisaoRegistro(entrada:EntradaAgente,deps:DependenciasAgente):boolean{
  const id=entrada.estadoConversa?.profissionalConfirmadoId;
  const pesquisa=id?entrada.estadoConversa?.pesquisasRegistro?.[id]:undefined;
  return Boolean(!entrada.semConta&&deps.adiarConfirmacaoRegistro&&
    (deps.aprovarRegistroProfissional||deps.solicitarLinkRegistro)&&id&&
    entrada.profissionais.some(p=>p.id===id&&p.nome===pesquisa?.nome)&&
    pesquisa?.estado==='aguardando_confirmacao'&&!pesquisa.confirmacaoAdiada);
}

export function criarAgenteNoto(
  entrada: EntradaAgente,
  deps: DependenciasAgente,
  opcoesTurno?: {
    readonly aoIniciarBackground?: () => void;
    readonly aoCompletudePesquisa?: (completude: CompletudePesquisa) => void;
    readonly leituraEmocional?: LeituraEmocionalMensagem;
  }
) {
  const escolhaAtual = escolhaAgendaExplicita(entrada.texto);
  const agendaEmFoco = escolhaAtual ?? entrada.estadoConversa?.agendaEscolhida;
  const agendaConsulta = escolhaAtual ?? agendaDaPergunta(entrada.texto) ?? agendaEmFoco;
  const profissionais = entrada.profissionais.filter(p => p.id && nomeProfissionalValido(p.nome)).slice(0, 21);
  // Descoberta já comprovada e pendente é a única condição que ativa
  // a ferramenta obrigatória. O modelo decide a INTENÇÃO (inclusive negar
  // ou esclarecer); o código nunca converte um "sim" em autorização por regex.
  // Sem essa evidência, nenhum toolChoice de escrita é imposto.
  const confirmacaoPendente=exigeDecisaoVinculo(entrada,deps);
  const ehSaudacaoPura = ehSaudacaoPuraMensagem(entrada.texto)
    && !entrada.dossiePesquisaRecebido
    && !entrada.comprovanteRecebidoNoTurno
    && !entrada.acaoAgendadaRecebida;
  // Nunca expor o ID técnico ao modelo, nem usá-lo como nome de profissional.
  const ancoraDaConta = async () => entrada.semConta ? null : await deps.referenciaContaAgenda?.() ?? null;
  const registrar = (nome: FerramentaNoto, codigo: CodigoFerramenta, inicio: number) =>
    deps.registrarFerramenta?.({ nome, codigo, duracaoMs: Math.max(0, Date.now() - inicio) });
  const consultarConta = tool({
    name: 'consultar_contexto_conta',
    description: 'Primeiro passo: verificar se há conta e quais profissionais estão autorizados. Não cria cadastros.',
    parameters: schemaObjetoVazioTool(),
    async execute() {
      const inicio = Date.now();
      registrar('consultar_contexto_conta', entrada.semConta ? 'CONTA_NAO_ENCONTRADA' : 'CONTA_AUTORIZADA', inicio);
      return {
        contaCadastrada: !entrada.semConta,
        profissionais: entrada.semConta ? [] : profissionais.map(p => p.nome),
        painel: painelSeguro(entrada.painelUrl),
        etapasPossiveis: ['identificar conta', 'escolher agenda', 'conexão em página segura', 'descobrir profissionais na agenda', 'confirmar nomes descobertos'],
        escolhasJaResolvidas: entrada.estadoConversa ?? {},
        verificacaoAgendaPendente: entrada.verificacaoAgendaPendente??false,
        situacaoUltimoLink: entrada.situacaoUltimoLink??null,
        agendasSuportadas: ['TribeMD', 'Amplimed']
      };
    }
  });

  const consultarAgendas = tool({
    name: 'consultar_status_agendas',
    description: 'Verifica o estado REAL das conexões TribeMD e Amplimed do profissional. Não consulta atendimentos nem notas.',
    parameters: z.object({ profissional: z.string().nullable() }),
    async execute({ profissional }) {
      const inicio = Date.now();
      const registrarStatus = (codigo: CodigoFerramenta) => registrar('consultar_status_agendas', codigo, inicio);
      if (entrada.semConta) {
        registrarStatus('DEPENDENCIA_CONTA');
        return { ok: false, motivo: 'SEM_CADASTRO_AUTORIZADO' };
      }
      // Sem nome profissional confirmado, consultar o acesso da CONTA.
      // Em contas já configuradas, mantém consulta por profissional explícito.
      const referencia = profissional === null && !profissionais.length
        ? await ancoraDaConta().catch(()=>null) : null;
      if (profissional === null && !profissionais.length && !referencia) {
        registrarStatus('DEPENDENCIA_CONTA');
        return {ok:false,motivo:'REFERENCIA_CONTA_NAO_ENCONTRADA'};
      }
      const resolucao = referencia ? {encontrados:[{id:referencia,nome:'conta'}]} : identificar(profissional,profissionais);
      if ('erro' in resolucao && resolucao.erro) {
        registrarStatus(resolucao.erro.includes('ambíguo') ? 'PROFISSIONAL_AMBIGUO' : 'PROFISSIONAL_NAO_ENCONTRADO');
        return { ok: false, motivo: resolucao.erro };
      }
      if (resolucao.encontrados.length > 20) {
        registrarStatus('FERRAMENTA_INDISPONIVEL');
        return { ok: false, motivo: 'MUITOS_PROFISSIONAIS' };
      }
      const resultados = await Promise.all(resolucao.encontrados.map(async p => {
        try {
          const s = await deps.consultarStatus(p.id);
          // Verificar "a agenda" em geral exige resultado de ambas as fontes.
          if (!s.tribemd.indisponivel && !s.amplimed.indisponivel) {
            deps.aoComprovante?.({ tipo: 'verificar_agenda', profissionalId: p.id });
          }
          if (!s.tribemd.indisponivel) {
            deps.aoComprovante?.({ tipo: 'verificar_agenda', profissionalId: p.id, agenda: 'tribemd' });
            if (s.tribemd.conectada) deps.aoComprovante?.({ tipo: 'conectar_agenda', profissionalId: p.id, agenda: 'tribemd' });
          }
          if (!s.amplimed.indisponivel) {
            deps.aoComprovante?.({ tipo: 'verificar_agenda', profissionalId: p.id, agenda: 'amplimed' });
            if (s.amplimed.conectada) deps.aoComprovante?.({ tipo: 'conectar_agenda', profissionalId: p.id, agenda: 'amplimed' });
          }
          const descrever = (e: EstadoFonte) =>
            e.motivo === 'INTEGRACAO_NAO_CONFIGURADA' ? 'integração não configurada neste ambiente' :
            e.indisponivel ? 'consulta indisponível' :
            e.conectada ? 'conectada' : e.salvo ? 'acesso salvo, conexão não confirmada' : 'não conectada';
          return {
            profissional: p.nome,
            tribemd: descrever(s.tribemd),
            amplimed: descrever(s.amplimed)
          };
        } catch { return { profissional: p.nome, erro: 'consulta indisponível; não presumir ausência de conexão' }; }
      }));
      const fontes = agendaConsulta ? [agendaConsulta] : ['tribemd', 'amplimed'] as const;
      const estados = resultados.flatMap(r => fontes.map(fonte => 'erro' in r ? 'consulta indisponível' : r[fonte]));
      const quantosIndisponiveis = estados.filter(e =>
        e === 'consulta indisponível' || e === 'integração não configurada neste ambiente').length;
      const codigo = quantosIndisponiveis === estados.length ? 'STATUS_INDISPONIVEL' :
        quantosIndisponiveis ? 'STATUS_PARCIAL' :
        estados.includes('conectada') ? 'STATUS_CONECTADO' : 'STATUS_NAO_CONECTADO';
      const faltaConfig = estados.includes('integração não configurada neste ambiente');
      registrarStatus(faltaConfig ? 'INTEGRACAO_NAO_CONFIGURADA' : codigo);
      return { ok: true, codigo: faltaConfig ? 'INTEGRACAO_NAO_CONFIGURADA' : codigo, estados: agendaConsulta
          ? resultados.map(r => 'erro' in r ? r : { profissional: r.profissional, [agendaConsulta]: r[agendaConsulta] })
          : resultados, agendaConsulta,
        observacao: faltaConfig
          ? 'A integração não está configurada neste ambiente. Não é falha da TribeMD ou Amplimed e repetir a consulta não resolve. É necessária configuração local antes do link seguro. Senhas só na página segura.'
          : 'Estado das conexões somente; nenhuma consulta ou nota foi verificada. Falha de consulta não comprova desconexão.' };
    }
  });

  const orientarConexao = tool({
    name: 'orientar_conexao_agenda',
    description: 'Após a escolha explícita de TribeMD ou Amplimed, verifica as dependências e orienta o passo seguro. Não envia links nem captura senhas.',
    parameters: z.object({ agenda: z.enum(['tribemd', 'amplimed']), profissional: z.string().nullable() }),
    async execute({ agenda, profissional }) {
      const inicio = Date.now();
      if (agendaConsulta && agenda !== agendaConsulta) {
        registrar('orientar_conexao_agenda','AGENDA_FORA_DO_FOCO',inicio);
        return {pronto: false,motivo:'AGENDA_FORA_DO_FOCO',agendaEscolhida:agendaConsulta};
      }
      const log = (codigo: CodigoFerramenta) => registrar('orientar_conexao_agenda', codigo, inicio);
      const plataforma = agenda === 'tribemd' ? 'TribeMD' : 'Amplimed';
      const painel = painelSeguro(entrada.painelUrl);
      if (entrada.semConta) {
        log('DEPENDENCIA_CONTA');
        return { pronto: false, proximaEtapa: 'Vincular este WhatsApp a uma conta ' + painel, agendaEscolhida: plataforma };
      }
      if (profissional === null && entrada.estadoConversa?.profissionalConfirmadoId) {
        profissional = profissionais.find(p => p.id === entrada.estadoConversa?.profissionalConfirmadoId)?.nome ?? null;
      }
      // Primeira conexão é da CONTA. O esquema de links exige um medico_id
      // como referência técnica de armazenamento, não identidade profissional.
      if (profissional === null) {
        const referencia = await ancoraDaConta().catch(() => null);
        if (!referencia) {
          log('DEPENDENCIA_CONTA');
          return { pronto: false, agendaEscolhida: plataforma,
            proximaEtapa: 'A conta não tem referência técnica para o Cofre. Não criar nem escolher automaticamente um médico.' };
        }
        try {
          const estado = (await deps.consultarStatus(referencia))[agenda];
          if (estado.motivo === 'INTEGRACAO_NAO_CONFIGURADA') {
            log('INTEGRACAO_NAO_CONFIGURADA');
            return { pronto: false, agendaEscolhida: plataforma, codigo: 'INTEGRACAO_NAO_CONFIGURADA',
              proximaEtapa: 'A integração ainda não está configurada neste ambiente do Noto. Não é falha da plataforma e repetir não resolverá.' };
          }
          if (estado.indisponivel) {
            log('STATUS_INDISPONIVEL');
            return { pronto: false, agendaEscolhida: plataforma, codigo: 'STATUS_INDISPONIVEL',
              proximaEtapa: 'Não consegui conferir a conexão agora; não presumir desconexão.' };
          }
          if (estado.conectada) {
            log('CONEXAO_EXISTENTE');
            return { pronto: true, agendaEscolhida: plataforma,
              orientacao: 'A agenda da conta já está conectada. Chame descobrir_profissionais_agenda com profissional=null para consultar nomes reais. Só depois peça confirmação.' };
          }
          log('CONEXAO_PENDENTE');
          return { pronto: false, agendaEscolhida: plataforma,
            proximaEtapa: 'Pode solicitar o link seguro para esta conta sem escolher médico. Chame solicitar_link_seguro_agenda com profissional=null; depois do login pelo navegador, descubra nomes reais e peça confirmação. Senha somente na página segura ' + painel + '.' };
        } catch {
          log('STATUS_INDISPONIVEL');
          return { pronto: false, agendaEscolhida: plataforma, codigo: 'STATUS_INDISPONIVEL',
            proximaEtapa: 'Não consegui verificar a conexão agora. Nenhum médico foi selecionado.' };
        }
      }
      const resolucao = identificar(profissional, profissionais);
      if (resolucao.erro) {
        log(resolucao.erro.includes('ambíguo') ? 'PROFISSIONAL_AMBIGUO' : 'PROFISSIONAL_NAO_ENCONTRADO');
        return { pronto: false, proximaEtapa: resolucao.erro, agendaEscolhida: plataforma };
      }
      if (resolucao.encontrados.length !== 1) {
        log('DEPENDENCIA_PROFISSIONAL');
        return { pronto: false, proximaEtapa: 'Perguntar a qual profissional pertence a agenda: ' + resolucao.encontrados.map(p => p.nome).join(', '), agendaEscolhida: plataforma };
      }
      const p = resolucao.encontrados[0]!;
      // O modelo não pode transformar um nome encontrado na conta em uma escolha
      // do usuário. Exigir menção explícita ou confirmação da última pergunta.
      const palavrasUsuario = normalizarNomeMedico(entrada.texto).split(/[^a-z0-9]+/i);
      const tokensNome = normalizarNomeMedico(p.nome).split(/[^a-z0-9]+/i)
        .filter(t => t.length >= 3 && !['dra', 'dr', 'medico', 'medica'].includes(t));
      const mencionado = tokensNome.some(t => palavrasUsuario.includes(t));
      const ultimaResposta = (entrada.contexto ?? []).at(-1) ?? '';
      const confirmouUltimaPergunta = /^(sim|isso|correto|confirmo|pode ser)[.! ]*$/i.test(entrada.texto.trim()) &&
        ultimaResposta.includes('?') && tokensNome.some(t => normalizarNomeMedico(ultimaResposta).split(/[^a-z0-9]+/i).includes(t));
      const jaConfirmado = entrada.estadoConversa?.profissionalConfirmadoId === p.id;
      if (!mencionado && !confirmouUltimaPergunta && !jaConfirmado) {
        log('DEPENDENCIA_PROFISSIONAL');
        return { pronto: false, agendaEscolhida: plataforma, proximaEtapa:
          'O profissional ainda não foi escolhido explicitamente. Pergunte para qual profissional a agenda será configurada; não presuma pelo cadastro.' };
      }
      try {
        const s = await deps.consultarStatus(p.id);
        const estado = s[agenda];
        if (estado.indisponivel) {
          if (estado.motivo === 'INTEGRACAO_NAO_CONFIGURADA') {
            log('INTEGRACAO_NAO_CONFIGURADA');
            return { pronto: false, profissional: p.nome, agendaEscolhida: plataforma,
              codigo: 'INTEGRACAO_NAO_CONFIGURADA',
              proximaEtapa: 'Esta integração ainda não está configurada na homologação do Noto. Não é falha da plataforma. Não ofereça tentar mais tarde: a configuração local precisa ser concluída antes. Senhas somente na página segura.' };
          }
          log('STATUS_INDISPONIVEL');
          return { pronto: false, profissional: p.nome, agendaEscolhida: plataforma, codigo: 'STATUS_INDISPONIVEL',
            proximaEtapa: 'Não foi possível consultar o estado interno do Cofre agora. Não afirmar que a agenda está desconectada nem pedir ao usuário para descobrir o estado técnico. Ofereça tentar verificar novamente mais tarde.' };
        }
        if (estado.conectada) {
          log('CONEXAO_EXISTENTE');
          deps.aoComprovante?.({ tipo: 'conectar_agenda', profissionalId: p.id, agenda });
          deps.aoComprovante?.({ tipo: 'verificar_agenda', profissionalId: p.id, agenda });
          return { pronto: true, profissional: p.nome, agendaEscolhida: plataforma, orientacao: 'Já conectada. Não reconectar.' };
        }
        log('CONEXAO_PENDENTE');
        return { pronto: false, profissional: p.nome, agendaEscolhida: plataforma,
          proximaEtapa: (estado.salvo ? 'Conferir/reconectar acesso salvo, conexão não confirmada' : 'Conectar agenda') + ' na página segura ' + painel + '. Não pedir senha pelo WhatsApp.' };
      } catch {
        log('STATUS_INDISPONIVEL');
        return { pronto: false, profissional: p.nome, agendaEscolhida: plataforma, codigo: 'STATUS_INDISPONIVEL',
          proximaEtapa: 'A consulta interna falhou. Não presumir conexão ou desconexão nem pedir ao usuário para investigar a falha técnica; ofereça uma nova tentativa mais tarde.' };
      }
    }
  });

  function incluirLeituraVerificada<T extends {ok:boolean}>(resultado:T,acao:'panorama_consultado'|'conferencia_realizada'){
    if(!resultado.ok||!continuidadeResultado)return resultado;
    continuidadeResultado.fatos.consultouNotas=true;
    if(!continuidadeResultado.acoesConcluidas.includes(acao))continuidadeResultado.acoesConcluidas.push(acao);
    deps.aoContinuidadeOnboarding?.(continuidadeResultado);
    return {...resultado,continuidadeAtualizada:{fatos:continuidadeResultado.fatos,acoesConcluidas:continuidadeResultado.acoesConcluidas}};
  }
  const extras: ReturnType<typeof tool>[] = [];
  if (deps.consultarPanorama) extras.push(tool({
    name: 'consultar_panorama_operacional',
    description: 'Consulta registros fiscais reais dos últimos 30 dias dos médicos da conta. profissional=null consulta todos os médicos confirmados. Não infere atendimento sem nota, nem emite.',
    parameters: z.object({ profissional: z.string().nullable() }),
    async execute({ profissional }) {
      const inicio = Date.now();
      const r = identificar(profissional, profissionais);
      if (r.erro || !r.encontrados.length) {
        deps.aoPanorama?.(null, { ok: false, motivo: !profissionais.length ? 'SEM_PROFISSIONAIS_CONFIRMADOS' : 'ESCOPO_NAO_CONFERIDO' });
        registrar('consultar_panorama_operacional',
          r.erro?.includes('ambíguo') ? 'PROFISSIONAL_AMBIGUO' : 'DEPENDENCIA_PROFISSIONAL', inicio);
        return { ok: false, motivo: r.erro ?? 'SEM_PROFISSIONAIS_CONFIRMADOS' };
      }
      try {
        const resultado = await deps.consultarPanorama!(r.encontrados.map(p => p.id));
        if (!resultado.ok) {
          deps.aoPanorama?.(profissional, resultado);
          registrar('consultar_panorama_operacional', 'PANORAMA_FISCAL_INDISPONIVEL', inicio);
          return incluirLeituraVerificada(resultado,'panorama_consultado');
        }
        deps.aoPanorama?.(profissional === null ? null : r.encontrados[0]!.nome, resultado);
        registrar('consultar_panorama_operacional', 'PANORAMA_FISCAL_CONSULTADO', inicio);
        return resultado;
      } catch {
        deps.aoPanorama?.(profissional, { ok: false, motivo: 'DADOS_FISCAIS_INDISPONIVEIS' });
        registrar('consultar_panorama_operacional', 'PANORAMA_FISCAL_INDISPONIVEL', inicio);
        return { ok: false, motivo: 'DADOS_FISCAIS_INDISPONIVEIS' };
      }
    }
  }));
  // Um único trabalho de comparação por turno. O modelo não pode forçar
  // leituras repetidas do portal nem migrar de médico durante a execução.
  let conferenciaEscolhida: string | null = null;
  let conferenciaEmVoo: Promise<ResultadoConferencia> | null = null;
  async function conferirAtendimentos(profissional:string, agenda:AgendaEscolhida, desde?:string) {
      const inicio = Date.now();
      const entregar = (resultado: ResultadoConferencia) => {
        deps.aoConferencia?.(resultado);
        registrar('conferir_atendimentos_e_notas', resultado.ok ? 'CONFERENCIA_REALIZADA' : 'CONFERENCIA_PENDENTE', inicio);
        return incluirLeituraVerificada(resultado,'conferencia_realizada');
      };
      const r = identificar(profissional, profissionais);
      if (r.erro || r.encontrados.length !== 1) return entregar({ok:false,motivo:'ESCOPO_NAO_CONFERIDO'});
      const medico = r.encontrados[0]!;
      const texto = normalizarNomeMedico(entrada.texto);
      const nomesCitados = profissionais.filter(p => {
        const normalizado=normalizarNomeMedico(p.nome);
        return normalizado && (texto.includes(normalizado) ||
          normalizado.split(' ').some(token => token.length >= 4 && texto.split(' ').includes(token)));
      });
      // Uma mensagem que cita outro médico (ou vários) não herda o foco antigo.
      if (nomesCitados.length > 1 || (nomesCitados.length === 1 && nomesCitados[0]!.id !== medico.id)) {
        return entregar({ok:false,motivo:'ESCOPO_NAO_CONFERIDO'});
      }
      const focoValido = entrada.estadoConversa?.profissionalConfirmadoId === medico.id ||
        (nomesCitados.length === 1 && nomesCitados[0]!.id === medico.id) ||
        profissionais.length === 1;
      if (!focoValido) return entregar({ok:false,motivo:'ESCOPO_NAO_CONFERIDO'});
      try {
        const status=await deps.consultarStatus(medico.id);
        const conectadas=(['tribemd','amplimed'] as const).filter(fonte =>
          status[fonte].conectada && !status[fonte].indisponivel);
        const citouTribe=/\btribe(?:md)?\b/i.test(entrada.texto);
        const citouAmplimed=/\bamplimed\b/i.test(entrada.texto);
        if ((citouTribe && citouAmplimed) ||
            (citouTribe && agenda!=='tribemd') ||
            (citouAmplimed && agenda!=='amplimed')) {
          return entregar({ok:false,motivo:'AGENDA_AMBIGUA'});
        }
        const explicitou=agenda==='tribemd' ? citouTribe : citouAmplimed;
        const agendaJustificada=explicitou || entrada.estadoConversa?.agendaEscolhida===agenda ||
          (conectadas.length===1 && conectadas[0]===agenda && !status[agenda==='tribemd'?'amplimed':'tribemd'].indisponivel);
        if (!agendaJustificada || !conectadas.includes(agenda)) {
          return entregar({ok:false,motivo:!agendaJustificada?'AGENDA_AMBIGUA':'INTEGRACAO_INDISPONIVEL'});
        }
        const chave=medico.id+':'+agenda;
        if (conferenciaEscolhida && conferenciaEscolhida !== chave) {
          return entregar({ok:false,motivo:'ESCOPO_NAO_CONFERIDO'});
        }
        conferenciaEscolhida=chave;
        if(deps.solicitarTrabalho) {
          const pedido=await deps.solicitarTrabalho('conferencia_fiscal',agenda,medico.id,...(desde?[desde] as const:[]));
          deps.aoTrabalho?.({tipo:'conferencia_fiscal',agenda,estado:pedido});
          registrar('conferir_atendimentos_e_notas',pedido.ok?'TRABALHO_REGISTRADO':'TRABALHO_INDISPONIVEL',inicio);
          return pedido.ok?{ok:true,estado:pedido.estado,observacao:'A consulta está em andamento fora deste turno; nenhuma nota foi confirmada nesta execução.'}:
            {ok:false,motivo:pedido.motivo};
        }
        conferenciaEmVoo??=deps.consultarConferencia!(medico.id,agenda,...(desde?[desde] as const:[]));
        return entregar(await conferenciaEmVoo);
      } catch {
        return entregar({ok:false,motivo:'INTEGRACAO_INDISPONIVEL'});
      }
  }
  if (deps.consultarConferencia) extras.push(tool({
    name: 'conferir_atendimentos_e_notas',
    description: 'Confere a agenda real de UM médico autorizado com vínculos fiscais exatos dos últimos 30 dias; não declara consultas sem nota, não emite e não cadastra nada. Escolha a agenda somente se explícita, já confirmada ou única conectada.',
    parameters: z.object({ profissional: z.string(), agenda: z.enum(['tribemd','amplimed']) }),
    execute: ({profissional,agenda})=>conferirAtendimentos(profissional,agenda)
  }));
  let reconexaoAgenda:Promise<unknown>|undefined;
  async function orientarReconexao(agenda:AgendaEscolhida,profissional:string|null,motivo:string,inicio:number) {
    registrar('descobrir_profissionais_agenda','CONEXAO_PENDENTE',inicio);
    reconexaoAgenda??=deps.solicitarLinkAgenda
      ? solicitarLinkSeguroAgenda({agenda,profissional}) : Promise.resolve();
    await reconexaoAgenda;
    return {ok:false,motivo};
  }
  async function descobrirProfissionaisAgenda({agenda,profissional}:{agenda:AgendaEscolhida;profissional:string|null}) {
      const inicio=Date.now();
      if (agendaEmFoco && agenda !== agendaEmFoco) {
        registrar('descobrir_profissionais_agenda','AGENDA_FORA_DO_FOCO',inicio);
        return {ok:false,motivo:'AGENDA_FORA_DO_FOCO',agendaEscolhida:agendaEmFoco};
      }
      const r=profissional === null ? null : identificar(profissional,profissionais);
      if (r && (r.erro || r.encontrados.length!==1)) {
        registrar('descobrir_profissionais_agenda','PROFISSIONAL_NAO_ENCONTRADO',inicio);
        return {ok:false,motivo:'PROFISSIONAL_NAO_RESOLVIDO'};
      }
      const id=r ? r.encontrados[0]!.id : await ancoraDaConta().catch(()=>null);
      if (!id) {
        registrar('descobrir_profissionais_agenda','DEPENDENCIA_CONTA',inicio);
        return {ok:false,motivo:'CONTA_NAO_IDENTIFICADA'};
      }
      try {
        const status=(await deps.consultarStatus(id))[agenda];
        if (status.indisponivel) {
          registrar('descobrir_profissionais_agenda',
            status.motivo === 'INTEGRACAO_NAO_CONFIGURADA' ? 'INTEGRACAO_NAO_CONFIGURADA' : 'STATUS_INDISPONIVEL',inicio);
          return {ok:false,motivo:status.motivo === 'INTEGRACAO_NAO_CONFIGURADA'
            ? 'INTEGRACAO_NAO_CONFIGURADA' : 'CONEXAO_INDISPONIVEL'};
        }
        if (!status.conectada) {
          return orientarReconexao(agenda,profissional,status.salvo?'ACESSO_SALVO_SEM_CONEXAO':'AGENDA_NAO_CONECTADA',inicio);
        }
        if(deps.solicitarTrabalho) {
          // A referência técnica de uma conexão legada pode ser médico da conta.
          // Isso NÃO atribui consulta ao médico; apenas reusa a sessão correta.
          const referenciaLegada=contaDoCofreId(id)?null:id;
          const pedido=await deps.solicitarTrabalho('descoberta_agenda',agenda,referenciaLegada);
          deps.aoTrabalho?.({tipo:'descoberta_agenda',agenda,estado:pedido});
          registrar('descobrir_profissionais_agenda',pedido.ok?'TRABALHO_REGISTRADO':'TRABALHO_INDISPONIVEL',inicio);
          return pedido.ok?{ok:true,estado:pedido.estado,observacao:'A leitura dos nomes será entregue quando o navegador concluir. Nenhum nome novo foi confirmado ainda.'}:
            {ok:false,motivo:pedido.motivo};
        }
        const resultado=await deps.descobrirProfissionais!(id,agenda);
        if(!resultado.ok && (resultado.motivo==='AGENDA_NAO_CONECTADA'||resultado.motivo==='ACESSO_SALVO_SEM_CONEXAO')){
          return orientarReconexao(agenda,profissional,resultado.motivo,inicio);
        }
        const nomes = resultado.ok ? (resultado.nomes??[]).filter(nomeProfissionalValido).slice(0,20) : [];
        registrar('descobrir_profissionais_agenda',resultado.ok ? (nomes.length ? 'PROFISSIONAIS_ENCONTRADOS' : 'PROFISSIONAIS_NAO_IDENTIFICADOS') : 'STATUS_INDISPONIVEL',inicio);
        if (resultado.ok && nomes.length) deps.aoComprovante?.({ tipo: 'descobrir_profissionais', profissionalId: id, agenda });
        return resultado.ok ? {ok:true,nomes, aviso:'Nomes da leitura real da agenda, ainda não confirmados nem vinculados. Não apresentar cadastro técnico.'}
          : {ok:false,motivo:resultado.motivo??'LEITURA_INDISPONIVEL'};
      } catch {
        registrar('descobrir_profissionais_agenda','STATUS_INDISPONIVEL',inicio);
        return {ok:false,motivo:'LEITURA_INDISPONIVEL'};
      }
    }
  if (deps.descobrirProfissionais) extras.push(tool({
    name: 'descobrir_profissionais_agenda',
    description: 'Após conexão comprovada, consulta nomes REAIS na agenda. profissional=null usa somente referência técnica da conta (sem escolher médico). Nunca revela pacientes.',
    parameters: z.object({ agenda: z.enum(['tribemd','amplimed']), profissional: z.string().nullable() }),
    execute:descobrirProfissionaisAgenda
  }));
  // Consentimento interpretado pelo mesmo agente conversacional, com alvo
  // limitado pela descoberta autenticada. Nenhuma regex de "sim" é permissão.
  let vinculoNesteTurno=false;
  if (deps.confirmarProfissionais&&entrada.estadoConversa?.faseAgenda!=='VINCULO_CONFIRMADO') extras.push(tool({
    name:'confirmar_profissionais_descobertos',
    description:'Ferramenta obrigatória quando existir descoberta autenticada aguardando confirmação. Para o primeiro vínculo, com um único profissional comprovado na agenda conectada da conta, use confirmar para antecipar o vínculo. Se já houver profissional confirmado, só confirme outro mediante pedido explícito de vínculo com o nome. Use negar quando houver recusa, corrigir quando houver correção e esclarecer quando houver dúvida ou alvo incerto. Com vários nomes, confirmar exige pedido explícito com o nome. Não reler a agenda, não pesquisar CRM/RQE na mesma ferramenta.',
    parameters:z.object({
      agenda:z.enum(['tribemd','amplimed']),
      profissionalBase:z.string().nullable(),
      decisao:z.enum(['confirmar','negar','corrigir','esclarecer']),
      nomes:z.array(z.string().trim().min(2).max(150)).max(10).default([])
    }),
    async execute({agenda,profissionalBase,decisao,nomes}){
      const inicio=Date.now();
      if(vinculoNesteTurno){
        registrar('confirmar_profissionais_descobertos','DEPENDENCIA_CONFIRMACAO',inicio);
        deps.aoVinculoResultado?.({ok:false,motivo:'VINCULO_JA_PROCESSADO_NO_TURNO'});
        return {ok:false,motivo:'VINCULO_JA_PROCESSADO_NO_TURNO'};
      }
      const decisaoValidada=decidirVinculo(entrada.estadoConversa,{
        agenda,decisao,nomes,mensagem:entrada.texto
      });
      if(!decisaoValidada.ok){
        registrar('confirmar_profissionais_descobertos',decisaoValidada.motivo,inicio);
        deps.aoVinculoResultado?.({ok:false,motivo:decisaoValidada.motivo});
        return {ok:false,motivo:decisaoValidada.motivo,proximaEtapa:explicarVinculoNaoExecutado(decisaoValidada.motivo)};
      }
      // Uma escolha por turno permite que cada confirmação tenha uma prova
      // e uma pesquisa identificável; não inferir autorização em lote.
      if(decisaoValidada.nomes.length!==1){
        registrar('confirmar_profissionais_descobertos','PROFISSIONAL_AMBIGUO',inicio);
        deps.aoVinculoResultado?.({ok:false,motivo:'ALVO_AMBIGUO'});
        return {ok:false,motivo:'ALVO_AMBIGUO'};
      }
      const base=profissionalBase===null?null:identificar(profissionalBase,profissionais);
      const baseId=base?base.encontrados.length===1?base.encontrados[0]!.id:null:
        await ancoraDaConta().catch(()=>null);
      if(!baseId){
        registrar('confirmar_profissionais_descobertos','PROFISSIONAL_NAO_ENCONTRADO',inicio);
        deps.aoVinculoResultado?.({ok:false,motivo:'CONTA_NAO_IDENTIFICADA'});
        return {ok:false,motivo:'CONTA_NAO_IDENTIFICADA'};
      }
      vinculoNesteTurno=true;
      try{
        // Status é barato; NÃO reabrir a agenda de 62s. Nomes são o snapshot
        // autenticado e persistido quando a conexão foi comprovada.
        const status=(await deps.consultarStatus(baseId))[agenda];
        if(status.indisponivel||!status.conectada){
          const motivo=status.indisponivel?'STATUS_INDISPONIVEL':'CONEXAO_PENDENTE';
          registrar('confirmar_profissionais_descobertos',motivo,inicio);
          deps.aoVinculoResultado?.({ok:false,motivo});
          return {ok:false,motivo,observacao:'Vínculo não executado. CRM/RQE não foram consultados nem validados.'};
        }
        const r=await deps.confirmarProfissionais!(baseId,decisaoValidada.nomes);
        if(!r.ok){
          registrar('confirmar_profissionais_descobertos','PROFISSIONAL_AMBIGUO',inicio);
          deps.aoVinculoResultado?.({ok:false,motivo:r.motivo??'VINCULO_INDISPONIVEL'});
          return {ok:false,motivo:r.motivo??'VINCULO_INDISPONIVEL',observacao:'Não fiz pesquisa ou cadastro de CRM/RQE.'};
        }
        const medico=r.medicos?.[0];
        // A conta já confirmou a operação. Conservar o marco mesmo se a
        // gravação da etapa ou o agendamento CRM levar mais que o turno.
        deps.aoVinculoResultado?.({ok:true,nome:decisaoValidada.nomes[0]!,registrado:false,pesquisa:'indisponivel'});
        let pesquisa:'agendada'|'ja_existe'|'indisponivel'='indisponivel';
        let registrado=Boolean(medico);
        if(medico&&deps.aoVinculo){
          const acompanhamento=await deps.aoVinculo(agenda,medico);
          pesquisa=acompanhamento.pesquisa;
          registrado=acompanhamento.registrado;
        }
        registrar('confirmar_profissionais_descobertos','PROFISSIONAIS_CONFIRMADOS',inicio);
        deps.aoVinculoResultado?.({ok:true,nome:decisaoValidada.nomes[0]!,registrado,pesquisa});
        deps.aoComprovante?.({tipo:'vincular_profissionais',profissionalId:baseId,agenda});
        return {ok:true,vinculoRegistrado:registrado,nome:decisaoValidada.nomes[0],
          pesquisaPublica:pesquisa==='agendada'?'iniciada':pesquisa==='ja_existe'?'ja_em_andamento':'indisponivel',
          observacao:'CRM/RQE ainda não foram pesquisados nem validados. Nenhum dado profissional foi gravado.'};
      }catch{
        registrar('confirmar_profissionais_descobertos','FERRAMENTA_INDISPONIVEL',inicio);
        deps.aoVinculoResultado?.({ok:false,motivo:'OPERACAO_INDISPONIVEL'});
        return {ok:false,motivo:'OPERACAO_INDISPONIVEL',observacao:'Não afirmar falha de validação de CRM/RQE; a operação de vínculo não terminou com evidência.'};
      }
    }
  }));
  async function executarLinkSeguroAgenda({agenda,profissional}:{agenda:AgendaEscolhida;profissional:string|null}) {
      const inicio=Date.now();
      const fonte = agenda === 'tribemd' ? 'tribe(?:md)?' : 'amplimed';
      const recusada = new RegExp(`\\b(?:nao|nem) (?:uso|utilizo|quero usar|quero conectar) (?:a )?${fonte}\\b`);
      if (recusada.test(normalizarNomeMedico(entrada.texto))) {
        registrar('solicitar_link_seguro_agenda','AGENDA_RECUSADA',inicio);
        return {aceitoParaEnvio:false,motivo:'AGENDA_RECUSADA'};
      }
      const r=profissional === null ? null : identificar(profissional,profissionais);
      const id=r ? r.encontrados.length===1 ? r.encontrados[0]!.id : null
        : await ancoraDaConta().catch(()=>null);
      const escolhido=profissional === null || (r?.encontrados.length===1 &&
        (entrada.estadoConversa?.profissionalConfirmadoId===id ||
        normalizarNomeMedico(entrada.texto).includes(normalizarNomeMedico(profissional))));
      const mencionouTribe = /\btribe(?:md)?\b/i.test(entrada.texto);
      const mencionouAmpli = /\bamplimed\b/i.test(entrada.texto);
      const agendaEscolhida = agendaEmFoco ? agendaEmFoco === agenda :
        mencionouTribe !== mencionouAmpli && (agenda === 'tribemd' ? mencionouTribe : mencionouAmpli);
      if (agendaConsulta && agenda !== agendaConsulta) {
        registrar('solicitar_link_seguro_agenda','AGENDA_FORA_DO_FOCO',inicio);
        return {aceitoParaEnvio:false,motivo:'AGENDA_FORA_DO_FOCO',agendaEscolhida:agendaEmFoco};
      }
      if (!id || !escolhido || !agendaEscolhida) {
        registrar('solicitar_link_seguro_agenda', !id?'DEPENDENCIA_CONTA':'DEPENDENCIA_PROFISSIONAL',inicio);
        return {aceitoParaEnvio:false,motivo:!id?'CONTA_NAO_IDENTIFICADA':'ESCOLHA_DE_AGENDA_NECESSARIA'};
      }
      try {
        const estado=(await deps.consultarStatus(id))[agenda];
        if (estado.indisponivel) {
          registrar('solicitar_link_seguro_agenda',estado.motivo==='INTEGRACAO_NAO_CONFIGURADA'?'INTEGRACAO_NAO_CONFIGURADA':'STATUS_INDISPONIVEL',inicio);
          return {aceitoParaEnvio:false,motivo:estado.motivo==='INTEGRACAO_NAO_CONFIGURADA'?'INTEGRACAO_NAO_CONFIGURADA':'NAO_CONSEGUI_VERIFICAR'};
        }
        if (estado.conectada) {
          registrar('solicitar_link_seguro_agenda','CONEXAO_EXISTENTE',inicio);
          return {aceitoParaEnvio:false,motivo:'JA_CONECTADA',
            proximaEtapa:'Conexao comprovada: descobrir profissionais na agenda antes de pedir confirmacao.'};
        }
        const resultado=await deps.solicitarLinkAgenda!(id,agenda);
        registrar('solicitar_link_seguro_agenda',resultado.aceitoParaEnvio?'LINK_ACEITO_PARA_ENVIO':'FERRAMENTA_INDISPONIVEL',inicio);
        // Jamais produzir comprovante de tarefa concluída a partir de HTTP 2xx.
        return resultado.aceitoParaEnvio
          ? {aceitoParaEnvio:true,entregue:false,
            observacao:'A Evolution aceitou o pedido de envio. Ainda não há comprovante de entrega. Não afirmar que a pessoa recebeu, não reenviar link ou URL automaticamente.'}
          : {aceitoParaEnvio:false,entregue:false,motivo:resultado.motivo??'ENVIO_INDISPONIVEL'};
      } catch {
        registrar('solicitar_link_seguro_agenda','FERRAMENTA_INDISPONIVEL',inicio);
        return {aceitoParaEnvio:false,motivo:'ENVIO_INDISPONIVEL'};
      }
    }
  const pedidosLinkAgenda = new Map<string, ReturnType<typeof executarLinkSeguroAgenda>>();
  function solicitarLinkSeguroAgenda(args:{agenda:AgendaEscolhida;profissional:string|null}) {
    const chave=JSON.stringify([args.agenda,args.profissional]);
    const pedido=pedidosLinkAgenda.get(chave)??executarLinkSeguroAgenda(args);
    pedidosLinkAgenda.set(chave,pedido);
    return pedido;
  }
  if (deps.solicitarLinkAgenda) extras.push(tool({
    name: 'solicitar_link_seguro_agenda',
    description: 'Após escolha explícita de agenda, envia link único ao operador autorizado. profissional=null permite primeira conexão pela CONTA, sem médico conhecido. Nunca recebe senha.',
    parameters: z.object({ agenda:z.enum(['tribemd','amplimed']), profissional:z.string().nullable() }),
    execute:solicitarLinkSeguroAgenda
  }));
  if (deps.consultarEntregaLink) extras.push(tool({
    name:'consultar_status_entrega_link_agenda',
    description:'Consulta comprovantes reais da mensagem que contem link seguro. Nao le token, URL ou senha; nao dispara reenvio.',
    parameters:z.object({agenda:z.enum(['tribemd','amplimed'])}),
    async execute({agenda}) {
      const inicio=Date.now();
      if (agendaConsulta && agenda !== agendaConsulta) {
        registrar('consultar_status_entrega_link_agenda','AGENDA_FORA_DO_FOCO',inicio);
        return {ok:false,motivo:'AGENDA_FORA_DO_FOCO',agendaEscolhida:agendaConsulta};
      }
      const referencia=await ancoraDaConta().catch(()=>null);
      if(!referencia) {
        registrar('consultar_status_entrega_link_agenda','DEPENDENCIA_CONTA',inicio);
        return {ok:false,motivo:'CONTA_NAO_IDENTIFICADA'};
      }
      try {
        const status=await deps.consultarEntregaLink!(referencia,agenda);
        deps.aoConsultaEntregaLink?.(agenda,status);
        registrar('consultar_status_entrega_link_agenda',
          status?.estado==='ENTREGUE'?'LINK_ENTREGUE':status?.estado==='LIDO'?'LINK_LIDO':'ENTREGA_CONSULTADA',inicio);
        if(!status) return {ok:true,estado:'SEM_EVIDENCIA',orientacao:'Nao encontrei um recibo de envio confirmado. Nao presuma entrega nem gere novo link automaticamente.'};
        const mensagens:Record<string,string>={
          ACEITO_SEM_CONFIRMACAO:'O pedido foi aceito pelo serviço de mensagens, mas ainda não há confirmação de entrega.',
          AGUARDANDO_ENTREGA:'O servidor do WhatsApp aceitou a mensagem; ainda não há confirmação de entrega ao aparelho.',
          SEM_CONFIRMACAO:'Ainda não veio confirmação de entrega. A demora não prova uma falha.',
          ENTREGUE:'O WhatsApp confirmou a entrega ao aparelho. Isso não prova que a página foi aberta.',
          LIDO:'O WhatsApp registrou leitura. Isso não prova que o link foi aberto ou que o login foi realizado.',
          ERRO_COMPROVADO:'O WhatsApp informou erro para essa mensagem; não vou reenviar o link automaticamente.'
        };
        return {ok:true,estado:status.estado,orientacao:mensagens[status.estado]??mensagens.SEM_CONFIRMACAO,
          semReenvioAutomatico:true};
      } catch {
        registrar('consultar_status_entrega_link_agenda','FERRAMENTA_INDISPONIVEL',inicio);
        return {ok:false,motivo:'STATUS_ENTREGA_INDISPONIVEL'};
      }
    }
  }));
  if (deps.consultarProntidao) extras.push(tool({
    name:'consultar_prontidao_onboarding',
    description:'Consulta apenas flags do cadastro, certificado e fiscal sem emitir, modificar ou revelar dados fiscais.',
    parameters:z.object({profissional:z.string()}),
    async execute({profissional}){
      const inicio=Date.now();
      const r=identificar(profissional,profissionais);
      if(r.encontrados.length!==1){
        registrar('consultar_prontidao_onboarding','PROFISSIONAL_NAO_ENCONTRADO',inicio);
        return {ok:false,motivo:'PROFISSIONAL_NAO_RESOLVIDO'};
      }
      try {
        const prontidao=await deps.consultarProntidao!(r.encontrados[0]!.id);
        registrar('consultar_prontidao_onboarding','PRONTIDAO_VERIFICADA',inicio);
        deps.aoComprovante?.({ tipo: 'verificar_prontidao', profissionalId: r.encontrados[0]!.id });
        return {ok:true,...prontidao,observacao:'Nenhuma emissão foi realizada e nenhuma preferência fiscal foi alterada.'};
      }catch{
        registrar('consultar_prontidao_onboarding','FERRAMENTA_INDISPONIVEL',inicio);
        return {ok:false,motivo:'PRONTIDAO_INDISPONIVEL'};
      }
    }
  }));

  // O formulário seguro é o único caminho para digitação/correção de números.
  // Confirmação de sugestão já exibida é decisão tipada, não frase fixa.
  if(deps.solicitarLinkRegistro)extras.push(tool({
    name:'solicitar_link_seguro_registro',
    description:'CRM/RQE no Cofre: autorizar solicita link quando não há ativo ou falhou comprovadamente; consultar verifica recibo sem envio; substituir exige novo consentimento explícito para invalidar link incerto/aceito sem entrega e só então criar outro. Não inferir falha pela falta de ACK.',
    parameters:z.object({
      profissional:z.string(),
      decisao:z.enum(['autorizar','recusar','esclarecer','consultar','substituir'])
    }),
    async execute({profissional,decisao}){
      const inicio=Date.now();
      const alvo=identificar(profissional,profissionais);
      const medico=alvo.encontrados.length===1?alvo.encontrados[0]:undefined;
      const estado=medico?entrada.estadoConversa?.pesquisasRegistro?.[medico.id]:undefined;
      if(!medico||entrada.estadoConversa?.profissionalConfirmadoId!==medico.id ||
         !estado||!['manual_pendente','aguardando_confirmacao','aguardando_preenchimento','link_manual_reservado'].includes(estado.estado)){
        registrar('solicitar_link_seguro_registro','DEPENDENCIA_PROFISSIONAL',inicio);
        deps.aoLinkRegistro?.({ok:false,nome:medico?.nome??'',motivo:'REVISAO_NAO_DISPONIVEL'});
        return {ok:false,motivo:'REVISAO_NAO_DISPONIVEL'};
      }
      if(!['autorizar','consultar','substituir'].includes(decisao)){
        registrar('solicitar_link_seguro_registro','DEPENDENCIA_CONFIRMACAO',inicio);
        deps.aoLinkRegistro?.({ok:false,nome:medico.nome,motivo:'SEM_AUTORIZACAO'});
        return {ok:false,motivo:'SEM_AUTORIZACAO'};
      }
      const pendencias=Object.entries(entrada.estadoConversa?.pesquisasRegistro??{})
        .filter(([_,r])=>['manual_pendente','aguardando_confirmacao','aguardando_preenchimento','link_manual_reservado'].includes(r.estado));
      if(pendencias.length>1){
        const dito=normalizarNomeMedico(entrada.texto);
        const exato=normalizarNomeMedico(medico.nome);
        const tokens=exato.split(' ').filter(t=>t.length>=4);
        const explicito=dito.includes(exato)||tokens.some(t=>dito.split(' ').includes(t)&&
          pendencias.filter(([_,p])=>normalizarNomeMedico(p.nome).split(' ').includes(t)).length===1);
        if(!explicito){
          registrar('solicitar_link_seguro_registro','PROFISSIONAL_AMBIGUO',inicio);
          deps.aoLinkRegistro?.({ok:false,nome:medico.nome,motivo:'ALVO_AMBIGUO'});
          return {ok:false,motivo:'ALVO_AMBIGUO'};
        }
      }
      try{
        const r=await deps.solicitarLinkRegistro!(medico.id,decisao==='substituir'?'substituir':decisao==='consultar'?'consultar':'solicitar');
        registrar('solicitar_link_seguro_registro',r.motivo==='ACEITO_API'?'LINK_ACEITO_PARA_ENVIO':'DEPENDENCIA_CONFIRMACAO',inicio);
        deps.aoLinkRegistro?.({ok:r.ok,nome:medico.nome,motivo:r.motivo,anteriorInvalidado:r.anteriorInvalidado});
        return {ok:r.ok,estado:r.motivo,preenchido:false,confirmado:false,
          proximaAcao:r.motivo==='FALHA_COMPROVADA'?'solicitar_novo_com_autorizacao':
            ['ENVIO_INCERTO','ACEITO_SEM_ENTREGA'].includes(r.motivo??'')?
             'consultar_recibo_ou_substituir_com_autorizacao':'verificar_estado',
          observacao:'O estado é de envio, não de preenchimento ou aprovação.'};
      }catch{
        registrar('solicitar_link_seguro_registro','FERRAMENTA_INDISPONIVEL',inicio);
        deps.aoLinkRegistro?.({ok:false,nome:medico.nome,motivo:'ENVIO_INCERTO'});
        return {ok:false,motivo:'ENVIO_INCERTO'};
      }
    }
  }));

  async function executarRevisao({profissional,decisao}:{profissional:string;decisao:'aprovar'|'corrigir'|'recusar'|'esclarecer'|'adiar'},opcoes?:{confirmarRqe:boolean}){
      if(continuidadeResultado)return {ok:false,motivo:'SOLICITACAO_JA_PROCESSADA'};
      const inicio=Date.now();
      const resolucao=identificar(profissional,profissionais);
      const medico=resolucao.encontrados.length===1?resolucao.encontrados[0]:undefined;
      const estado=medico?entrada.estadoConversa?.pesquisasRegistro?.[medico.id]:undefined;
      const falhar=(motivo:string)=>{
        registrar('revisar_registro_profissional','DEPENDENCIA_CONFIRMACAO',inicio);
        deps.aoRevisaoRegistro?.({ok:false,motivo});
        return {ok:false,motivo};
      };
      if(!medico||entrada.estadoConversa?.profissionalConfirmadoId!==medico.id ||
        estado?.estado!=='aguardando_confirmacao')
        return falhar('PESQUISA_OU_VINCULO_AINDA_PENDENTE');
      if(decisao==='adiar'){
        const adiada=await deps.adiarConfirmacaoRegistro?.(medico.id).catch(()=>false);
        if(!adiada)return falhar('ADIAMENTO_NAO_REGISTRADO');
        registrar('revisar_registro_profissional','DEPENDENCIA_CONFIRMACAO',inicio);
        deps.aoRevisaoRegistro?.({ok:true,tipo:'adiamento',nome:medico.nome});
        return {ok:true,gravado:false,confirmacaoAdiada:true,vinculoPreservado:true,
          proximaEtapa:'Continue com certificado pela ferramenta existente ou pergunte desde quando conferir os atendimentos. Não repita pesquisa, não peça aprovação de novo, não emita.'};
      }
      if(decisao==='esclarecer')return falhar('PRECISA_ESCLARECER');
      if(decisao==='recusar')return falhar('NAO_APROVADO');
      if(decisao==='corrigir'){
        if(!deps.solicitarLinkRegistro)return falhar('COFRE_INDISPONIVEL');
        const r=await deps.solicitarLinkRegistro(medico.id,'solicitar').catch(()=>({ok:false,motivo:'ENVIO_INCERTO'}));
        registrar('revisar_registro_profissional',r.motivo==='ACEITO_API'?'LINK_ACEITO_PARA_ENVIO':'DEPENDENCIA_CONFIRMACAO',inicio);
        if(!r.ok)return falhar(r.motivo??'ENVIO_INCERTO');
        deps.aoRevisaoRegistro?.({ok:true,tipo:'correcao',nome:medico.nome,motivo:r.motivo});
        return {ok:r.ok,gravado:false,
          observacao:r.ok?'Link para correção aceito pela API; aguardar preenchimento e nova aprovação.':
            'Não confirmei o envio de um link. Não alterei dados profissionais.'};
      }
      if(!estado.proposta && (estado.razao!=='ENCONTRADO' || (estado.candidatos?.length??0)!==1))
        return falhar('REGISTRO_AMBIGUO');
      if(!deps.aprovarRegistroProfissional)return falhar('GRAVACAO_INDISPONIVEL');
      const r=await (opcoes?deps.aprovarRegistroProfissional(medico.id,opcoes):deps.aprovarRegistroProfissional(medico.id)).catch(()=>({ok:false as const,motivo:'GRAVACAO_INDISPONIVEL'}));
      if(!r.ok)return falhar(r.motivo);
      registrar('revisar_registro_profissional','DADOS_PROFISSIONAIS_SALVOS',inicio);
      deps.aoRevisaoRegistro?.({ok:true,tipo:'aprovacao',nome:r.nome,crm:r.crm,rqe:r.rqe,...(opcoes?{rqeConfirmado:opcoes.confirmarRqe}:{})});
      deps.aoComprovante?.({tipo:'salvar_dados_profissionais',profissionalId:medico.id});
      if(deps.consultarProntidao)await orientarCertificado(medico);
      return {ok:true,gravado:true,crm:r.crm,rqe:r.rqe};
  }
  if(deps.aprovarRegistroProfissional || deps.solicitarLinkRegistro)extras.push(tool({
    name:'revisar_registro_profissional',
    description:'Classifique a intenção sobre a sugestão já apresentada: aprovar somente com confirmação explícita; adiar se não sabe ou não pode confirmar agora (isso não é recusa); recusar se declara que não aprova; corrigir se quer corrigir; esclarecer para perguntas ou mudança de assunto. Adiar preserva proposta e vínculo e permite continuar etapas independentes. Nunca invente autorização.',
    parameters:z.object({
      profissional:z.string(),
      decisao:z.enum(['aprovar','corrigir','recusar','esclarecer','adiar'])
    }),
    execute:async(args)=>executarRevisao(args)
  }));

  let periodoFinalizado=false;
  let continuidadeExecutada=false;
  let continuidadeResultado:ResultadoContinuidade|undefined;
  let certificadoResultado:OrientacaoCertificado|undefined;
  async function orientarCertificado(medico:{id:string;nome:string}|undefined):Promise<OrientacaoCertificado>{
    const inicio=Date.now();
    const concluir=(r:OrientacaoCertificado)=>{if(r.nome)certificadoResultado=r;deps.aoCertificadoSeguro?.(r);return r;};
    if(!medico||entrada.estadoConversa?.profissionalConfirmadoId!==medico.id){
      registrar('orientar_certificado_seguro','DEPENDENCIA_PROFISSIONAL',inicio);
      return concluir({ok:false,nome:'',motivo:'IDENTIDADE_PROFISSIONAL_NAO_CONFIRMADA'});
    }
    if(certificadoResultado?.nome===medico.nome)return certificadoResultado;
    let certificadoValido:boolean;
    try{certificadoValido=(await deps.consultarProntidao!(medico.id)).certificadoValido;}
    catch(erro){
      const codigo=(erro as {code?:unknown})?.code;
      console.warn('NOTO_CERTIFICADO_SEGURO',JSON.stringify({causa:'PRONTIDAO_INDISPONIVEL',
        codigo:typeof codigo==='string'&&/^[0-9A-Z]{5}$/.test(codigo)?codigo:'INDEFINIDO'}));
      registrar('orientar_certificado_seguro','FERRAMENTA_INDISPONIVEL',inicio);
      return concluir({ok:false,nome:medico.nome,motivo:'PRONTIDAO_INDISPONIVEL'});
    }
    if(certificadoValido){
      registrar('orientar_certificado_seguro','CERTIFICADO_EXISTENTE',inicio);
      deps.aoComprovante?.({tipo:'verificar_certificado',profissionalId:medico.id});
      return concluir({ok:true,nome:medico.nome,certificadoValido:true});
    }
    try{
      const origem=new URL(entrada.painelUrl??'');
      if(origem.protocol!=='https:'||origem.username||origem.password||origem.pathname!=='/'||origem.search||origem.hash)
        throw new Error('ORIGEM_NAO_CONFIAVEL');
      const url=linkCertificadoMedico(origem.origin,medico.id);
      registrar('orientar_certificado_seguro','CERTIFICADO_PENDENTE',inicio);
      deps.aoComprovante?.({tipo:'verificar_certificado',profissionalId:medico.id});
      return concluir({ok:true,nome:medico.nome,certificadoValido:false,url});
    }catch{
      console.warn('NOTO_CERTIFICADO_SEGURO',JSON.stringify({causa:'ORIGEM_NAO_CONFIAVEL'}));
      registrar('orientar_certificado_seguro','FERRAMENTA_INDISPONIVEL',inicio);
      return concluir({ok:false,nome:medico.nome,motivo:'ORIGEM_NAO_CONFIAVEL'});
    }
  }
  if(deps.consultarProntidao)extras.push(tool({
    name:'orientar_certificado_seguro',
    description:'Verifica o certificado do médico confirmado e retorna a página autenticada se faltar. Não recebe arquivo ou senha pela conversa. Uma falha de prontidão não prova indisponibilidade da página.',
    parameters:z.object({profissional:z.string()}),
    execute:async({profissional})=>{
      const encontrados=identificar(profissional,profissionais).encontrados;
      return orientarCertificado(encontrados.length===1?encontrados[0]:undefined);
    }
  }));
  async function executarPeriodo({decisao,inicio}:{decisao:'definir'|'esclarecer'|'outro_assunto';inicio:string|null}){
      if(continuidadeResultado)return {ok:false,motivo:'SOLICITACAO_JA_PROCESSADA'};
      const comeco=Date.now();
      if(decisao!=='definir'){
        registrar('registrar_periodo_conferencia','ESCLARECIMENTO',comeco);
        deps.aoPeriodoConferencia?.({ok:false,motivo:decisao});
        return {ok:false,motivo:decisao,orientacao:'Converse sobre a dúvida ou o assunto atual. Não conclua nada sobre emissão.'};
      }
      const data = extrairInicioConferencia(entrada.texto, janelaConferencia().fim);
      const anterior = entrada.estadoConversa?.periodoConferencia;
      if ('motivo' in data || (anterior && !data.anoExplicito)) {
        registrar('registrar_periodo_conferencia','ESCLARECIMENTO',comeco);
        const motivo = data.motivo ?? 'ANO_NECESSARIO_PARA_SUBSTITUIR';
        deps.aoPeriodoConferencia?.({ok:false,motivo:'DATA_A_ESCLARECER',rejeicao:{motivo}});
        return {ok:false,motivo:'DATA_A_ESCLARECER'};
      }
      inicio = data.inicio;
      periodoFinalizado=true;
      const medico=profissionais.find(p=>p.id===entrada.estadoConversa?.profissionalConfirmadoId);
      const substituir=anterior&&anterior.profissionalId===medico?.id ? anterior.inicio : undefined;
      const gravado=medico&&inicio&&deps.registrarPeriodoConferencia&&(exigeRegistroPeriodo(entrada,deps)||continuidadeExecutada&&Boolean(profissionalComVinculoConfirmado(entrada)))&&
        await deps.registrarPeriodoConferencia!(medico.id,inicio,...(substituir?[substituir] as const:[])).catch(()=>false);
      if(!gravado){
        registrar('registrar_periodo_conferencia','DEPENDENCIA_CONFIRMACAO',comeco);
        deps.aoPeriodoConferencia?.({ok:false,motivo:'PERIODO_NAO_REGISTRADO'});
        return {ok:false,motivo:'PERIODO_NAO_REGISTRADO'};
      }
      registrar('registrar_periodo_conferencia','PERIODO_REGISTRADO',comeco);
      const agenda=agendaConsulta;
      const leitura=agenda&&deps.consultarConferencia
        ? await conferirAtendimentos(medico!.nome,agenda,inicio!)
        : null;
      const conferencia=leitura&&'estado' in leitura
        ? 'A conferência desse período está em andamento.'
        : leitura&&leitura.ok&&'realizados' in leitura
          ? descreverConferencia(leitura)
          : !agenda?'Qual agenda devo conferir?'
            : leitura&&'motivo' in leitura&&leitura.motivo==='FILA_INDISPONIVEL'
              ? 'Não consegui iniciar a conferência agora. O período ficou salvo.'
              : 'Não consegui conferir esse período na agenda selecionada. O período ficou salvo.';
      deps.aoPeriodoConferencia?.({ok:true,nome:medico!.nome,inicio:inicio!,conferencia});
      return {ok:true,inicio,escopo:'conferencia_solicitada',consultaExecutada:Boolean(leitura&&'realizados' in leitura)};
  }
  if(deps.registrarPeriodoConferencia)extras.push(tool({
    name:'registrar_periodo_conferencia',
    description:'Interprete a resposta à pergunta de período: definir exige data inicial inequívoca; esclarecer para data ambígua; outro_assunto quando não responde o período. A data define SOMENTE o escopo pedido para conferir atendimentos; nunca afirma que o médico parou de emitir ou que faltam notas. Use o ano da mensagem quando informado. Com dia e mês sem ano, o servidor usa o ano atual se a data já passou. Depois de registrar, o servidor inicia a conferência.',
    parameters:z.object({decisao:z.enum(['definir','esclarecer','outro_assunto']),inicio:z.string().nullable()}),
    execute:async(args)=>executarPeriodo(args)
  }));

  if(profissionalComVinculoConfirmado(entrada) && !deps.onboardingAutonomo)extras.push(tool({
    name:'continuar_onboarding',
    description:'Interprete TODAS as intenções da mensagem atual para o médico já vinculado. Identidade e CRM são confirmações diferentes: «sim, é ela» não autoriza salvar CRM. CRM adiado pode ser aprovado quando o usuário retoma explicitamente; não cobre aprovação por iniciativa própria. Um pedido pode aprovar CRM E pedir certificado. Declare campos confirmados e números apenas quando presentes na fala, sem inventar. Período é escopo de conferência, nunca histórico de emissão. Use retomar_registro quando pedirem para validar ou continuar o CRM sem aprovar os valores. Use verificar_agenda para pedidos de conferir a agenda ou descobrir os profissionais da clínica, inclusive quando a fala retoma a tarefa de verificação pendente. Use conversar para outras dúvidas, sem executar ações.',
    parameters:z.object({
      profissional:z.string().nullable().describe('Use null quando a mensagem atual não cita um profissional: o servidor usa o vínculo confirmado. Se a mensagem cita um profissional, informe o nome citado. Nunca use data, rótulo de função ou ID como nome.'),
      intencoes:z.array(z.enum(['definir_periodo','aprovar_registro','adiar_registro','corrigir_registro','recusar_registro','retomar_registro','consultar_certificado','verificar_agenda','conversar'])).min(1).max(4),
      inicioPeriodo:z.string().nullable(),crmConfirmado:z.string().nullable(),rqeConfirmado:z.string().nullable(),
      camposConfirmados:z.array(z.enum(['crm','rqe'])).max(2)
    }),
    async execute({profissional,intencoes,inicioPeriodo,crmConfirmado,rqeConfirmado,camposConfirmados}){
      if(continuidadeResultado)return continuidadeResultado;
      continuidadeExecutada=true;
      const inicio=Date.now();
      const medico=profissionalComVinculoConfirmado(entrada)!;
      const revisao=entrada.estadoConversa?.pesquisasRegistro?.[medico.id];
      const saida:ResultadoContinuidade={fatos:{vinculo:'confirmado',
        crm:revisao?.estado==='confirmada'?'confirmado':revisao?.confirmacaoAdiada?'adiado':'pendente',crmValor:null,
        periodo:entrada.estadoConversa?.periodoConferencia?.profissionalId===medico.id?'registrado':'pendente',
        inicioPeriodo:entrada.estadoConversa?.periodoConferencia?.profissionalId===medico.id?entrada.estadoConversa.periodoConferencia.inicio:null,
        emitiuNota:false,consultouNotas:false},acoesConcluidas:[],resultados:[]};
      const alvos=profissional===null?[medico]:identificar(profissional,profissionais).encontrados;
      const alvoValido=alvos.length===1&&alvos[0]!.id===medico.id;
      const diagnostico:NonNullable<DiagnosticoAgente['continuidade']>={
        intencoes:[...intencoes],camposConfirmados:[...camposConfirmados],alvoValido,
        comparacaoCrm:crmConfirmado===null?'NAO_INFORMADO':'NAO_AVALIADO',
        comparacaoRqe:rqeConfirmado===null?'NAO_INFORMADO':'NAO_AVALIADO',revisao:'NAO_SOLICITADA',
        certificado:intencoes.includes('consultar_certificado')?'ALVO_INVALIDO':'NAO_SOLICITADO',acoesConcluidas:[]};
      const pretendidas=new Set(intencoes);
      if(pretendidas.has('verificar_agenda')){
        const leitura=alvoValido&&agendaConsulta&&deps.descobrirProfissionais
          ?await descobrirProfissionaisAgenda({agenda:agendaConsulta,profissional:profissional===null?null:medico.nome})
          :null;
        saida.resultados.push(leitura);
        if(leitura?.ok)saida.acoesConcluidas.push('nomes' in leitura?'agenda_lida':'leitura_agendada');
        saida.falaAgenda=!alvoValido?'De qual profissional é a agenda que você quer conferir?':
          !agendaConsulta?'Qual agenda você quer conferir?':
          !leitura?.ok?'Ainda não consegui conferir os profissionais na agenda.':
          'nomes' in leitura&&leitura.nomes
            ?leitura.nomes.length?'Encontrei na agenda: '+leitura.nomes.join(', ')+'.':
              'A leitura da agenda não identificou nomes de profissionais.'
            :'A conferência da agenda ficou agendada. Te aviso quando tiver o resultado.';
        diagnostico.acoesConcluidas=saida.acoesConcluidas;
        if(pretendidas.size===1){
          deps.aoDiagnosticoContinuidade?.(diagnostico);
          registrar('continuar_onboarding',saida.acoesConcluidas.length?'CONTINUIDADE_PROCESSADA':'CONTINUIDADE_SEM_ACAO',inicio);
          continuidadeResultado=saida;deps.aoContinuidadeOnboarding?.(saida);
          return saida;
        }
      }
      if(!alvoValido)saida.resultados.push({ok:false,motivo:'ALVO_NAO_CONFIRMADO'});
      if(alvoValido&&pretendidas.has('definir_periodo')){
        const r=await executarPeriodo({decisao:'definir',inicio:inicioPeriodo});saida.resultados.push(r);
        if(r.ok){saida.fatos.periodo='registrado';saida.fatos.inicioPeriodo=r.inicio??null;saida.fatos.consultouNotas=r.consultaExecutada===true;saida.acoesConcluidas.push('periodo_registrado');}
      }
      const decisoes=intencoes.filter(i=>['aprovar_registro','adiar_registro','corrigir_registro','recusar_registro'].includes(i));
      if(decisoes.length&&!alvoValido)diagnostico.revisao='ALVO_INVALIDO';
      if(alvoValido&&new Set(decisoes).size>1)diagnostico.revisao='INTENCOES_CONFLITANTES';
      if(alvoValido&&new Set(decisoes).size>1)saida.resultados.push({ok:false,motivo:'INTENCOES_CONFLITANTES'});
      if(alvoValido&&new Set(decisoes).size===1){
        const decisao=decisoes[0]!;
        const candidato=revisao?.proposta??(revisao?.razao==='ENCONTRADO'&&revisao.candidatos?.length===1?revisao.candidatos[0]:undefined);
        const rqes=candidato&&'rqes' in candidato?candidato.rqes:candidato&&'rqe' in candidato&&candidato.rqe?[candidato.rqe]:[];
        const divergente=crmConfirmado!==null&&normalizarCrm(crmConfirmado)!==normalizarCrm(candidato?.crm)||
          rqeConfirmado!==null&&(rqes.length!==1||rqeConfirmado!==rqes[0]);
        diagnostico.comparacaoCrm=crmConfirmado===null?'NAO_INFORMADO':
          normalizarCrm(crmConfirmado)===normalizarCrm(candidato?.crm)?'COINCIDE':'DIVERGE';
        diagnostico.comparacaoRqe=rqeConfirmado===null?'NAO_INFORMADO':
          rqes.length===1&&rqeConfirmado===rqes[0]?'COINCIDE':'DIVERGE';
        if(decisao==='aprovar_registro')diagnostico.revisao=!camposConfirmados.includes('crm')?'CRM_NAO_AUTORIZADO':
          divergente?'REGISTRO_DIVERGENTE':revisao?.estado==='confirmada'?'JA_CONFIRMADO':'NAO_SOLICITADA';
        if(decisao==='aprovar_registro'&&(!camposConfirmados.includes('crm')||divergente))
          saida.resultados.push({ok:false,motivo:'REGISTRO_NAO_CONFIRMADO'});
        else if(decisao==='aprovar_registro'&&revisao?.estado==='confirmada')
          saida.resultados.push({ok:true,gravado:false,registroJaConfirmado:true});
        else{
          const mapa={aprovar_registro:'aprovar',adiar_registro:'adiar',corrigir_registro:'corrigir',recusar_registro:'recusar'} as const;
          const confirmarRqe=camposConfirmados.includes('rqe')&&rqes.length===1;
          const r=await executarRevisao({profissional:medico.nome,decisao:mapa[decisao as keyof typeof mapa]},
            decisao==='aprovar_registro'?{confirmarRqe}:undefined);
          diagnostico.revisao=r.ok?'EXECUTADA_SUCESSO':'EXECUTADA_FALHA';
          const gravado=r.ok&&'gravado' in r&&r.gravado;
          saida.resultados.push(gravado?{ok:true,gravado:true,crm:'crm' in r?r.crm:null,
            ...(confirmarRqe&&'rqe' in r?{rqe:r.rqe}:{}),camposGravados:confirmarRqe?['crm','rqe']:['crm']}:r);
          if(r.ok&&'gravado' in r&&r.gravado){
            saida.fatos.crm='confirmado';saida.fatos.crmValor='crm' in r&&typeof r.crm==='string'?r.crm:null;
            saida.acoesConcluidas.push('crm_salvo');
            if(confirmarRqe)saida.acoesConcluidas.push('rqe_salvo');
          }
          if(r.ok&&'confirmacaoAdiada' in r&&r.confirmacaoAdiada){saida.fatos.crm='adiado';saida.acoesConcluidas.push('registro_adiado');}
          if(r.ok&&decisao==='corrigir_registro')saida.acoesConcluidas.push('correcao_solicitada');
        }
      }
      const retomarRegistro=alvoValido&&pretendidas.has('retomar_registro')&&
        revisao?.estado==='aguardando_confirmacao'&&!saida.acoesConcluidas.includes('crm_salvo');
      if(retomarRegistro){
        const candidato=revisao.proposta??(revisao.razao==='ENCONTRADO'&&revisao.candidatos?.length===1?revisao.candidatos[0]:undefined);
        saida.resultados.push({estado:'REGISTRO_PENDENTE',profissional:medico.nome,
          candidato:candidato??null,orientacao:'Apresente os dados pendentes e peça confirmação. Nenhum dado foi salvo.'});
      }
      if(alvoValido&&pretendidas.has('consultar_certificado')&&!certificadoResultado&&!retomarRegistro)
        saida.resultados.push(deps.consultarProntidao?await orientarCertificado(medico):{ok:false,motivo:'PRONTIDAO_NAO_CONFIGURADA'});
      else if(certificadoResultado)
        saida.resultados.push(certificadoResultado);
      if(certificadoResultado?.ok)saida.acoesConcluidas.push(certificadoResultado.certificadoValido?'certificado_verificado':'pagina_certificado_preparada');
      if(certificadoResultado||(alvoValido&&pretendidas.has('consultar_certificado')&&!retomarRegistro))diagnostico.certificado=certificadoResultado?.ok?
        certificadoResultado.certificadoValido?'VALIDO':'PREPARADO':'RECUSADO';
      // Com outros pedidos, a leitura da agenda é apenas um resultado do turno.
      // A resposta final deve considerar também as demais ações verificadas.
      if(pretendidas.size>1)delete saida.falaAgenda;
      diagnostico.acoesConcluidas=[...saida.acoesConcluidas];
      deps.aoDiagnosticoContinuidade?.(diagnostico);
      registrar('continuar_onboarding',saida.acoesConcluidas.length?'CONTINUIDADE_PROCESSADA':'CONTINUIDADE_SEM_ACAO',inicio);
      continuidadeResultado=saida;deps.aoContinuidadeOnboarding?.(saida);
      return {...saida,contratoResposta:{
        instrucao:CONTRATO_CONTINUAR_ONBOARDING,
        formato:{texto:'Sua resposta natural ao usuário',fatos:saida.fatos,acoesConcluidas:saida.acoesConcluidas}
      }};
    }
  }));

  const usaAutonomia = Boolean(deps.onboardingAutonomo);
  const usarMultiagente = usaAutonomia && (deps.arquiteturaMultiagente ?? Boolean(deps.apiKey && !deps.modeloTeste));
  const leituraEmocional = opcoesTurno?.leituraEmocional ?? entrada.leituraEmocional ?? analisarEmocaoMensagem(entrada.texto, entrada.contexto);

  const origemTurno = (entrada.dossiePesquisaRecebido || entrada.comprovanteRecebidoNoTurno || entrada.acaoAgendadaRecebida)
    ? ('evidencia_externa' as const)
    : ('contratante' as const);
  const ferramentaPesquisaWhatsappAtiva = Boolean(
    deps.onboardingAutonomo?.pesquisaSubagentes?.habilitarSubagentesPesquisa &&
    deps.onboardingAutonomo?.pesquisaSubagentes?.pesquisadorWhatsappDeps &&
    !entrada.dossiePesquisaRecebido
  );

  if (deps.onboardingAutonomo) {
    const pesquisaBase = deps.onboardingAutonomo.pesquisaSubagentes;
    const depsOnboarding = pesquisaBase
      ? {
          ...deps.onboardingAutonomo,
          origemTurno,
          pesquisaSubagentes: {
            ...pesquisaBase,
            ...(entrada.dossiePesquisaRecebido ? { habilitarSubagentesPesquisa: false } : {}),
            ...((pesquisaBase.aoProgresso || entrada.aoNotificarProgresso)
              ? {
                  aoProgresso: async (texto: string) => {
                    await pesquisaBase.aoProgresso?.(texto);
                    await entrada.aoNotificarProgresso?.(texto);
                  }
                }
              : {}),
            aoIniciarBackground: () => {
              pesquisaBase.aoIniciarBackground?.();
              opcoesTurno?.aoIniciarBackground?.();
            },
            aoCompletudePesquisa: (completude: CompletudePesquisa) => {
              pesquisaBase.aoCompletudePesquisa?.(completude);
              opcoesTurno?.aoCompletudePesquisa?.(completude);
            }
          }
        }
      : { ...deps.onboardingAutonomo, origemTurno };
    const capacidadesAtivas = selecionarCapacidadesTurno(entrada);
    if (usarMultiagente) {
      extras.push(
        ...montarFerramentasMultiagenteSdk({
          depsOnboarding,
          modeloPadrao: deps.modeloNome ?? 'gpt-6-luna',
          modelosEspecialistas: deps.modelosEspecialistas,
          registrar,
          textoMensagemAtual: entrada.texto,
          semConta: Boolean(entrada.semConta),
          capacidadesAtivas
        })
      );
    } else if (entrada.semConta) {
      extras.push(criarFerramentaCarregarCapacidade(registrar));
    } else {
      extras.push(
        criarFerramentaCarregarCapacidade(registrar),
        ...criarFerramentasOnboardingAutonomo(depsOnboarding, registrar, entrada.texto)
      );
    }
  }

  const modeloAtivo = deps.modeloTeste ?? deps.modeloNome ?? 'gpt-4o-mini';
  const nomeModeloEfetivo = deps.modeloNome ?? (typeof modeloAtivo === 'string' ? modeloAtivo : '');
  const baseUrlCustom = process.env['NOTO_LLM_BASE_URL']?.trim();
  const cfgModelo = resolverConfiguracaoModelo(nomeModeloEfetivo, Boolean(deps.modeloTeste || baseUrlCustom));

  return new Agent<unknown,typeof falaContinuidadeSchema|'text'>({
    name: 'Noto Assistente',
    model: modeloAtivo,
    instructions: usaAutonomia
      ? construirInstrucoesOrquestradorSdk(entrada, {
          multiagente: usarMultiagente,
          ferramentaPesquisaWhatsappAtiva,
          leituraEmocional
        })
      : INSTRUCOES_NOTO,
    outputType:profissionalComVinculoConfirmado(entrada) && !deps.onboardingAutonomo ? falaContinuidadeSchema : 'text',
    modelSettings:{
      maxTokens: cfgModelo.maxTokens,
      ...(cfgModelo.usaReasoningOpenAi ? { reasoning: { effort: 'medium' as const } } : {}),
      // O agente escolhe as ferramentas; chamadas sequenciais preservam a ordem
      // e impedem gravações concorrentes no mesmo turno.
      parallelToolCalls:false,
    ...(ehSaudacaoPura
      ? {}
      : confirmacaoPendente ? {
        // Vínculo exige decisão tipada antes de qualquer resposta livre.
        toolChoice:'confirmar_profissionais_descobertos'
      } : !profissionalComVinculoConfirmado(entrada)&&exigeRegistroPeriodo(entrada,deps)?{
        toolChoice:'registrar_periodo_conferencia'
      } : !profissionalComVinculoConfirmado(entrada)&&exigeRevisaoRegistro(entrada,deps)?{
        toolChoice:'revisar_registro_profissional'
      } : {})
    },
    tools: ehSaudacaoPura
      ? []
      : usaAutonomia && entrada.semConta
      ? [criarFerramentaCarregarCapacidade(registrar)]
      : [
          ...(usarMultiagente || (deps.onboardingAutonomo?.consultarEstadoConta && deps.onboardingAutonomo?.enviarLinkAgendaQualquer)
            ? []
            : [
                consultarConta,
                consultarAgendas,
                ...(deps.onboardingAutonomo?.enviarLinkAgendaQualquer ? [] : [orientarConexao])
              ]),
          ...extras
        ],
    // Vincular é um marco transacional: o resultado da ferramenta já é
    // narrado com base na evidência. Evita segunda inferência cara/lenta,
    // que estava abortando o turno de confirmação após 20 segundos.
    toolUseBehavior:async(_contexto,resultados)=>{
      const agenda=continuidadeResultado;
      if(agenda?.falaAgenda){
        return {isFinalOutput:true,isInterrupted:undefined,finalOutput:JSON.stringify({
          texto:agenda.falaAgenda,fatos:agenda.fatos,acoesConcluidas:agenda.acoesConcluidas
        })};
      }
      return reconexaoAgenda||(periodoFinalizado&&!continuidadeExecutada)||resultados.some(r=>r.tool.name==='confirmar_profissionais_descobertos')
      ?{isFinalOutput:true,isInterrupted:undefined,finalOutput:''}
      :{isFinalOutput:false,isInterrupted:undefined};
    }
  });
}

const responderAgenteImpl = instrumentar(
  'agente-principal',
  async function responderAgenteBase(entrada: EntradaAgente, deps: DependenciasAgente): Promise<string> {
  const inicio = Date.now();
  const ferramentas: EventoFerramenta[] = [];
  let contratoFala:'VALIDO'|'INVALIDO'|undefined;
  let rejeicaoFala:DiagnosticoAgente['rejeicaoFala'];
  let continuidade:DiagnosticoAgente['continuidade'];
  let rejeicaoPeriodo:DiagnosticoAgente['rejeicaoPeriodo'];
  const registrar = (
    codigo: DiagnosticoAgente['codigo'],
    uso = semUso(),
    bloqueio?: { regra?: string; trecho?: string; respostaPreview?: string }
  ) => {
    const duracao = Math.max(0, Date.now() - inicio);
    deps.aoEventoObservabilidade?.({
      tag: 'AGENTE',
      status: codigo === 'RESPOSTA' ? 'concluido' : codigo === 'RESPOSTA_BLOQUEADA' ? 'rejeitado' : 'erro',
      titulo: `Agente finalizou (${codigo})`,
      detalhe: `tools=[${ferramentas.map(f => `${f.nome}:${f.codigo}`).join(', ') || 'nenhuma'}]${rejeicaoFala ? ` | rejeicao=${rejeicaoFala}` : ''}${bloqueio?.regra ? ` | regra=${bloqueio.regra}` : ''}${bloqueio?.trecho ? ` | trecho="${bloqueio.trecho}"` : ''}`,
      duracaoMs: duracao,
      dados: { codigo, rejeicaoFala, contratoFala, uso, ...(bloqueio ? { bloqueio } : {}) }
    });
    const temFerramenta=ferramentas.some(f=>f.nome==='confirmar_profissionais_descobertos');
    const temPendencia=entrada.estadoConversa?.faseAgenda==='CONFIRMACAO_PENDENTE';
    deps.aoDiagnostico?.({
      codigo,ferramentas:[...ferramentas],uso,duracaoMs:Math.max(0,Date.now()-inicio),
      ...(contratoFala?{contratoFala}:{}),
      ...(rejeicaoFala?{rejeicaoFala}:{}),
      ...(continuidade?{continuidade}:{}),
      ...(rejeicaoPeriodo?{rejeicaoPeriodo}:{}),
      estadoOnboarding:{
        vinculoConfirmadoNaConta:Boolean(profissionalComVinculoConfirmado(entrada)),
        perguntaPendente:entrada.estadoConversa?.perguntaPendente===undefined?'AUSENTE':entrada.estadoConversa.perguntaPendente,
        periodoRegistrado:Boolean(entrada.estadoConversa?.periodoConferencia&&
          entrada.estadoConversa.periodoConferencia.profissionalId===entrada.estadoConversa.profissionalConfirmadoId),
        crmAdiado:Object.values(entrada.estadoConversa?.pesquisasRegistro??{}).some(p=>p.estado==='aguardando_confirmacao'&&p.confirmacaoAdiada===true),
        ferramentaPeriodoObrigatoria:!profissionalComVinculoConfirmado(entrada)&&exigeRegistroPeriodo(entrada,deps),
        ferramentaContinuidadeObrigatoria:false
      },
      ...(temFerramenta||temPendencia||entrada.estadoConversa?.faseAgenda==='VINCULO_CONFIRMADO'||codigo==='CONFIRMACAO_SEM_FERRAMENTA'?{
        estadoVinculo:{
          fase:entrada.estadoConversa?.faseAgenda??'AUSENTE',
          fonte:entrada.estadoConversa?.descoberta?.agenda??'AUSENTE',
          quantidadeNomes:entrada.estadoConversa?.descoberta?.nomes.length??0,
          ferramentaObrigatoria:exigeDecisaoVinculo(entrada,deps)
        }
      }: {})
    });
  };
  if (contemCredencialAgenda(entrada.texto)) {
    registrar('CREDENCIAL_BLOQUEADA');
    return 'Por segurança, não envie senhas, tokens ou credenciais por aqui. Quando chegar a hora, vou te orientar a usar a página segura do Noto.';
  }
  if (!entrada.texto.trim()) {
    registrar('ENTRADA_VAZIA');
    return 'Olá! Eu sou o Noto. Como posso te ajudar?';
  }
  if (entrada.profissionais.length > 20) {
    registrar('LIMITE_PROFISSIONAIS');
    return 'Há muitos profissionais nesta conta. Qual profissional você deseja atender primeiro?';
  }
  if(!deps.modeloTeste&&deps.exigirControleCusto&&!deps.controleCusto){
    registrar('SEM_MODELO');
    return 'Os testes com IA estão pausados: este processo não possui acesso ao controle de gastos da rodada. Não fiz chamadas pagas.';
  }
  if (!deps.modeloTeste && !deps.apiKey) {
    registrar('SEM_MODELO');
    return 'Sou o Noto! Posso te orientar a conectar uma agenda e organizar o trabalho fiscal. O atendimento inteligente está temporariamente indisponível. Quer verificar sua conexão pelo painel?';
  }
  const continuidadeTurno:{atual?:ResultadoContinuidade}={};
  const periodoTurno:{atual?:DecisaoPeriodo}={};
  const certificadoTurno:{atual?:OrientacaoCertificado}={};
  const trabalhoTurno: { atual?: { tipo:TipoTrabalhoNoto; agenda:AgendaEscolhida; estado:ResultadoEnfileirar } } = {};
  const vinculoTurno:{atual?: {ok:true;nome:string;registrado:boolean;pesquisa:'agendada'|'ja_existe'|'indisponivel'}|{ok:false;motivo:string}}={};
  const revisaoTurno:{atual?: {ok:true;tipo:'aprovacao';nome:string;crm:string;rqe:string|null;rqeConfirmado?:boolean}|{ok:true;tipo:'correcao';nome:string;motivo?:string}|{ok:true;tipo:'adiamento';nome:string}|{ok:false;motivo:string}}={};
  const linkRegistroTurno:{atual?:{ok:boolean;nome:string;motivo?:string;anteriorInvalidado?:boolean}}={};
  const linkConsultado: { atual?: { agenda: AgendaEscolhida; estado: {estado:string;comId:boolean}|null } } = {};
  const abort = new AbortController();
  const baseUrlCustomTimeout = Boolean(process.env['NOTO_LLM_BASE_URL']?.trim());
  const usarMultiagenteTimeout = Boolean(deps.onboardingAutonomo) && (deps.arquiteturaMultiagente ?? Boolean(deps.apiKey && !deps.modeloTeste));
  const timeoutTurnoMs = usarMultiagenteTimeout
    ? (baseUrlCustomTimeout ? 180_000 : 105_000)
    : deps.onboardingAutonomo
      ? (baseUrlCustomTimeout ? 120_000 : 75_000)
      : 40_000;
  const relogio = setTimeout(() => abort.abort(), timeoutTurnoMs);
  const capacidadesAtivas = selecionarCapacidadesTurno(entrada);
  const ehSaudacaoPura = ehSaudacaoPuraMensagem(entrada.texto)
    && !entrada.dossiePesquisaRecebido
    && !entrada.comprovanteRecebidoNoTurno
    && !entrada.acaoAgendadaRecebida;
  const leituraEmocional = entrada.leituraEmocional ?? analisarEmocaoMensagem(entrada.texto, entrada.contexto);
  const agoraRef = new Date();
  const cortesiaTemporal = avaliarCortesiaTemporal({
    agora: agoraRef,
    ultimaInteracaoIso: entrada.ultimaInteracaoIso,
    nomeProfissional: entrada.profissionais[0]?.nome ?? null
  });
  const parciaisInternos: string[] = [];
  let pesquisaBackgroundIniciada = false;
  let completudePesquisaTurno: CompletudePesquisa | null = entrada.dossiePesquisaRecebido
    ? avaliarCompletudeDossie(entrada.dossiePesquisaRecebido.dossie).completude
    : null;
  const entradaTurno: EntradaAgente = {
    ...entrada,
    leituraEmocional,
    // Andamento intermediário é descartado por política (ver andamento-config.ts):
    // o contratante recebe só confirmação curta, execução e resultado.
    aoNotificarProgresso: async texto => {
      if (!ENVIAR_ANDAMENTO_INTERMEDIARIO) return;
      const textoLimpo = texto.trim();
      if (textoLimpo) parciaisInternos.push(textoLimpo);
      await entrada.aoNotificarProgresso?.(textoLimpo);
    }
  };
  try {
    const panoramaTurno: { resultado?: ResultadoPanoramaFiscal } = {};
    const conferenciaTurno: { resultado?: ResultadoConferencia } = {};
    const agent = criarAgenteNoto(entradaTurno, {
      ...deps,
      aoPanorama: (foco, resultado) => {
        panoramaTurno.resultado = resultado;
        deps.aoPanorama?.(foco, resultado);
      },
      aoConferencia: resultado => {
        conferenciaTurno.resultado=resultado;
        deps.aoConferencia?.(resultado);
      },
      aoTrabalho: trabalho => {
        trabalhoTurno.atual=trabalho;
        deps.aoTrabalho?.(trabalho);
      },
      aoConsultaEntregaLink: (agenda,estado) => {linkConsultado.atual={agenda,estado};},
      aoVinculoResultado:r=>{vinculoTurno.atual=r;},
      aoRevisaoRegistro:r=>{revisaoTurno.atual=r;},
      aoPeriodoConferencia:r=>{periodoTurno.atual=r;if(!r.ok)rejeicaoPeriodo=r.rejeicao;},
      aoCertificadoSeguro:r=>{certificadoTurno.atual=r;deps.aoCertificadoSeguro?.(r);},
      aoContinuidadeOnboarding:r=>{continuidadeTurno.atual=r;},
      aoDiagnosticoContinuidade:r=>{continuidade=r;deps.aoDiagnosticoContinuidade?.(r);},
      aoLinkRegistro:r=>{linkRegistroTurno.atual=r;},
      registrarFerramenta: e => {
        ferramentas.push(e);
        deps.aoEventoObservabilidade?.({
          tag: 'FERRAMENTA',
          status: e.codigo === 'FERRAMENTA_INDISPONIVEL' || e.codigo === 'STATUS_INDISPONIVEL' ? 'erro' : 'concluido',
          titulo: e.nome,
          detalhe: `código=${e.codigo}`,
          duracaoMs: e.duracaoMs
        });
        deps.registrarFerramenta?.(e);
      }
    }, {
      aoIniciarBackground: () => { pesquisaBackgroundIniciada = true; },
      aoCompletudePesquisa: c => { completudePesquisaTurno = c; },
      leituraEmocional
    });
    deps.aoEventoObservabilidade?.({
      tag: 'AGENTE',
      status: 'processando',
      titulo: `Agente iniciou turno (${deps.modeloNome || 'padrão'})`,
      detalhe: entrada.texto.slice(0, 180),
      dados: {
        timeoutTurnoMs,
        profissionais: entrada.profissionais.length,
        temDossie: Boolean(entrada.dossiePesquisaRecebido),
        temAcaoAgendada: Boolean(entrada.acaoAgendadaRecebida),
        capacidades: capacidadesAtivas,
        toolsDisponiveis: agent.tools.map(t => t.name)
      }
    });
    const baseUrlCustom = process.env['NOTO_LLM_BASE_URL']?.trim();
    const apiKeyEfetiva = baseUrlCustom
      ? (process.env['NOTO_LLM_API_KEY']?.trim() || deps.apiKey!)
      : deps.apiKey!;
    const runner = new Runner({
      ...(deps.modeloTeste ? {} : { modelProvider: baseUrlCustom
        ? new OpenAIProvider({ openAIClient: new OpenAI({ apiKey: apiKeyEfetiva, baseURL: baseUrlCustom, maxRetries: /groq\.com/i.test(baseUrlCustom) ? 3 : 1 }), useResponses: false })
        : deps.controleCusto
          ? new ProvedorAgenteComOrcamento(new OpenAIProvider({openAIClient:new OpenAI({apiKey:apiKeyEfetiva,maxRetries:0}),useResponses:true}),deps.controleCusto)
          : new OpenAIProvider({apiKey:apiKeyEfetiva,useResponses:true}) }),
      tracingDisabled: !deps.tracesAtivos,
      traceIncludeSensitiveData: false,
      workflowName: 'Noto Assistente - Entrega A'
    });
    const assuntosEncerrados = (entrada.assuntosConversa ?? []).filter(a => ehEstadoAssuntoEncerrado(a.estado));
    const contextoFiltrado = filtrarTurnosPorAssuntosEncerrados({
      turnos: (entrada.contexto ?? []).slice(-24),
      mensagemAtual: entrada.texto,
      assuntosEncerrados
    });
    const historicoDialogo: Array<ReturnType<typeof user> | ReturnType<typeof assistant>> = [];
    const contextoLegado: string[] = [];
    for (const item of contextoFiltrado) {
      if (item.startsWith('Médico: ')) historicoDialogo.push(user(item.slice(8).slice(0, 600)));
      else if (item.startsWith('Noto: ')) {
        const falaLimpa = limparHistoricoAssistantParaContexto(item.slice(6), entrada.texto);
        if (falaLimpa) historicoDialogo.push(assistant(falaLimpa.slice(0, 600)));
      } else contextoLegado.push(item.slice(0, 500));
    }
    const hojeIso = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(agoraRef);
    const diaSemana = new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', weekday: 'long' }).format(agoraRef);
    const turnoSemCapacidadeOperacional = capacidadesAtivas.length === 0;
    const turnoComOnboardingAtivo = capacidadesAtivas.includes('onboarding');
    const filtrarEstadoVivoParaTurno = (bruto: string): string => {
      if (turnoComOnboardingAtivo) return bruto;
      return bruto
        .split('\n')
        .filter(linha => !/^(?:Prefer[êe]ncias de emiss[ãa]o pendentes|Pr[óo]xima etapa operacional|Outras pend[êe]ncias que podem avan[çc]ar|J[áa] pode fazer agora|Nota operacional:)/i.test(linha.trim()))
        .join('\n')
        .trim();
    };
    const memoriaNucleoTurno = !entrada.memoriaNucleo
      ? undefined
      : turnoSemCapacidadeOperacional
        ? {
            ...entrada.memoriaNucleo,
            estado_vivo_consultorio: '',
            pendencias_e_combinados: ''
          }
        : {
            ...entrada.memoriaNucleo,
            estado_vivo_consultorio: filtrarEstadoVivoParaTurno(entrada.memoriaNucleo.estado_vivo_consultorio),
            ...(turnoComOnboardingAtivo ? {} : { pendencias_e_combinados: '' })
          };
    const blocosEvidencia = montarBlocoEvidenciasTurno({
      mensagemAtual: entrada.texto,
      memoriaNucleo: memoriaNucleoTurno,
      memoriaLongoPrazo: entrada.memoriaLongoPrazo,
      contextoAnterior: contextoLegado.length ? contextoLegado : undefined,
      casosOperacionais: turnoSemCapacidadeOperacional ? undefined : entrada.casosOperacionais,
      assuntosConversa: turnoSemCapacidadeOperacional ? undefined : entrada.assuntosConversa,
      comprovanteRecebidoNoTurno: entrada.comprovanteRecebidoNoTurno,
      dossiePesquisaRecebido: entrada.dossiePesquisaRecebido
    });
    const metadadosTurno = {
      referenciaTemporal: {
        hoje: hojeIso,
        mesAtual: hojeIso.slice(0, 7),
        anoAtual: Number(hojeIso.slice(0, 4)),
        diaSemana,
        horarioLocal: cortesiaTemporal.horarioBr,
        periodoDia: cortesiaTemporal.periodoDia,
        saudacaoPeriodo: cortesiaTemporal.saudacao,
        minutosSemFalar: cortesiaTemporal.minutosSemFalar,
        retomadaAposHiatoLongo: cortesiaTemporal.hiatoLongo,
        orientacaoCortesia: cortesiaTemporal.orientacaoCortesiaTurno
      },
      preferenciaTratamento: {
        tratamento: leituraEmocional.tratamento,
        fixoNoTurno: true
      },
      orientacaoEmocional: {
        emocao: leituraEmocional.emocaoPrincipal,
        intensidade: leituraEmocional.intensidade,
        postura: leituraEmocional.posturaRecomendada
      },
      ...(entrada.parciaisJaEnviadas?.length ? { parciaisJaEnviadas: entrada.parciaisJaEnviadas.slice(-3) } : {}),
      ...(deps.onboardingAutonomo || turnoSemCapacidadeOperacional
        ? {}
        : {
            missaoOnboarding: {
              objetivo: 'preparar cada medico autorizado para emissao fiscal com dados verificados',
              continuidade: 'retomar com base no estado persistido e nos resultados das ferramentas',
              conclusao: 'exige prontidao fiscal verificada por profissional',
              faseAgenda: entrada.estadoConversa?.faseAgenda ?? 'A_VERIFICAR',
              profissionalConfirmado: profissionalComVinculoConfirmado(entrada)?.nome ?? null
            }
          }),
      ...(entrada.acaoAgendadaRecebida ? { acaoAgendadaRecebida: entrada.acaoAgendadaRecebida } : {}),
      ...(entrada.agendamentosAtivos?.length ? { agendamentosAtivos: entrada.agendamentosAtivos.slice(0, 10) } : {}),
      // IDs de mensagens e referências de tarefas ficam no orquestrador,
      // nunca no contexto enviado ao modelo externo.
      estadoConversacionalVerificado: Object.fromEntries(
        Object.entries(entrada.estadoConversa ?? {}).filter(([campo]) =>
          campo !== 'tarefasPendentes' && campo !== 'pesquisasRegistro')
      ),
      vinculoProfissionalVerificado:profissionalComVinculoConfirmado(entrada)
        ?{nome:profissionalComVinculoConfirmado(entrada)!.nome,estado:'CONFIRMADO',
          novaConfirmacaoNecessaria:false}:null,
      periodoSolicitado:entrada.estadoConversa?.periodoConferencia
        ?{inicio:entrada.estadoConversa.periodoConferencia.inicio,significado:'ESCOPO_DE_CONFERENCIA_PEDIDO',
          comprovaAusenciaDeNotas:false}:null,
      verificacaoAgendaPendente: entrada.verificacaoAgendaPendente??false,
      situacaoUltimoLink: entrada.situacaoUltimoLink??null,
      trabalhosEmAndamento: (entrada.trabalhos??[]).slice(0,4),
      registrosPublicosEmRevisao: Object.values(entrada.estadoConversa?.pesquisasRegistro??{}).slice(0,8)
        .map(r=>({profissional:r.nome,etapa:r.estado,resultado:r.razao,confirmacaoAdiada:r.estado==='aguardando_confirmacao'&&r.confirmacaoAdiada===true,
          candidatos:r.confirmacaoAdiada?undefined:r.candidatos?.map(c=>({crm:c.crm,rqes:c.rqes,origem:c.origem})),
          proposta:!r.confirmacaoAdiada&&r.proposta?{crm:r.proposta.crm,rqe:r.proposta.rqe??null}:null}))
    };
    const mensagensTurno = [
      ...historicoDialogo,
      ...blocosEvidencia.map(b => user(b)),
      user(`<contexto_turno>\n${JSON.stringify(metadadosTurno)}\n</contexto_turno>`),
      user(entrada.texto.slice(0, 1500))
    ];
    const resultado = await runner.run(agent, mensagensTurno, { maxTurns: deps.onboardingAutonomo ? 10 : 6, signal: abort.signal });
    let resposta = typeof resultado.finalOutput === 'string' ? resultado.finalOutput.trim() :
      resultado.finalOutput?JSON.stringify(resultado.finalOutput):'';
    const u = resultado.state.usage;
    let uso = {
      requisicoes: u.requests, tokensEntrada: u.inputTokens, tokensSaida: u.outputTokens, tokensTotal: u.totalTokens
    };
    const reconexao=descreverReconexao(ferramentas);
    if(reconexao){registrar('RESPOSTA',uso);return reconexao;}
    if(continuidadeTurno.atual?.falaAgenda){registrar('RESPOSTA',uso);return continuidadeTurno.atual.falaAgenda;}
    // O provedor deve honrar toolChoice. Se não honrar (ou um modelo de
    // teste emitir texto livre), não aceitar nenhuma afirmação de vínculo.
    // Não repetir a IA: manter pendência e evidenciar a falha de contrato.
    if(exigeDecisaoVinculo(entrada,deps)&&!vinculoTurno.atual){
      registrar('CONFIRMACAO_SEM_FERRAMENTA',uso);
      return 'A confirmação do profissional ainda não foi processada pela verificação necessária. Não vinculei ninguém nem iniciei pesquisa de CRM/RQE. A etapa continua pendente para retomarmos com segurança.';
    }
    if(periodoTurno.atual?.ok){
      registrar('RESPOSTA',uso);
      return descreverPeriodoRegistrado(periodoTurno.atual,certificadoTurno.atual);
    }
    if(periodoTurno.atual&&!periodoTurno.atual.ok&&periodoTurno.atual.motivo==='DATA_A_ESCLARECER'){
      registrar('RESPOSTA',uso);
      return 'Qual é a data inicial, incluindo o ano, que você quer usar para conferir os atendimentos?';
    }
    if(continuidadeTurno.atual){
      if(continuidade?.intencoes.includes('definir_periodo')&&!continuidade.alvoValido){
        registrar('RESPOSTA_POR_ESTADO',uso);
        return 'Não consegui identificar o profissional para registrar o período. De quem são os atendimentos que você quer conferir?';
      }
      try{
        const json=resposta.replace(/^```(?:json)?\s*/,'').replace(/\s*```$/,'');
        rejeicaoFala='JSON_INVALIDO';
        const objeto=JSON.parse(json);
        rejeicaoFala='FORMATO_INVALIDO';
        const fala=falaContinuidadeSchema.parse(objeto);
        const r=continuidadeTurno.atual;
        const fatosIguais=Object.entries(r.fatos).every(([chave,valor])=>fala.fatos[chave as keyof typeof fala.fatos]===valor);
        const acoesIguais=[...fala.acoesConcluidas].sort().join('|')===[...r.acoesConcluidas].sort().join('|');
        // Valida o contrato de fatos e efeitos; não escolhe frases nem inspeciona vocabulário.
        if(fatosIguais&&acoesIguais&&respostaCompativelComFerramentas(fala.texto,ferramentas)){
          rejeicaoFala=undefined;
          contratoFala='VALIDO';registrar('RESPOSTA',uso);return fala.texto;
        }
        rejeicaoFala=fatosIguais&&acoesIguais?'AFIRMACAO_SEM_EVIDENCIA':!fatosIguais&&!acoesIguais?'FATOS_E_ACOES_DIVERGENTES':
          !fatosIguais?'FATOS_DIVERGENTES':'ACOES_DIVERGENTES';
      }catch{/* Contrato inválido: usar somente os recibos verificados abaixo. */}
      contratoFala='INVALIDO';registrar('FALA_FORA_CONTRATO',uso);
    }
    // Sem roteador obrigatório, o agente também pode responder ou consultar
    // ferramentas de leitura sem chamar continuar_onboarding. O JSON do SDK
    // nunca pode chegar bruto ao WhatsApp nem inventar efeitos.
    const confirmadoSemContinuidade = !deps.onboardingAutonomo ? profissionalComVinculoConfirmado(entrada) : undefined;
    if(confirmadoSemContinuidade&&!continuidadeTurno.atual&&resposta.startsWith('{')){
      try{
        const fala=falaContinuidadeSchema.parse(JSON.parse(resposta));
        const pesquisa=entrada.estadoConversa?.pesquisasRegistro?.[confirmadoSemContinuidade.id];
        const periodo=entrada.estadoConversa?.periodoConferencia?.profissionalId===confirmadoSemContinuidade.id
          ?entrada.estadoConversa.periodoConferencia:null;
        const fatosEsperados={
          vinculo:'confirmado',crm:pesquisa?.estado==='confirmada'?'confirmado':
            pesquisa?.confirmacaoAdiada?'adiado':'pendente',crmValor:null,
          periodo:periodo?'registrado':'pendente',inicioPeriodo:periodo?.inicio??null,
          emitiuNota:false,consultouNotas:false
        };
        if(Object.entries(fatosEsperados).every(([k,v])=>fala.fatos[k as keyof typeof fala.fatos]===v)&&
          fala.acoesConcluidas.length===0&&
          ferramentas.every(f=>['consultar_contexto_conta','consultar_status_agendas',
            'consultar_prontidao_onboarding'].includes(f.nome))&&
          respostaCompativelComFerramentas(fala.texto,ferramentas)){
          contratoFala='VALIDO';registrar('RESPOSTA',uso);return fala.texto;
        }
      }catch{/* A fala livre não substitui fatos comprovados. */}
      contratoFala='INVALIDO';registrar('FALA_FORA_CONTRATO',uso);
      return descreverEstadoSemAcao(entrada);
    }
    if(!profissionalComVinculoConfirmado(entrada)&&exigeRegistroPeriodo(entrada,deps)&&!periodoTurno.atual&&!continuidadeTurno.atual){
      registrar('PERIODO_SEM_FERRAMENTA',uso);
      return 'Ainda não registrei o período solicitado. A data não permite concluir nada sobre suas notas. Qual é a data inicial da conferência?';
    }
    if(periodoTurno.atual?.ok){
      registrar('RESPOSTA',uso);
      return descreverPeriodoRegistrado(periodoTurno.atual,certificadoTurno.atual);
    }
    if(certificadoTurno.atual&&!revisaoTurno.atual){
      registrar('RESPOSTA',uso);
      return descreverCertificado(certificadoTurno.atual);
    }
    if(periodoTurno.atual&&!periodoTurno.atual.ok&&periodoTurno.atual.motivo!=='outro_assunto'){
      registrar('RESPOSTA',uso);
      return 'Ainda não registrei o período. Qual é a data inicial que você quer usar para conferir os atendimentos?';
    }

    if(vinculoTurno.atual){
      registrar('RESPOSTA',uso);
      return explicarResultadoVinculo(vinculoTurno.atual,entrada.estadoConversa?.descoberta);
    }
    if(linkRegistroTurno.atual){
      const l=linkRegistroTurno.atual;
      registrar('RESPOSTA',uso);
      return falaEnvioRegistro(l.motivo,l.nome,l.anteriorInvalidado);
    }
    if(exigeRevisaoRegistro(entrada,deps)&&!revisaoTurno.atual&&!continuidadeTurno.atual){
      registrar('RESPOSTA');
      return 'A sugestão de CRM/RQE continua pendente. Ainda não processei sua decisão e não alterei o cadastro.';
    }
    if(revisaoTurno.atual){
      registrar('RESPOSTA',uso);
      return descreverRevisaoRegistro(revisaoTurno.atual,ferramentas,profissionalComVinculoConfirmado(entrada)?'':resposta,certificadoTurno.atual);
    }
    // Recibo deste turno, não lembrança de um link antigo.
    if (linkConsultado.atual) {
      const {agenda,estado}=linkConsultado.atual;
      const fonte=agenda==='tribemd'?'TribeMD':'Amplimed';
      registrar('RESPOSTA',uso);
      if(!estado) return 'Consultei o envio do link da '+fonte+', mas não encontrei recibo confirmado. Não vou presumir entrega nem gerar outro link.';
      if(estado.estado==='ENTREGUE') return 'O WhatsApp confirmou a entrega do link da '+fonte+'. Ainda vou precisar da conexão autenticada para avançar.';
      if(estado.estado==='LIDO') return 'O WhatsApp registrou a leitura do link da '+fonte+'. Isso ainda não confirma o login na agenda.';
      if(estado.estado==='ERRO_COMPROVADO') return 'A entrega do link da '+fonte+' teve um erro comprovado. Não vou reenviar a credencial sem sua autorização.';
      if(estado.comId) return 'Se o link da '+fonte+' apareceu na conversa, abra a página segura. Se não apareceu, posso substituir o link com a sua autorização.';
      return 'Consultei o link da '+fonte+', mas a entrega ainda não está comprovada. Isso não quer dizer que houve uma falha.';
    }
    // Longa navegação virou trabalho registrado: não aguardar 62s no Runner.
    if (trabalhoTurno.atual) {
      const t=trabalhoTurno.atual, fonte=t.agenda==='tribemd'?'TribeMD':'Amplimed';
      registrar('RESPOSTA',uso);
      if(!t.estado.ok) return 'Não consegui iniciar a leitura da '+fonte+' porque a fila de tarefas está indisponível. Não vou afirmar que a consulta foi feita.';
      if(t.estado.estado==='ja_em_andamento') return 'A leitura da '+fonte+' já está em andamento. Pode continuar falando comigo enquanto ela termina.';
      return 'Comecei a conferir a '+fonte+'. Pode falar comigo normalmente; te aviso assim que a leitura terminar.';
    }
    // Conciliação e registros fiscais são narrados exclusivamente pelos fatos verificados.
    if (panoramaTurno.resultado || conferenciaTurno.resultado) {
      const textos: string[]=[];
      if (conferenciaTurno.resultado) textos.push(descreverConferencia(conferenciaTurno.resultado));
      if (panoramaTurno.resultado) {
        if (panoramaTurno.resultado.ok) textos.push(descreverPanoramaFiscal(panoramaTurno.resultado));
        else textos.push(panoramaTurno.resultado.motivo === 'SEM_PROFISSIONAIS_CONFIRMADOS'
          ? 'Ainda não tenho um médico confirmado nesta conta. Vou precisar identificar os profissionais na agenda antes de consultar os registros fiscais.'
          : panoramaTurno.resultado.motivo === 'ESCOPO_NAO_CONFERIDO'
            ? 'Não consegui conferir a identidade desse profissional na sua conta. Qual médico você quer consultar?'
            : 'Não consegui acessar os registros fiscais agora. Isso não significa que não haja notas ou solicitações; vou preservar a etapa para continuar com segurança.');
      }
      registrar('RESPOSTA',uso);
      return textos.join('\n');
    }
    const ferramentasLinkAutonomo = new Set([
      'preparar_link_agenda_inteligente',
      'enviar_link_cadastro_profissionais',
      'enviar_link_certificado_profissional'
    ]);
    const usouApenasLinkAutonomoSemMarcador =
      Boolean(deps.onboardingAutonomo) &&
      ferramentas.some(e => ferramentasLinkAutonomo.has(e.nome) && e.codigo === 'LINK_ACEITO_PARA_ENVIO') &&
      !ferramentas.some(e => e.nome === 'solicitar_link_seguro_agenda') &&
      Boolean(resposta.trim()) &&
      !resposta.includes('[[RESULTADO_ACAO]]');
    const relato = usouApenasLinkAutonomoSemMarcador ? null : acompanhamentoVerificado(entrada, ferramentas);
    if(relato) {
      // A abertura natural é livre, mas o relato da ação provém do
      // estado comprovado. Saída fora do contrato usa só o relato seguro.
      const partes=resposta.split('[[RESULTADO_ACAO]]');
      const envioLinkAgenda = ferramentas.some(e =>
        e.nome === 'solicitar_link_seguro_agenda' && e.codigo === 'LINK_ACEITO_PARA_ENVIO');
      const conflitoAgenda = ferramentas.some(e => e.codigo === 'AGENDA_FORA_DO_FOCO' || e.codigo === 'AGENDA_RECUSADA');
      const introducao = !envioLinkAgenda && !conflitoAgenda && partes.length === 2 ? partes[0]!.trim() : '';
      const narracao=introducao.length>0 && introducao.length<=120
        ? introducao+' '+relato : relato;
      registrar('RESPOSTA',uso);
      return narracao;
    }
    if (pesquisaBackgroundIniciada && !entrada.dossiePesquisaRecebido) {
      registrar('RESPOSTA', uso);
      const parciaisTurno = [
        ...(entrada.parciaisJaEnviadas ?? []),
        ...(entrada.obterParciaisEnviadasNoTurno?.() ?? [])
      ];
      const jaConfirmouNoTurno = parciaisTurno.length > 0;
      const jaConfirmouRecentemente = jaConfirmouNoTurno || [
        ...(entrada.contexto ?? []).filter(l => l.startsWith('Noto: ')).slice(-2)
      ].some(l => /vou\s+conferir\s+e\s+te\s+trago/i.test(l) || CONFIRMACOES_SEGUNDO_PLANO.some(c => l.includes(c)));
      return jaConfirmouRecentemente
        ? ''
        : adaptarTextoAoTratamento(escolherConfirmacaoSegundoPlano(entrada.texto), leituraEmocional.tratamento);
    }
    // Sem ferramenta, a fala livre não pode reescrever vínculo ou histórico fiscal.
    // Os fatos abaixo são do estado da conta; nenhuma data é prova de emissão.
    const confirmado=profissionalComVinculoConfirmado(entrada);
    const crmAdiado=Object.values(entrada.estadoConversa?.pesquisasRegistro??{}).some(p=>p.estado==='aguardando_confirmacao'&&p.confirmacaoAdiada===true);
    const apenasClassificacao=Boolean(continuidadeTurno.atual)||ferramentas.every(e=>e.nome==='registrar_periodo_conferencia'&&e.codigo==='ESCLARECIMENTO');
    if(apenasClassificacao&&(confirmado||crmAdiado||entrada.estadoConversa?.perguntaPendente==='periodo')){
      registrar('RESPOSTA_POR_ESTADO',uso);
      return descreverEstadoSemAcao(entrada);
    }
    const estadoVivo = entrada.memoriaNucleo?.estado_vivo_consultorio ?? '';
    const evidenciasEstadoVivo: EventoFerramenta[] = [
      ...(estadoVivo.includes('Agenda conectada:')
        ? [{ nome: 'consultar_estado_onboarding_conta' as const, codigo: 'STATUS_CONECTADO' as const, duracaoMs: 0 }]
        : estadoVivo.includes('Agenda ainda não conectada')
          ? [{ nome: 'consultar_estado_onboarding_conta' as const, codigo: 'STATUS_NAO_CONECTADO' as const, duracaoMs: 0 }]
          : []),
      ...(entrada.dossiePesquisaRecebido
        ? [{ nome: 'pesquisar_contexto_whatsapp' as const, codigo: 'PESQUISA_WHATSAPP_CONCLUIDA' as const, duracaoMs: 0 }]
        : [])
    ];
    const eventosParaValidacao = evidenciasEstadoVivo.length
      ? [...ferramentas, ...evidenciasEstadoVivo]
      : ferramentas;
    if(resposta && completudePesquisaTurno && !respostaRespeitaCompletudePesquisa(resposta, completudePesquisaTurno).ok) {
      registrar('RESPOSTA_BLOQUEADA', uso);
      if (deps.onboardingAutonomo?.agendarRetornoOuVerificacao && !entrada.acaoAgendadaRecebida) {
        await Promise.resolve(deps.onboardingAutonomo.agendarRetornoOuVerificacao({
          tipo: 'verificar_periodicamente',
          motivo: 'varredura_continuacao_pendente',
          objetivo: entrada.texto.slice(0, 450),
          alvo: null,
          atrasoMinutos: 5,
          repetirACadaMinutos: 10,
          maxExecucoes: 3,
          requerContatoComUsuarioAoDespertar: true,
          condicaoParada: 'Verificação concluída ou limite de tentativas atingido.'
        })).catch(() => undefined);
      }
      if (entrada.acaoAgendadaRecebida) {
        const { ocultarTentativaIntermediaria, esgotouTentativasComFalha } = avaliarCicloTentativasFalha({
          tentativasRealizadas: entrada.acaoAgendadaRecebida.execucaoAtual,
          limiteTentativas: entrada.acaoAgendadaRecebida.maxExecucoes,
          operacaoConcluida: false
        });
        if (ocultarTentativaIntermediaria) return '';
        return adaptarTextoAoTratamento(
          humanizarSaidaWhatsApp(simplificarFalhaFinal('', esgotouTentativasComFalha)),
          leituraEmocional.tratamento
        );
      }
      return 'Tô terminando de olhar isso aqui e já te aviso assim que sair.';
    }
    const pesquisaWhatsappDisponivel = Boolean(
      deps.onboardingAutonomo?.pesquisaSubagentes?.habilitarSubagentesPesquisa
      && deps.onboardingAutonomo?.pesquisaSubagentes?.pesquisadorWhatsappDeps
    );
    const exigeConsultaPendenciasTurno = Boolean(
      (deps.onboardingAutonomo?.consultarEmissoesConta || deps.onboardingAutonomo?.pesquisaSubagentes)
      && (
        /\b(?:pend[êe]ncia|pendencias|nota\s+pra\s+emitir|algu[eé]m\s+sem\s+nota|tem\s+nota|todos?\s+(?:t[eê]m|receberam)\s+nota|comprovantes?)\b/i.test(entrada.texto)
        || (
          /\b(?:tem\s+certeza|certeza|verifi(?:ca|que)\s+de\s+novo|procur[ae]\s+de\s+novo|confere(?:\s+de\s+novo)?|olha\s+(?:de\s+novo|direito)|ignora\s+o\s+hist[óo]rico|n[ãa]o\s+bate)\b/i.test(entrada.texto)
          && contextoLegado.some(linha => /\b(?:pend[êe]ncia|comprovante|varredura|nota)\b/i.test(linha))
        )
      )
    );
    if (resposta) {
      let auditoriaFontes = auditarFontesAfirmadas({
        resposta,
        eventos: eventosParaValidacao,
        dossieWhatsappRecebido: Boolean(entrada.dossiePesquisaRecebido),
        comprovanteRecebido: Boolean(entrada.comprovanteRecebidoNoTurno),
        exigeConsultaPendenciasTurno,
        pesquisaWhatsappDisponivel
      });
      if (!auditoriaFontes.ok && deps.onboardingAutonomo && !abort.signal.aborted && auditoriaFontes.mensagemCorrecaoInterna) {
        try {
          const corretivo = await runner.run(
            agent,
            [...mensagensTurno, assistant(resposta), user(auditoriaFontes.mensagemCorrecaoInterna)],
            { maxTurns: 6, signal: abort.signal }
          );
          const u2 = corretivo.state.usage;
          uso = {
            requisicoes: uso.requisicoes + u2.requests,
            tokensEntrada: uso.tokensEntrada + u2.inputTokens,
            tokensSaida: uso.tokensSaida + u2.outputTokens,
            tokensTotal: uso.tokensTotal + u2.totalTokens
          };
          const respostaCorrigida = typeof corretivo.finalOutput === 'string'
            ? corretivo.finalOutput.trim()
            : corretivo.finalOutput
              ? JSON.stringify(corretivo.finalOutput)
              : '';
          if (respostaCorrigida) resposta = respostaCorrigida;
        } catch {
          // Mantém o fallback determinístico abaixo se o turno corretivo falhar ou estourar tempo.
        }
        const eventosAtualizados = evidenciasEstadoVivo.length
          ? [...ferramentas, ...evidenciasEstadoVivo]
          : ferramentas;
        auditoriaFontes = auditarFontesAfirmadas({
          resposta,
          eventos: eventosAtualizados,
          dossieWhatsappRecebido: Boolean(entrada.dossiePesquisaRecebido),
          comprovanteRecebido: Boolean(entrada.comprovanteRecebidoNoTurno),
          exigeConsultaPendenciasTurno,
          pesquisaWhatsappDisponivel
        });
      }
      if (!auditoriaFontes.ok) {
        rejeicaoFala = 'AFIRMACAO_SEM_EVIDENCIA';
        deps.aoSinalErroHarness?.({
          tipo: 'guardrail_bloqueio',
          detalhe: `Bloqueado por afirmar fontes não consultadas (${auditoriaFontes.fontesNaoConsultadas.join(', ')})`,
          em: new Date().toISOString()
        });
        registrar('RESPOSTA_BLOQUEADA', uso);
        if (entrada.acaoAgendadaRecebida) {
          const { ocultarTentativaIntermediaria, esgotouTentativasComFalha } = avaliarCicloTentativasFalha({
            tentativasRealizadas: entrada.acaoAgendadaRecebida.execucaoAtual,
            limiteTentativas: entrada.acaoAgendadaRecebida.maxExecucoes,
            operacaoConcluida: false
          });
          if (ocultarTentativaIntermediaria) return '';
          return adaptarTextoAoTratamento(
            humanizarSaidaWhatsApp(simplificarFalhaFinal('', esgotouTentativasComFalha)),
            leituraEmocional.tratamento
          );
        }
        return auditoriaFontes.fallbackSeguro!;
      }
    }
    const eventosValidacaoFinal = evidenciasEstadoVivo.length
      ? [...ferramentas, ...evidenciasEstadoVivo]
      : ferramentas;
    const compatibilidadeFala = resposta
      ? diagnosticarCompatibilidadeFala(resposta, eventosValidacaoFinal)
      : { ok: true };
    if (resposta && !compatibilidadeFala.ok) {
      const respostaPreview = resposta.replace(/\s+/g, ' ').trim().slice(0, 220);
      deps.aoSinalErroHarness?.({
        tipo: 'guardrail_bloqueio',
        detalhe: `Bloqueado por compatibilidade (${compatibilidadeFala.regra ?? 'desconhecida'})`,
        em: new Date().toISOString()
      });
      registrar('RESPOSTA_BLOQUEADA', uso, {
        regra: compatibilidadeFala.regra,
        trecho: compatibilidadeFala.trecho,
        respostaPreview
      });
      if (entrada.acaoAgendadaRecebida) {
        const { ocultarTentativaIntermediaria, esgotouTentativasComFalha } = avaliarCicloTentativasFalha({
          tentativasRealizadas: entrada.acaoAgendadaRecebida.execucaoAtual,
          limiteTentativas: entrada.acaoAgendadaRecebida.maxExecucoes,
          operacaoConcluida: false
        });
        if (ocultarTentativaIntermediaria) return '';
        return adaptarTextoAoTratamento(
          humanizarSaidaWhatsApp(simplificarFalhaFinal('', esgotouTentativasComFalha)),
          leituraEmocional.tratamento
        );
      }
      return ferramentas.some(e=>e.codigo==='INTEGRACAO_NAO_CONFIGURADA')
        ? 'A integração ainda não está configurada neste ambiente. É uma pendência local do Noto. Sua senha só entra na página segura.'
        : deps.onboardingAutonomo
          ? 'Não consegui confirmar isso aqui agora, mas já vou olhar de novo e te aviso.'
          : 'Não consegui confirmar isso por aqui agora. Vou manter tudo salvo pra gente seguir sem perder nada.';
    }
    const parciaisTurno = [
      ...(entrada.parciaisJaEnviadas ?? []),
      ...parciaisInternos,
      ...(entrada.obterParciaisEnviadasNoTurno?.() ?? [])
    ];
    let respostaLimpa = resposta.replace(/\[\[RESULTADO_ACAO\]\]/g, '').trim();
    const aceitaSilencioAutomatico =
      Boolean(entrada.acaoAgendadaRecebida) ||
      entrada.dossiePesquisaRecebido?.gatilho === 'rotina_agendada';
    if (aceitaSilencioAutomatico && respostaLimpa.includes('[[SILENCIO_SEM_NOVIDADE]]')) {
      const semToken = respostaLimpa.replace(/\[\[SILENCIO_SEM_NOVIDADE\]\]/g, '').trim();
      if (!semToken) {
        registrar('RESPOSTA', uso);
        return '';
      }
      respostaLimpa = semToken;
    }
    if (respostaLimpa && parciaisTurno.length > 0) {
      const semDuplicadas = removerFrasesJaDitasNosParciais(respostaLimpa, parciaisTurno);
      if (semDuplicadas) respostaLimpa = semDuplicadas;
    }
    const ultimaRespostaNoto = (entrada.contexto ?? []).filter(l => l.startsWith('Noto: ')).at(-1)?.slice(6).trim() ?? '';
    const repeticaoRecenteSemFerramenta =
      Boolean(respostaLimpa)
      && Boolean(ultimaRespostaNoto)
      && ferramentas.length === 0
      && !entrada.dossiePesquisaRecebido
      && cortesiaTemporal.minutosSemFalar !== null
      && cortesiaTemporal.minutosSemFalar <= 5
      && removerFrasesJaDitasNosParciais(respostaLimpa, [ultimaRespostaNoto]).trim().length === 0;
    if (repeticaoRecenteSemFerramenta) {
      deps.aoSinalErroHarness?.({
        tipo: 'repeticao_evitada',
        detalhe: 'Modelo repetiu praticamente a mesma resposta sem chamar ferramentas.',
        em: new Date().toISOString()
      });
      respostaLimpa = 'Como te falei agora há pouco, segue tudo na mesma por aqui. Quer que eu olhe algum paciente ou período específico?';
    }
    const falhouNaTentativa = detectarFalhaOperacionalResposta({
      ferramentasComErro: ferramentas.some(f => f.codigo === 'FERRAMENTA_INDISPONIVEL' || f.codigo === 'STATUS_INDISPONIVEL'),
      completudeIncompleta: Boolean(completudePesquisaTurno && completudePesquisaTurno !== 'completa'),
      respostaBloqueada: Boolean(rejeicaoFala),
      textoResposta: respostaLimpa
    });
    const { ocultarTentativaIntermediaria, esgotouTentativasComFalha } = avaliarCicloTentativasFalha({
      tentativasRealizadas: entrada.acaoAgendadaRecebida?.execucaoAtual,
      limiteTentativas: entrada.acaoAgendadaRecebida?.maxExecucoes,
      operacaoConcluida: !falhouNaTentativa
    });
    if (ocultarTentativaIntermediaria) {
      registrar('RESPOSTA', uso);
      return '';
    }
    const respostaAposLoop = simplificarFalhaFinal(
      respostaLimpa,
      esgotouTentativasComFalha
    );
    if (respostaAposLoop && limparTelemetriaBrutaSaida(respostaAposLoop, { mensagemUsuario: entrada.texto }) !== respostaAposLoop.trim()) {
      deps.aoSinalErroHarness?.({
        tipo: 'telemetria_filtrada',
        detalhe: 'Saída continha contagens volumétricas ou jargão interno não solicitado pelo usuário.',
        em: new Date().toISOString()
      });
    }
    const respostaHumanizada = respostaAposLoop
      ? adaptarTextoAoTratamento(
          humanizarSaidaWhatsApp(respostaAposLoop, { mensagemUsuario: entrada.texto }),
          leituraEmocional.tratamento
        )
      : '';
    const limiteSaida = entrada.dossiePesquisaRecebido || entrada.acaoAgendadaRecebida ? 2_400 : 1_200;
    const fallbackDossie = !respostaHumanizada && entrada.dossiePesquisaRecebido?.dossie.resumoExecutivo
      ? adaptarTextoAoTratamento(humanizarSaidaWhatsApp(entrada.dossiePesquisaRecebido.dossie.resumoExecutivo), leituraEmocional.tratamento)
      : '';
    const saidaFinal = (respostaHumanizada || fallbackDossie).slice(0, limiteSaida);
    registrar(saidaFinal ? 'RESPOSTA' : 'SEM_RESPOSTA', uso);
    return saidaFinal || (deps.onboardingAutonomo
      ? 'Tô com uma instabilidade aqui agora e não tô conseguindo fechar isso, mas vou continuando aqui e te aviso assim que sair.'
      : 'Não deu pra puxar isso agora. Quer continuar com a conexão da agenda?');
  } catch (erro) {
    const reconexao=descreverReconexao(ferramentas);
    if(reconexao){registrar('RESPOSTA');return reconexao;}
    if(continuidadeTurno.atual?.falaAgenda){registrar('RESPOSTA');return continuidadeTurno.atual.falaAgenda;}
    if(erro instanceof PausaCustoPiloto){
      registrar('RESPOSTA');
      return erro.motivo==='LIMITE_TESTE'?FALA_LIMITE_TESTE:
        erro.motivo==='SEM_RODADA'?
          'Os testes com IA estão pausados porque não há uma rodada ativa. Não fiz nova chamada. Uma nova rodada deve ser aberta pelo responsável pela homologação.':
        'Pausei a chamada de IA porque não consegui verificar o orçamento ou o preço do modelo. Não fiz essa chamada e não vou ultrapassar o limite por suposição.';
    }
    // Uma ferramenta já pode ter respondido ou gravado dados quando a segunda
    // inferência é interrompida. Esse fato precede o erro do Runner.
    if(vinculoTurno.atual){
      registrar('RESPOSTA');
      return explicarResultadoVinculo(vinculoTurno.atual,entrada.estadoConversa?.descoberta);
    }
    if (trabalhoTurno.atual?.estado.ok) {
      const fonte=trabalhoTurno.atual.agenda==='tribemd'?'TribeMD':'Amplimed';
      registrar('RESPOSTA');
      return 'A leitura da '+fonte+' foi registrada. Vou continuar a conferência fora desta conversa e volto com os dados verificados.';
    }
    if(profissionalComVinculoConfirmado(entrada) && !deps.onboardingAutonomo){
      rejeicaoFala='RUNNER_INTERROMPIDO';
      contratoFala='INVALIDO';registrar('FALA_FORA_CONTRATO');
      if(periodoTurno.atual?.ok)return descreverPeriodoRegistrado(periodoTurno.atual,certificadoTurno.atual);
      if(revisaoTurno.atual)return descreverRevisaoRegistro(revisaoTurno.atual,ferramentas,'',certificadoTurno.atual);
      if(certificadoTurno.atual)return descreverCertificado(certificadoTurno.atual);
      registrar('RESPOSTA_POR_ESTADO');
      return descreverEstadoSemAcao(entrada);
    }
    const natureza=abort.signal.aborted?'ABORT_SIGNAL':
      erro instanceof Error && erro.name==='MaxTurnsExceededError'?'MAX_TURNS':'FALHA_RUNNER';
    const msgErro = erro instanceof Error ? erro.message : String(erro);
    deps.aoEventoObservabilidade?.({
      tag: 'AGENTE',
      status: 'erro',
      titulo: `Agente interrompido (${natureza})`,
      detalhe: msgErro.slice(0, 400),
      duracaoMs: Math.max(0, Date.now() - inicio),
      dados: { natureza, ferramentas: ferramentas.map(f => ({ nome: f.nome, codigo: f.codigo, duracaoMs: f.duracaoMs })) }
    });
    deps.aoDiagnostico?.({codigo:'FALLBACK_MODELO',ferramentas:[...ferramentas],uso:semUso(),
      duracaoMs:Math.max(0,Date.now()-inicio),falha:{natureza}});
    // Sem texto, senha, nome, número, argumentos nem stack em observabilidade.
    console.warn('NOTO_AGENT_EXECUCAO',JSON.stringify({codigo:natureza,duracaoMs:Math.max(0,Date.now()-inicio),
      ferramentas:ferramentas.map(f=>({nome:f.nome,codigo:f.codigo,duracaoMs:f.duracaoMs}))}));
    if (entrada.acaoAgendadaRecebida) {
      const { ocultarTentativaIntermediaria, esgotouTentativasComFalha } = avaliarCicloTentativasFalha({
        tentativasRealizadas: entrada.acaoAgendadaRecebida.execucaoAtual,
        limiteTentativas: entrada.acaoAgendadaRecebida.maxExecucoes,
        operacaoConcluida: false
      });
      if (ocultarTentativaIntermediaria || !esgotouTentativasComFalha) return '';
      return adaptarTextoAoTratamento(
        humanizarSaidaWhatsApp(simplificarFalhaFinal('', true)),
        leituraEmocional.tratamento
      );
    }
    if (ehSaudacaoPura) {
      const primeiroNome = entrada.profissionais[0]?.nome?.trim().split(/\s+/)[0] ?? '';
      return primeiroNome ? `${cortesiaTemporal.saudacao}, ${primeiroNome}!` : `${cortesiaTemporal.saudacao}!`;
    }
    const temTrabalhoOuPesquisaAtiva = pesquisaBackgroundIniciada || Boolean(trabalhoTurno.atual?.estado.ok);
    if (!deps.onboardingAutonomo) {
      return 'Não consegui continuar esta etapa da conversa agora. Vou preservar o que já foi confirmado para retomarmos sem recomeçar.';
    }
    if (temTrabalhoOuPesquisaAtiva) {
      return 'Tô terminando de olhar isso aqui e já te aviso assim que sair.';
    }
    return simplificarFalhaFinal('', true);
  } finally {
    clearTimeout(relogio);
  }
  },
  {
    tipo: 'decisao',
    resumirEntrada: e => ({ semConta: Boolean(e.semConta), textoChars: e.texto.length }),
    resumirSaida: s => ({ respostaChars: s.length })
  }
);

export async function responderAgente(entrada: EntradaAgente, deps: DependenciasAgente): Promise<string> {
  return responderAgenteImpl(entrada, deps);
}
