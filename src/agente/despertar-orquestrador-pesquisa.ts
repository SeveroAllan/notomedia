/**
 * Ponte compartilhada entre `server.ts` e `dev-local-start.ts` que acorda o
 * Agente Orquestrador (`responderAgente`) quando uma investigação em segundo
 * plano (`pedido_usuario`, `webhook_midia`, `rotina_agendada` 17h-17h55) termina,
 * evitando respostas rígidas sem passagem pela IA.
 */

import type pg from 'pg';
import { responderAgente, type DependenciasAgente, type ProfissionalAgente } from './agente.js';
import { lerEstadoConversa } from './estado-conversa.js';
import type { DependenciasOnboardingAutonomo } from './ferramentas-onboarding-autonomo.js';
import type { MemoriaNucleoPrompt } from './memoria/blocos-memoria-config.js';
import type { ContextoMemoriaAgente } from './memoria/memoria-repositorio.js';
import {
  adaptarTextoAoTratamento,
  analisarEmocaoMensagem
} from './regras/analisar-emocao-mensagem.js';
import { removerFrasesJaDitasNosParciais } from './regras/higienizar-comunicacao-profissional.js';
import { humanizarSaidaWhatsApp } from './humanizar-saida-whatsapp.js';
import type { DossiePesquisaWhatsapp } from './subagentes/contratos-pesquisa.js';
import { PostgresAcoesAgendadasRepositorio } from './acoes-agendadas-repositorio.js';
import { PostgresAssuntosConversaRepositorio } from './memoria/assuntos-conversa-repositorio.js';
import { extrairCasosDeDossie } from './memoria/casos-operacionais-regras.js';
import { PostgresCasosOperacionaisRepositorio } from './memoria/casos-operacionais-repositorio.js';
import { avaliarCompletudeDossie } from './regras/validar-completude-pesquisa.js';
import { converterProximaAcaoParaAgendamento } from './regras/normalizar-acao-agendada.js';
import type { GatilhoInvestigacao } from './trabalhos-investigacao-repositorio.js';
import { executarNoContextoHarness, instrumentar } from './harness-eventos.js';

const JANELA_DEDUP_DESPERTAR_MS = 120_000;
const despertaresRecentes = new Map<string, number>();

function gerarChaveDespertar(contaId: string, gatilho: GatilhoInvestigacao, dossie: DossiePesquisaWhatsapp): string {
  const assinaturaCasos = dossie.casos
    .map(c => [
      c.alvo.pagadorNome ?? c.alvo.nomeContato ?? c.alvo.telefone ?? '',
      c.valores.valorComprovanteCentavos ?? c.valores.valorReferenciaCentavos ?? '',
      c.comprovante.dataPagamentoIso ?? c.consulta.dataConsultaIso ?? ''
    ].join(':'))
    .filter(Boolean)
    .join('|');
  return `${contaId}::${gatilho}::${assinaturaCasos || dossie.resumoExecutivo.slice(0, 100)}`;
}

function despertarDuplicadoRecente(chave: string, janelaMs = JANELA_DEDUP_DESPERTAR_MS): boolean {
  const agora = Date.now();
  for (const [k, exp] of despertaresRecentes) {
    if (exp <= agora) despertaresRecentes.delete(k);
  }
  const expiraExistente = despertaresRecentes.get(chave);
  if (expiraExistente && expiraExistente > agora) return true;
  despertaresRecentes.set(chave, agora + janelaMs);
  return false;
}

export interface DespertarOrquestradorDeps {
  readonly pool: pg.Pool;
  readonly painelUrl: string;
  readonly apiKey?: string;
  readonly modeloNome?: string;
  readonly modeloTeste?: DependenciasAgente['modeloTeste'];
  readonly janelaDeduplicacaoMs?: number;
  readonly carregarContextoMemoria: (contaId: string) => Promise<ContextoMemoriaAgente | null>;
  readonly carregarMemoriaNucleo: (contaId: string) => Promise<MemoriaNucleoPrompt | null>;
  readonly consultarStatusAgendas: (contaId: string) => Promise<DependenciasAgente['consultarStatus'] extends (id: string) => Promise<infer R> ? R : never>;
  readonly criarOnboardingAutonomo: (contaId: string, telefone: string) => DependenciasOnboardingAutonomo;
  readonly registrarMensagemSaida: (contaId: string, texto: string) => Promise<void>;
  readonly enviarWhatsappContratante: (contaId: string, telefone: string, texto: string) => Promise<boolean>;
}

const despertarOrquestradorComDossieImpl = instrumentar(
  'gatilho-turno',
  async function despertarOrquestradorBase(
    deps: DespertarOrquestradorDeps,
    entrada: {
      contaId: string;
      telefoneContratante: string | null;
      gatilho: GatilhoInvestigacao;
      dossie: DossiePesquisaWhatsapp;
      promptOriginal?: string | null;
    }
  ): Promise<void> {
  if (!entrada.telefoneContratante || (!deps.apiKey && !deps.modeloTeste)) return;

  const janelaDedup = deps.janelaDeduplicacaoMs ?? JANELA_DEDUP_DESPERTAR_MS;
  if (janelaDedup > 0) {
    const chaveDedup = gerarChaveDespertar(entrada.contaId, entrada.gatilho, entrada.dossie);
    if (despertarDuplicadoRecente(chaveDedup, janelaDedup)) return;
  }

  const acoesRepo = new PostgresAcoesAgendadasRepositorio(deps.pool);
  const dtoAuto = converterProximaAcaoParaAgendamento({
    proximaAcao: entrada.dossie.proximaAcaoAutomatica,
    origem: 'pesquisador_whatsapp',
    oportunidades: entrada.dossie.oportunidadesRelacionadas
  });
  if (dtoAuto) {
    await acoesRepo.agendar({
      ...dtoAuto,
      contaId: entrada.contaId,
      telefoneContratante: entrada.telefoneContratante
    }).catch(() => undefined);
  }

  const casosRepo = new PostgresCasosOperacionaisRepositorio(deps.pool);
  const assuntosRepo = new PostgresAssuntosConversaRepositorio(deps.pool);
  const [medRes, estadoConversa, memoriaCarregada, memoriaNucleo, agendamentosAtivos, casosOperacionais, assuntosConversa] = await Promise.all([
    deps.pool.query(
      'select id, nome_completo from public.medicos where conta_id = $1 order by criado_em asc limit 20',
      [entrada.contaId]
    ).catch(() => ({ rows: [] as any[] })),
    lerEstadoConversa(deps.pool, entrada.contaId).catch(() => undefined),
    deps.carregarContextoMemoria(entrada.contaId).catch(() => null),
    deps.carregarMemoriaNucleo(entrada.contaId).catch(() => null),
    acoesRepo.listarPendentesConta(entrada.contaId, 10),
    casosRepo.listarParaPrompt(entrada.contaId, 6).catch(() => []),
    assuntosRepo.listarPorConta(entrada.contaId, 20).catch(() => [])
  ]);

  const profissionais: ProfissionalAgente[] = (medRes.rows as Array<{ id: string; nome_completo: string }>)
    .map(r => ({ id: String(r.id), nome: String(r.nome_completo) }));

  const contextoTurnos = memoriaCarregada?.turnosCurtoPrazo ?? [];
  const ultimasFaladasNoto = contextoTurnos
    .filter(l => l.startsWith('Noto: '))
    .slice(-3)
    .map(l => l.slice(6).trim())
    .filter(Boolean);
  const ultimaFalaMedico = [...contextoTurnos]
    .reverse()
    .find(l => l.startsWith('Médico: '))
    ?.slice(8)
    .trim() ?? '';
  const leituraEmocional = analisarEmocaoMensagem(ultimaFalaMedico || (entrada.promptOriginal ?? ''), contextoTurnos);

  const instrucaoTurno = entrada.gatilho === 'rotina_agendada'
    ? 'Acompanhamento periódico automático concluído. Cruze o dossiê com memoriaNucleo e o histórico recente: se os itens já foram descartados pelo consultório (ex.: pagamento pessoal/secretária/interno), já entraram em fila ou já foram perguntados hoje e aguardam resposta sem fato novo, responda exatamente [[SILENCIO_SEM_NOVIDADE]]. Só fale se houver caso realmente inédito ou avanço concreto.'
    : entrada.gatilho === 'webhook_midia'
      ? 'Novo comprovante analisado no WhatsApp da clínica. Aplique o ciclo completo conforme preferências e dossiê.'
      : 'Investigação solicitada concluída. Resolva os casos completos com preparar_emissao_nota ou traga a síntese para o médico em texto corrido humano de WhatsApp (proibido usar marcadores "-", "•", listas numeradas "1. 2. 3.", menus de opções ou jargões como "hipótese"/"fila"), terminando com uma única pergunta objetiva, sem repetir mensagens anteriores.';

  const resposta = await responderAgente(
    {
      texto: instrucaoTurno,
      profissionais,
      semConta: false,
      painelUrl: deps.painelUrl,
      contexto: contextoTurnos,
      ...(memoriaNucleo ? { memoriaNucleo } : {}),
      ...(casosOperacionais.length ? { casosOperacionais } : {}),
      ...(assuntosConversa.length ? { assuntosConversa } : {}),
      estadoConversa,
      leituraEmocional,
      ...(ultimasFaladasNoto.length ? { parciaisJaEnviadas: ultimasFaladasNoto } : {}),
      dossiePesquisaRecebido: { gatilho: entrada.gatilho, dossie: entrada.dossie },
      ...(agendamentosAtivos.length ? { agendamentosAtivos } : {}),
      ...(memoriaCarregada?.ultimaInteracaoEm ? { ultimaInteracaoIso: memoriaCarregada.ultimaInteracaoEm } : {})
    },
    {
      apiKey: deps.apiKey,
      modeloNome: deps.modeloNome,
      ...(deps.modeloTeste ? { modeloTeste: deps.modeloTeste } : {}),
      consultarStatus: () => deps.consultarStatusAgendas(entrada.contaId),
      onboardingAutonomo: deps.criarOnboardingAutonomo(entrada.contaId, entrada.telefoneContratante)
    }
  );

  // Atualiza a memória operacional longitudinal com as novas evidências do dossiê.
  for (const casoExtraido of extrairCasosDeDossie(entrada.dossie)) {
    await casosRepo.registrarOuAtualizar({
      contaId: entrada.contaId,
      pacienteNome: casoExtraido.pacienteNome,
      estado: casoExtraido.estadoSugerido,
      resumoAtual: casoExtraido.resumoAtual,
      novasEvidencias: casoExtraido.evidencias
    }).catch(() => undefined);
  }
  const avCompletude = avaliarCompletudeDossie(entrada.dossie);
  if (entrada.gatilho === 'pedido_usuario' && entrada.dossie.casos.length === 0 && avCompletude.podeConcluirAusencia) {
    await assuntosRepo.encerrarAtivosSemNovidade({
      contaId: entrada.contaId,
      estado: 'encerrado_sem_resultado',
      motivo: entrada.dossie.resumoExecutivo || 'Busca completa sem ocorrências.'
    }).catch(() => undefined);
  }

  const textoSemToken = resposta.replace(/\[\[SILENCIO_SEM_NOVIDADE\]\]/g, '').trim();
  if (entrada.gatilho === 'rotina_agendada' && !textoSemToken) return;

  let respostaFinal = humanizarSaidaWhatsApp(adaptarTextoAoTratamento(textoSemToken, leituraEmocional.tratamento));
  if (respostaFinal && ultimasFaladasNoto.length > 0) {
    const semDuplicadas = removerFrasesJaDitasNosParciais(respostaFinal, ultimasFaladasNoto);
    if (semDuplicadas.trim()) respostaFinal = semDuplicadas;
  }
  if (!respostaFinal.trim() && entrada.gatilho !== 'rotina_agendada' && entrada.dossie.resumoExecutivo.trim()) {
    respostaFinal = humanizarSaidaWhatsApp(adaptarTextoAoTratamento(entrada.dossie.resumoExecutivo.trim(), leituraEmocional.tratamento));
  }
  if (!respostaFinal.trim()) return;
  const enviado = await deps.enviarWhatsappContratante(entrada.contaId, entrada.telefoneContratante, respostaFinal);
    if (enviado) await deps.registrarMensagemSaida(entrada.contaId, respostaFinal).catch(() => undefined);
  },
  { resumirEntrada: (_d, e) => ({ gatilho: e.gatilho, casos: e.dossie.casos.length }) }
);

export async function despertarOrquestradorComDossie(
  deps: DespertarOrquestradorDeps,
  entrada: {
    contaId: string;
    telefoneContratante: string | null;
    gatilho: GatilhoInvestigacao;
    dossie: DossiePesquisaWhatsapp;
    promptOriginal?: string | null;
  }
): Promise<void> {
  return executarNoContextoHarness({ pecaInicial: 'gatilho-turno' }, () =>
    despertarOrquestradorComDossieImpl(deps, entrada)
  );
}
