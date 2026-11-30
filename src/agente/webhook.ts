import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { Router } from 'express';
import type pg from 'pg';
import { z } from 'zod';
import { gerarVariantesTelefoneBrasileiro } from '../whatsapp/variantes-telefone-brasileiro.js';
import { responderAgente, type StatusFontes } from './agente.js';
import type { DependenciasOnboardingAutonomo } from './ferramentas-onboarding-autonomo.js';
import type { AgendaEscolhida, EstadoConversa } from './estado-conversa.js';
import {
  alvoExplicito, cancelouTarefas, classificarPedidoTarefa, finalizarPedido,
  registrarPedido, selecionarConclusao, validarTarefas,
  type ComprovanteTarefa, type TarefaPendente
} from './tarefas.js';
import {
  ehReacaoAcaoAtiva,
  reacaoContextual,
  separarBaloes,
  type ReacaoWhatsApp,
  type TipoMidiaMensagem
} from './baloes.js';
import {
  registrarPeriodoConferencia,lerEstadoConversa, reservarMensagemConversa, registrarBalaoConversa,
  finalizarMensagemConversa, evoluirEstadoConversa, salvarEstadoConversa, escolhaAgendaExplicita
} from './estado-conversa.js';
import type { Model } from '@openai/agents';
import { referenciaDiagnostica, type DiagnosticoAgente, type DiagnosticoMensagem } from './diagnostico.js';
import type { PortaObservabilidade } from './regras/observabilidade-harness.js';
import { nomeProfissionalValido } from '../conta/validar-dados-emissao.js';
import { cofreIdDaConta } from '../cofre/identidade-conta.js';
import { contemCredencialAgenda } from '../cofre/links.js';
import type { ServicoMemoriaConversa } from './memoria/gerenciar-memoria-conversa.js';
import type { MemoriaNucleoPrompt } from './memoria/blocos-memoria-config.js';
import {
  detectarEncerramentoExplicitoUsuario,
  type AssuntoConversaRegistro
} from './memoria/assuntos-conversa-regras.js';
import type { CasoOperacionalRegistro } from './memoria/casos-operacionais-regras.js';
import type { ResultadoPanoramaFiscal, PanoramaFiscal } from './panorama-operacional.js';
import type { ResultadoConferencia } from './conferencia-atendimentos.js';
import type { PedidoTrabalhoNoto, ResultadoEnfileirar, SituacaoTrabalhoNoto } from './trabalhos-duraveis.js';
import { registrarVinculoConversa } from './vinculo-conversa.js';
import {recuperarDescobertaComprovada} from './descoberta-autenticada.js';
import { resolverMidiaMensagemAgente, type ResolverMidiaDeps } from '../midia/resolver-midia-mensagem.js';
import { criarCoalescedorMensagens } from './coalescer-mensagens.js';
import {
  ehEventoPresencaWebhook,
  extrairPresencaWebhook,
  normalizarJidBase
} from './regras/extrair-presenca-webhook.js';
import { criarFilaTurnosConversa } from './fila-turnos-conversa.js';
import {
  telefonePermitidoNaAllowlist,
  type ModoAutorizacaoTelefone
} from './regras/autorizar-telefone-webhook.js';
import { executarCadastroDiretoNoWebhook } from './tratar-cadastro-direto-webhook.js';
import { analisarEmocaoMensagem } from './regras/analisar-emocao-mensagem.js';
import {
  detectarCorrecaoExplicitaUsuario,
  type SinalErroHarness
} from './regras/licoes-aprendidas-harness.js';
import type { AcaoAgendadaRegistro } from './acoes-agendadas-repositorio.js';
import type {
  EntradaCadastroDiretoWhatsapp,
  ResultadoCadastroDiretoWhatsapp
} from '../onboarding/fluxos/cadastro-direto-whatsapp.js';
import { executarNoContextoHarness, instrumentar } from './harness-eventos.js';

export interface ChaveMensagemRecebida { id: string; remoteJid: string; fromMe: boolean }
const eventoSchema = z.object({
  instance: z.string(),
  event: z.string().optional(),
  data: z.object({
    key: z.object({
      id: z.string().min(1), remoteJid: z.string(), fromMe: z.boolean()
    }).passthrough(),
    message: z.object({
      conversation: z.string().optional(),
      extendedTextMessage: z.object({ text: z.string().optional(), contextInfo: z.object({stanzaId:z.string().max(200).optional()}).passthrough().optional() }).passthrough().optional()
    }).passthrough().optional()
  }).passthrough()
}).passthrough();

function segredoIgual(recebido: string | undefined, esperado: string): boolean {
  if (!recebido || !esperado) return false;
  const a = createHash('sha256').update(recebido).digest();
  const b = createHash('sha256').update(esperado).digest();
  return timingSafeEqual(a, b);
}

/** Apenas a instância do assistente. Nenhum efeito é disparado antes da autorização. */
export function criarRouterWebhookAgente(deps: {
  pool: pg.Pool;
  ativo: boolean;
  envioAtivo: boolean;
  segredo: string;
  instancia: string;
  allowlist: string[];
  /** Modo de autorização de telefone: piloto_unico (padrão), allowlist ou aberto. */
  modoAutorizacao?: ModoAutorizacaoTelefone;
  /** Verificação complementar (ex.: contatos ativos em banco quando o cadastro está fechado). */
  autorizarTelefoneExtra?: (telefone: string) => Promise<boolean>;
  /** Fluxo opcional: cria conta Auth e envia código de pareamento direto no WhatsApp. */
  cadastroDiretoWhatsapp?: (
    entrada: EntradaCadastroDiretoWhatsapp
  ) => Promise<ResultadoCadastroDiretoWhatsapp>;
  apiKey?: string;
  modeloNome?: string;
  tracesAtivos?: boolean;
  modeloTeste?: Model;
  /** Banco de orçamento do piloto, com fail closed se indisponível. */
  controleCusto?:pg.Pool;
  exigirControleCusto?:boolean;
  diagnosticoAtivo?: boolean;
  registrarDiagnostico?: (registro: DiagnosticoMensagem, contaId: string) => void | Promise<void>;
  aoEventoObservabilidade?: PortaObservabilidade;
  propostaEmissaoWhatsApp?: (
    entrada:{contaId:string;texto:string;mensagemRef:string;conversaRef:string;citadaRef?:string},
    publicar:(texto:string)=>Promise<string|null>
  )=>Promise<string|null>;
  enviarPropostaEmissao?: (telefone:string,texto:string)=>Promise<string|null>;
  autorizarEmissaoWhatsApp?: (contaId:string, texto:string, mensagemRef:string)=>Promise<string|null>;
  consultarStatus: (medicoId: string) => Promise<StatusFontes>;
  consultarPanorama?: (contaId: string, medicoIds: string[]) => Promise<ResultadoPanoramaFiscal>;
  consultarConferencia?: (contaId: string, medicoId: string, agenda: AgendaEscolhida, inicioPeriodo?:string) => Promise<ResultadoConferencia>;
  solicitarTrabalho?: (pedido: PedidoTrabalhoNoto) => Promise<ResultadoEnfileirar>;
  listarTrabalhos?: (contaId: string, telefone: string, instancia: string) => Promise<SituacaoTrabalhoNoto[]>;
  descobrirProfissionais?: (medicoId: string, agenda: AgendaEscolhida) => Promise<{ ok: boolean; nomes?: string[]; motivo?: string }>;
  confirmarProfissionais?: (medicoBaseId: string, nomes: string[]) => Promise<{
    ok:boolean;nomes?:string[];motivo?:string;medicos?:{id:string;nome:string}[]
  }>;
  agendarPesquisa?: (contaId:string,medicoId:string,nome:string) => Promise<'agendada'|'ja_existe'|'indisponivel'>;
  solicitarLinkRegistro?: (contaId:string,medicoId:string,telefone:string,
    acao:'solicitar'|'consultar'|'substituir',mensagemId:string)=>Promise<{ok:boolean;motivo?:string;anteriorInvalidado?:boolean}>;
  adiarConfirmacaoRegistro?: (contaId:string,medicoId:string)=>Promise<boolean>;
  aprovarRegistroProfissional?: (contaId:string,medicoId:string,opcoes?:{confirmarRqe:boolean})=>Promise<{ok:true;nome:string;crm:string;rqe:string|null}|{ok:false;motivo:string}>;
  proporCorrecaoPesquisa?: (contaId:string,medicoId:string,dados:{crm:string;rqe?:string})=>Promise<boolean>;
  concluirRevisaoPesquisa?: (contaId:string,medicoId:string)=>Promise<boolean>;
  salvarDadosProfissionais?: (medicoId: string, dados: { nome?: string; crm?: string; rqe?: string }) => Promise<{ ok: boolean; nome?: string; crm?: string | null; rqe?: string | null; motivo?: string }>;
  solicitarLinkAgenda?: (medicoId: string, agenda: AgendaEscolhida, telefone: string) => Promise<{ aceitoParaEnvio: boolean; motivo?: string }>;
  consultarEntregaLink?: (referencia: string, agenda: AgendaEscolhida) => Promise<{estado:string; comId:boolean; segundosDesdeAceite:number}|null>;
  receberCodigoAmplimed?: (contaId: string | null, telefone: string, texto: string) => boolean;
  atualizarEstadoLink?: (evento:unknown) => Promise<boolean>;
  consultarProntidao?: (medicoId: string) => Promise<{ certificadoValido: boolean; dadosProfissionaisCompletos: boolean; dadosFiscaisConfirmados: boolean; liberadoParaEmitir: boolean }>;
  enviar: (telefone: string, texto: string, opcoes?:{linkPreview:false}) => Promise<boolean>;
  /** Opcional: serializa todo o lote de balões de um turno no mesmo canal do destinatário. */
  serializarEnvio?: <T>(telefone: string, fn: () => Promise<T>) => Promise<T>;
  /** Opcional: agrupa mensagens curtas consecutivas do mesmo médico (ms). Padrão 0 (imediato). */
  janelaCoalescenciaMs?: number;
  /** Opcional: espera inicial curta da coalescência antes de ativar a janela estendida de rajada (ms). */
  janelaInicialCoalescenciaMs?: number;
  /** Opcional: janela inicial quando a mensagem for um preâmbulo incompleto ("Desculpa incomodar."). */
  janelaPreambuloCoalescenciaMs?: number;
  /** Opcional: janela estendida ativada assim que outra mensagem chega dentro do limite inicial (ms). */
  janelaRajadaCoalescenciaMs?: number;
  /** Opcional: tempo máximo de extensão enquanto o usuário estiver digitando (`PRESENCE_UPDATE`). */
  ttlDigitandoCoalescenciaMs?: number;
  /** Opcional: teto total de espera da coalescência antes de despachar o lote (ms). */
  maxEsperaCoalescenciaMs?: number;
  /** Opcional: graça curta após receber `paused` antes de despachar o lote (ms). */
  gracaAposPausarCoalescenciaMs?: number;
  /** Opcional: emite presença 'available' ao receber mensagem (visualização imediata, sem atraso). */
  mostrarOnline?: boolean;
  /** Opcional: pausa natural de digitação entre balões consecutivos (ms base). Padrão 0. */
  pausaEntreBaloesMs?: number;
  painelUrl?: string;
  persistirConversa?: boolean;
  marcarLida?: (chave: ChaveMensagemRecebida) => Promise<boolean>;
  reagir?: (chave: ChaveMensagemRecebida, emoji: ReacaoWhatsApp) => Promise<boolean>;
  reacoesSeletivas?: boolean;
  presenca?: (telefone: string, estado: 'available' | 'composing' | 'paused' | 'unavailable', opcoes?: { delayMs?: number }) => Promise<boolean>;
  assinarPresenca?: (telefone: string) => Promise<boolean>;
  onboardingAutonomo?: (contaId: string, telefone: string, chaveMensagem?: ChaveMensagemRecebida) => DependenciasOnboardingAutonomo;
  obterHistoricoExtra?: (contaId: string, telefone: string) => string[];
  memoriaConversa?: ServicoMemoriaConversa;
  carregarMemoriaNucleo?: (contaId: string) => Promise<MemoriaNucleoPrompt | null>;
  carregarCasosOperacionais?: (contaId: string) => Promise<CasoOperacionalRegistro[]>;
  carregarAssuntosConversa?: (contaId: string) => Promise<AssuntoConversaRegistro[]>;
  encerrarAssuntoExplicitamente?: (contaId: string, motivo: string) => Promise<void>;
  agendarFollowUpAssuntoAberto?: (contaId: string, telefone: string) => Promise<void>;
  carregarAgendamentosAtivos?: (contaId: string) => Promise<AcaoAgendadaRegistro[]>;
  dispararSleepTime?: (contaId: string, sinais?: readonly SinalErroHarness[]) => void;
  baixarMidia?: ResolverMidiaDeps['baixarMidia'];
  transcreverAudio?: ResolverMidiaDeps['transcreverAudio'];
  lerComprovante?: ResolverMidiaDeps['lerComprovante'];
  processarComprovanteMedico?: ResolverMidiaDeps['processarComprovanteMedico'];
}) {
  const router = Router();
  // Compatibilidade de testes e processo de leitura sem permissão de escrita.
  // O servidor principal usa a reserva durável abaixo para sobreviver a réplicas.
  const mensagensVistas = new Set<string>();
  const mensagensCadastroVistas = new Set<string>();
  const contextoPorConta = new Map<string, string[]>();
  // Somente no piloto read-only; no modo durável o banco é a autoridade.
  const tarefasEmMemoria = new Map<string, TarefaPendente[]>();
  const janelaCoalescenciaInicial = deps.janelaInicialCoalescenciaMs ?? deps.janelaCoalescenciaMs ?? 0;
  const coalescedorTexto = criarCoalescedorMensagens<ChaveMensagemRecebida>({
    janelaInicialMs: janelaCoalescenciaInicial,
    janelaPreambuloMs: deps.janelaPreambuloCoalescenciaMs,
    janelaRajadaMs: deps.janelaRajadaCoalescenciaMs ?? janelaCoalescenciaInicial,
    ttlDigitandoMs: deps.ttlDigitandoCoalescenciaMs,
    maxEsperaMs: deps.maxEsperaCoalescenciaMs,
    gracaAposPausarMs: deps.gracaAposPausarCoalescenciaMs
  });
  const lidParaTelefone = new Map<string, string>();
  const chavesPorTelefone = new Map<string, Set<string>>();
  const presencaDigitandoAtivaPorTelefone = new Map<string, number>();
  const assinaturaPresencaPorTelefone = new Map<string, number>();
  const ttlDigitandoMs = deps.ttlDigitandoCoalescenciaMs ?? 15_000;
  const filaTurnos = criarFilaTurnosConversa();

  const registrarChaveTelefone = (telefone: string, chaveContexto: string) => {
    let conjunto = chavesPorTelefone.get(telefone);
    if (!conjunto) {
      if (chavesPorTelefone.size > 300) {
        const maisAntigo = chavesPorTelefone.keys().next().value;
        if (maisAntigo) chavesPorTelefone.delete(maisAntigo);
      }
      conjunto = new Set();
      chavesPorTelefone.set(telefone, conjunto);
    }
    conjunto.add(chaveContexto);
  };

  // byEvents=true adiciona /messages-update. Mesmo handler autenticado
  // da rota-base, sem mudar a configuracao ativa da Evolution.
  router.post(['/', '/messages-update', '/presence-update'], async (req, res) => {
    const executarRecepcaoWebhook = instrumentar(
      'recepcao-webhook',
      async () => {
        res.setHeader('Cache-Control', 'no-store');
    if (ehEventoPresencaWebhook(req.body)) {
      if (!segredoIgual(req.header('x-webhook-secret'), deps.segredo)) {
        res.sendStatus(401); return;
      }
      const presencaExtraida = extrairPresencaWebhook(req.body);
      if (!presencaExtraida || !deps.ativo || !deps.envioAtivo || presencaExtraida.instancia !== deps.instancia) {
        res.sendStatus(204); return;
      }
      const telefonePresenca = presencaExtraida.telefoneDireto ?? lidParaTelefone.get(presencaExtraida.jidBruto) ?? null;
      if (telefonePresenca) {
        if (presencaExtraida.digitando) {
          presencaDigitandoAtivaPorTelefone.set(telefonePresenca, Date.now() + ttlDigitandoMs);
        } else {
          presencaDigitandoAtivaPorTelefone.delete(telefonePresenca);
        }
        const destinos = new Set<string>([
          ...(chavesPorTelefone.get(telefonePresenca) ?? []),
          JSON.stringify(['sem_cadastro', telefonePresenca])
        ]);
        for (const chaveDestino of destinos) {
          coalescedorTexto.registrarPresencaDigitando(chaveDestino, presencaExtraida.digitando);
        }
        deps.aoEventoObservabilidade?.({
          tag: 'WEBHOOK',
          status: 'recebido',
          titulo: presencaExtraida.digitando ? 'Usuário digitando/gravando no WhatsApp' : 'Usuário pausou digitação',
          detalhe: `${presencaExtraida.statusBruto} (${presencaExtraida.jidBruto})`,
          telefone: telefonePresenca
        });
      }
      res.sendStatus(200); return;
    }
    // Eventos de recibo autenticados sao passivos: nao disparam IA, nao
    // enviam mensagem e nao consomem URL, inclusive com IA pausada.
    const possivelRecibo=typeof req.body?.event==='string' &&
      req.body.event.toLowerCase().replace('_','.')==='messages.update';
    if (possivelRecibo) {
      if (!segredoIgual(req.header('x-webhook-secret'),deps.segredo)) {
        console.info('NOTO_RECIBO_LINK','AUTENTICACAO_RECUSADA');
        res.sendStatus(401); return;
      }
      if (req.body?.instance!==deps.instancia) {
        console.info('NOTO_RECIBO_LINK','OUTRA_INSTANCIA');
        res.sendStatus(204); return;
      }
      try {
        if(deps.atualizarEstadoLink) await deps.atualizarEstadoLink(req.body);
        // No servidor, a funcao registra codigo detalhado sem payload.
        res.sendStatus(200);
      } catch {
        console.warn('NOTO_RECIBO_LINK','PROCESSAMENTO_INDISPONIVEL');
        res.sendStatus(503);
      }
      return;
    }
    if (!deps.ativo || !deps.envioAtivo) {
      deps.aoEventoObservabilidade?.({ tag: 'VALIDACAO', status: 'rejeitado', titulo: 'Webhook recusado: agente/envio inativo' });
      res.sendStatus(204); return;
    }
    if (!segredoIgual(req.header('x-webhook-secret'), deps.segredo)) {
      deps.aoEventoObservabilidade?.({ tag: 'VALIDACAO', status: 'rejeitado', titulo: 'Webhook recusado: x-webhook-secret inválido' });
      res.sendStatus(401); return;
    }
    const parsed = eventoSchema.safeParse(req.body);
    if (!parsed.success) {
      deps.aoEventoObservabilidade?.({ tag: 'VALIDACAO', status: 'rejeitado', titulo: 'Webhook ignorado: schema inválido' });
      res.sendStatus(204); return;
    }
    const evento = parsed.data;
    if (evento.instance !== deps.instancia || evento.event?.toLowerCase().replace(/_/g, '.') !== 'messages.upsert' || evento.data.key.fromMe) {
      res.sendStatus(204); return;
    }
    const traceId = `msg-${evento.data.key.id.slice(-10)}`;
    const obs = (ev: Parameters<PortaObservabilidade>[0]) =>
      deps.aoEventoObservabilidade?.({ traceId, ...ev });
    const jidBruto = String(evento.data.key.remoteJid || '');
    const jidAlt = String((evento.data.key as Record<string, unknown>)['remoteJidAlt'] || (evento.data.key as Record<string, unknown>)['senderPn'] || '');
    const jidLidExtra = String((evento.data.key as Record<string, unknown>)['senderLid'] || '');
    const jidBase = normalizarJidBase(jidBruto);
    const jidAltBase = normalizarJidBase(jidAlt);
    const jid = /^(\d{10,13})@s\.whatsapp\.net$/.exec(jidBase)
      ?? (jidBase.endsWith('@lid') ? /^(\d{10,13})@s\.whatsapp\.net$/.exec(jidAltBase) : null);
    const telefone = jid?.[1];
    if (telefone) {
      const lidsParaGuardar = [jidBase, jidAltBase, normalizarJidBase(jidLidExtra)].filter(j => j.endsWith('@lid'));
      for (const lidJ of lidsParaGuardar) {
        if (lidParaTelefone.size > 500) {
          const maisAntigoLid = lidParaTelefone.keys().next().value;
          if (maisAntigoLid) lidParaTelefone.delete(maisAntigoLid);
        }
        lidParaTelefone.set(lidJ, telefone);
      }
    }
    const msgBruta = (evento.data.message ?? {}) as Record<string, Record<string, unknown> | string | undefined>;
    const tipoMidia: TipoMidiaMensagem = msgBruta['audioMessage'] ? 'audio'
      : msgBruta['imageMessage'] ? 'imagem'
      : msgBruta['documentMessage'] ? 'documento'
      : 'texto';
    const mimetypeHint = String(
      (typeof msgBruta['audioMessage'] === 'object' ? msgBruta['audioMessage']?.['mimetype'] : '')
      || (typeof msgBruta['imageMessage'] === 'object' ? msgBruta['imageMessage']?.['mimetype'] : '')
      || (typeof msgBruta['documentMessage'] === 'object' ? msgBruta['documentMessage']?.['mimetype'] : '')
      || ''
    ) || undefined;
    const nomeArquivoMidia = typeof msgBruta['documentMessage'] === 'object' && typeof msgBruta['documentMessage']?.['fileName'] === 'string'
      ? String(msgBruta['documentMessage']['fileName'])
      : undefined;
    let texto = String(
      evento.data.message?.conversation
      || evento.data.message?.extendedTextMessage?.text
      || (typeof msgBruta['imageMessage'] === 'object' ? msgBruta['imageMessage']?.['caption'] : '')
      || (typeof msgBruta['documentMessage'] === 'object' ? msgBruta['documentMessage']?.['caption'] : '')
      || ''
    );
    const aceitaMidiaSemTexto = Boolean(
      deps.baixarMidia && (
        (tipoMidia === 'audio' && deps.transcreverAudio)
        || ((tipoMidia === 'imagem' || tipoMidia === 'documento') && deps.lerComprovante)
      )
    );
    obs({
      tag: 'WEBHOOK',
      status: 'recebido',
      titulo: `Mensagem recebida (${tipoMidia})`,
      detalhe: (texto.trim() || nomeArquivoMidia || '[sem texto]').slice(0, 180),
      ...(telefone ? { telefone } : {}),
      dados: { instancia: evento.instance, tipoMidia, mensagemId: evento.data.key.id }
    });
    if (!telefone || (!texto.trim() && !aceitaMidiaSemTexto) || texto.length > 1500) {
      obs({
        tag: 'VALIDACAO',
        status: 'rejeitado',
        titulo: !telefone ? 'Ignorada: telefone inválido' : texto.length > 1500 ? 'Ignorada: texto > 1500 chars' : 'Ignorada: mensagem vazia ou mídia sem leitor',
        ...(telefone ? { telefone } : {})
      });
      res.sendStatus(204); return;
    }
    const variantes = gerarVariantesTelefoneBrasileiro(telefone);
    const permitidoAllowlist = telefonePermitidoNaAllowlist({
      variantes,
      allowlist: deps.allowlist,
      modo: deps.modoAutorizacao,
      telefoneBruto: telefone
    });
    const permitidoExtra = !permitidoAllowlist && deps.autorizarTelefoneExtra
      ? await deps.autorizarTelefoneExtra(telefone).catch(() => false)
      : false;
    if (!permitidoAllowlist && !permitidoExtra) {
      obs({ tag: 'VALIDACAO', status: 'rejeitado', titulo: 'Bloqueada na allowlist', telefone });
      res.sendStatus(204); return;
    }

    // Banco é a autoridade do modo durável. Não marcar localmente antes do
    // SELECT/reserva: uma falha transitória ainda precisa permitir replay.
    if (!deps.persistirConversa) {
      const chave = createHash('sha256').update(JSON.stringify([evento.instance, evento.data.key.id, telefone])).digest('hex');
      if (mensagensVistas.has(chave)) { res.sendStatus(200); return; }
      mensagensVistas.add(chave);
      if (mensagensVistas.size > 2500) {
        const primeiro = mensagensVistas.values().next().value;
        if (primeiro) mensagensVistas.delete(primeiro);
      }
    }

    let reservada = false;
    let contaId: string | null = null;
    let digitando = false;
    let geracaoPresenca = 0;
    let timerPresenca: ReturnType<typeof setTimeout> | undefined;
    // Renova composing em blocos longos sem bloquear o turno; paused sai só no finally após todos os balões.
    const manterDigitando = (): void => {
      if (!digitando || !deps.presenca) return;
      if (timerPresenca) {
        clearTimeout(timerPresenca);
        timerPresenca = undefined;
      }
      const geracaoAtual = ++geracaoPresenca;
      const inicio = Date.now();
      try {
        void Promise.resolve(deps.presenca(telefone, 'composing'))
          .catch(() => false)
          .finally(() => {
            if (!digitando || geracaoAtual !== geracaoPresenca) return;
            const espera = Math.max(50, 11_500 - (Date.now() - inicio));
            timerPresenca = setTimeout(() => {
              timerPresenca = undefined;
              if (digitando && geracaoAtual === geracaoPresenca) manterDigitando();
            }, espera);
            timerPresenca.unref?.();
          });
      } catch { /* Efeito opcional. */ }
    };
    let enviado = false;
    try {
      const conta = await deps.pool.query(
        "select distinct conta_id from usuarios where ativo=true and auth_user_id is not null and conta_id is not null and regexp_replace(telefone, '[^0-9]', '', 'g') = any($1::text[]) limit 2",
        [variantes]
      );
      if (conta.rows.length > 1) {
        obs({ tag: 'VALIDACAO', status: 'rejeitado', titulo: 'Recusada: múltiplas contas para o telefone', telefone });
        res.sendStatus(204); return;
      }
      contaId = conta.rows[0]?.conta_id ?? null;
      if (deps.receberCodigoAmplimed?.(contaId, telefone, texto)) {
        const bruto = (req as typeof req & { rawBody?: Buffer }).rawBody;
        bruto?.fill(0);
        req.body = {};
        res.sendStatus(204);
        return;
      }
      if (deps.cadastroDiretoWhatsapp) {
        if (deps.persistirConversa && contaId) {
          if (!await reservarMensagemConversa(deps.pool, contaId, evento.instance, evento.data.key.id)) {
            res.sendStatus(200); return;
          }
          reservada = true;
        }
        const resultadoDireto = await filaTurnos.executar(
          `cadastro:${variantes[0] ?? telefone}`,
          () => executarCadastroDiretoNoWebhook(
            {
              pool: deps.pool,
              persistirConversa: deps.persistirConversa,
              cadastroDiretoWhatsapp: deps.cadastroDiretoWhatsapp!,
              enviar: deps.enviar,
              serializarEnvio: deps.serializarEnvio,
              pausaEntreBaloesMs: deps.pausaEntreBaloesMs,
              mostrarOnline: deps.mostrarOnline,
              marcarLida: deps.marcarLida,
              presenca: deps.presenca,
              memoriaConversa: deps.memoriaConversa
            },
            {
              instancia: evento.instance,
              chaveMensagem: evento.data.key,
              telefone,
              texto,
              contaIdInicial: contaId,
              jaReservada: reservada,
              mensagensVistas: mensagensCadastroVistas
            }
          )
        );
        if (resultadoDireto.tratado) {
          res.sendStatus(resultadoDireto.statusHttp);
          return;
        }
        if (resultadoDireto.contaId && !contaId) {
          contaId = resultadoDireto.contaId;
        }
      }
      // Somente SELECT sem resultado é evidência de conta ausente.
      // Uma falha de consulta cai no catch e jamais é tratada como ausência.
      const medicos = contaId ? await deps.pool.query(
        'select id,nome_completo from medicos where conta_id=$1 order by nome_completo,id limit 21',
        [contaId]
      ) : { rows: [] };
      const profissionais = medicos.rows.map((m: { id: string; nome_completo: string | null }) => ({
        id: m.id, nome: String(m.nome_completo ?? '')
      })).filter(p => nomeProfissionalValido(p.nome));
      let estado: EstadoConversa = deps.persistirConversa && contaId ? await lerEstadoConversa(deps.pool, contaId) : {};
      if (deps.persistirConversa && contaId) {
        if (!reservada) {
          if (!await reservarMensagemConversa(deps.pool, contaId, evento.instance, evento.data.key.id)) {
            obs({ tag: 'VALIDACAO', status: 'rejeitado', titulo: 'Duplicada ignorada (idempotência)', telefone });
            res.sendStatus(200); return;
          }
          reservada = true;
        }
        if (deps.propostaEmissaoWhatsApp && deps.enviarPropostaEmissao) {
          const ref = (tipo:'mensagem'|'conversa', id?:string) => createHmac('sha256',deps.segredo)
            .update(JSON.stringify(['proposta_fiscal',tipo,evento.instance,telefone,id])).digest('hex');
          const citada = evento.data.message?.extendedTextMessage?.contextInfo?.stanzaId;
          const resposta = await deps.propostaEmissaoWhatsApp({
            contaId,texto,mensagemRef:ref('mensagem',evento.data.key.id),
            conversaRef:ref('conversa'),
            ...(citada ? {citadaRef:ref('mensagem',citada)} : {})
          },async textoProposta=>{
            const id = await deps.enviarPropostaEmissao!(telefone,textoProposta);
            return id ? ref('mensagem',id) : null;
          });
          if (resposta !== null) {
            enviado = resposta === '' || await deps.enviar(telefone,resposta);
            await finalizarMensagemConversa(deps.pool,contaId,evento.instance,evento.data.key.id,enviado);
            res.sendStatus(enviado?200:503);
            return;
          }
        }
        if (deps.autorizarEmissaoWhatsApp) {
          const respostaFiscal = await deps.autorizarEmissaoWhatsApp(contaId, texto,
            referenciaDiagnostica(deps.segredo, 'mensagem', [evento.instance, evento.data.key.id, telefone]));
          if (respostaFiscal !== null) {
            enviado = await deps.enviar(telefone, respostaFiscal);
            await finalizarMensagemConversa(deps.pool, contaId, evento.instance, evento.data.key.id, enviado);
            res.sendStatus(enviado ? 200 : 503);
            return;
          }
        }
        const agendaEscolhida = escolhaAgendaExplicita(texto);
        if (agendaEscolhida && agendaEscolhida !== estado.agendaEscolhida) {
          await salvarEstadoConversa(deps.pool, contaId, { agendaEscolhida });
          estado = await lerEstadoConversa(deps.pool, contaId);
        }
        // Reconciliar resultados REAIS da fila antiga (pré-correção)
        // somente da mesma conta/instância, sem usar texto anterior como
        // prova e sem consultar portal ou IA. Estado concluído não reabre.
        if(deps.listarTrabalhos){
          try{
            const recuperacao=await recuperarDescobertaComprovada(
              deps.pool,contaId!,evento.instance,estado);
            if(recuperacao==='RECUPERADA'||recuperacao==='RECUPERADA_ESTADO')
              estado=await lerEstadoConversa(deps.pool,contaId!);
            if(recuperacao!=='JA_COMPROVADA'&&recuperacao!=='SEM_PROVA')
              console.info('NOTO_DESCOBERTA_RECONCILIACAO',recuperacao);
          }catch{
            // Problema de banco não cria evidência. A ferramenta falha
            // fechada se a descoberta continuar ausente.
            console.warn('NOTO_DESCOBERTA_RECONCILIACAO','INISPONIVEL');
          }
        }
      }
      const chaveContexto = JSON.stringify([contaId ?? 'sem_cadastro', telefone]);
      registrarChaveTelefone(telefone, chaveContexto);
      if (deps.assinarPresenca) {
        const expiraAssinatura = assinaturaPresencaPorTelefone.get(telefone) ?? 0;
        if (expiraAssinatura <= Date.now()) {
          assinaturaPresencaPorTelefone.set(telefone, Date.now() + 240_000);
          void deps.assinarPresenca(telefone).catch(() => false);
        }
      }
      if ((presencaDigitandoAtivaPorTelefone.get(telefone) ?? 0) > Date.now()) {
        coalescedorTexto.registrarPresencaDigitando(chaveContexto, true);
      } else {
        presencaDigitandoAtivaPorTelefone.delete(telefone);
      }
      // Coalesce rajadas curtas antes de classificar tarefas e acionar triagem/blue tick.
      let chavesRecebidas: ChaveMensagemRecebida[] = [evento.data.key];
      if (tipoMidia === 'texto' && janelaCoalescenciaInicial > 0) {
        const agrupado = await coalescedorTexto.aguardar(chaveContexto, texto, evento.data.key);
        if (!agrupado.executar) {
          obs({ tag: 'VALIDACAO', status: 'aprovado', titulo: 'Mensagem agrupada na coalescência com a próxima', telefone });
          if (reservada && contaId) await finalizarMensagemConversa(deps.pool, contaId, evento.instance, evento.data.key.id, true);
          res.sendStatus(200);
          return;
        }
        texto = agrupado.textoUnificado;
        if (agrupado.metadados.length > 0) chavesRecebidas = agrupado.metadados;
      }
      // Guarda somente referência e tipo fechado, nunca o conteúdo da solicitação.
      const remetenteRef = referenciaDiagnostica(deps.segredo, 'mensagem', ['remetente', telefone]);
      const anteriores = deps.persistirConversa && contaId ?
        estado.tarefasPendentes ?? [] : tarefasEmMemoria.get(chaveContexto) ?? [];
      const pedidoTipo = classificarPedidoTarefa(texto);
      const tribemdMencionada = /\btribe(?:md)?\b/i.test(texto);
      const amplimedMencionada = /\bamplimed\b/i.test(texto);
      const agenda = tribemdMencionada !== amplimedMencionada ?
        (tribemdMencionada ? 'tribemd' : 'amplimed') : undefined;
      const profissionalId = alvoExplicito(texto, profissionais);
      let tarefasPendentes = cancelouTarefas(texto)
        ? validarTarefas(anteriores).filter(t => t.remetenteRef !== remetenteRef)
        : pedidoTipo
          ? registrarPedido(anteriores, {
              tipo: pedidoTipo, instancia: evento.instance,
              mensagemId: evento.data.key.id, remetenteRef, criadaEm: Date.now(),
              ...(profissionalId ? { profissionalId } : {}),
              ...(agenda ? { agenda } : {})
            })
          : validarTarefas(anteriores);
      // O pedido deve sobreviver ao processamento e a uma falha posterior de envio.
      if (deps.persistirConversa && contaId && (pedidoTipo || cancelouTarefas(texto))) {
        // Somente a fila de tarefas mudou: não regravar descoberta/fase
        // de um estado lido antes da conclusão concorrente do worker.
        await salvarEstadoConversa(deps.pool, contaId, { tarefasPendentes });
      } else if (!deps.persistirConversa) {
        tarefasEmMemoria.set(chaveContexto, tarefasPendentes);
      }
      obs({
        tag: 'VALIDACAO',
        status: 'aprovado',
        titulo: 'Mensagem validada e encaminhada ao agente',
        detalhe: `conta=${contaId ? contaId.slice(0, 8) : 'sem_cadastro'} | texto="${texto.slice(0, 120)}"`,
        telefone
      });

      const statusFinal = await filaTurnos.executar(chaveContexto, async aguardouAnterior => {
        try {
          if (aguardouAnterior && deps.persistirConversa && contaId) {
            estado = await lerEstadoConversa(deps.pool, contaId);
          }
          const chaveAlvoReacao = chavesRecebidas[chavesRecebidas.length - 1] ?? evento.data.key;
          let lidaMarcada = false;
          const marcarTodasLidas = async (): Promise<void> => {
            if (lidaMarcada || !deps.marcarLida) return;
            lidaMarcada = true;
            for (const chave of chavesRecebidas) {
              try { await deps.marcarLida(chave); } catch { /* Sem impacto sobre resposta. */ }
            }
          };

          const midiaResolvida = await resolverMidiaMensagemAgente({
            instancia: evento.instance,
            contaId,
            chaveMensagem: evento.data.key,
            tipoMidia,
            textoOriginal: texto,
            mimetypeHint,
            nomeArquivo: nomeArquivoMidia
          }, deps);
          if (midiaResolvida.respostaDiretaErro) {
            await marcarTodasLidas();
            enviado = await deps.enviar(telefone, midiaResolvida.respostaDiretaErro);
            if (reservada && contaId) await finalizarMensagemConversa(deps.pool, contaId, evento.instance, evento.data.key.id, enviado);
            return enviado ? 200 : 503;
          }
          texto = midiaResolvida.textoEfetivo;
          if (!texto.trim()) {
            if (reservada && contaId) await finalizarMensagemConversa(deps.pool, contaId, evento.instance, evento.data.key.id, true);
            return 204;
          }

      const urlsCertificado=new Set<string>();
      let linksCertificadoAceitos=0;
      let periodoDaMensagem=false;
      let descobertaVerificada: { agenda: AgendaEscolhida; nomes: string[] } | undefined;
      let diagnostico: DiagnosticoAgente | undefined;
      const comprovantes: ComprovanteTarefa[] = [];
      const panoramaDaMensagem: { atual?: { foco: string | null; resultado: PanoramaFiscal } } = {};
      const conferenciaDaMensagem: { atual?: ResultadoConferencia } = {};
      const vinculoDaMensagem: { atual?: {
        agenda:AgendaEscolhida;id:string;nome:string;restantes:string[]
      } } = {};
      const aoDiagnostico = (resultado: DiagnosticoAgente) => { diagnostico = resultado; };
      // Link antigo é contexto, não substitui resposta a um pedido novo.
      // O agente consulta recibo pela ferramenta se houver necessidade.
      const trabalhos=contaId&&deps.listarTrabalhos
        ? await deps.listarTrabalhos(contaId,telefone,evento.instance):[];
      if (contaId && deps.encerrarAssuntoExplicitamente && detectarEncerramentoExplicitoUsuario(texto)) {
        await deps.encerrarAssuntoExplicitamente(contaId, texto).catch(() => undefined);
      }
      const [memoriaCarregada, memoriaNucleo, agendamentosAtivos, casosOperacionais, assuntosConversa] = await Promise.all([
        contaId && deps.memoriaConversa
          ? deps.memoriaConversa.carregarContexto(contaId).catch(() => null)
          : Promise.resolve(null),
        contaId && deps.carregarMemoriaNucleo
          ? deps.carregarMemoriaNucleo(contaId).catch(() => null)
          : Promise.resolve(null),
        contaId && deps.carregarAgendamentosAtivos
          ? deps.carregarAgendamentosAtivos(contaId).catch(() => [] as AcaoAgendadaRegistro[])
          : Promise.resolve([] as AcaoAgendadaRegistro[]),
        contaId && deps.carregarCasosOperacionais
          ? deps.carregarCasosOperacionais(contaId).catch(() => [] as CasoOperacionalRegistro[])
          : Promise.resolve([] as CasoOperacionalRegistro[]),
        contaId && deps.carregarAssuntosConversa
          ? deps.carregarAssuntosConversa(contaId).catch(() => [] as AssuntoConversaRegistro[])
          : Promise.resolve([] as AssuntoConversaRegistro[])
      ]);
      const contextoTurnos = memoriaCarregada
        ? memoriaCarregada.turnosCurtoPrazo
        : [
            ...(contaId && deps.obterHistoricoExtra ? deps.obterHistoricoExtra(contaId, telefone) : []),
            ...(contextoPorConta.get(chaveContexto) ?? [])
          ].slice(-8);
      const leituraEmocional = analisarEmocaoMensagem(texto, contextoTurnos);
      const emoji = reacaoContextual(texto, {
        tipoMidia,
        seletiva: Boolean(deps.reacoesSeletivas),
        emocao: leituraEmocional.emocaoPrincipal
      });

      const sinaisErroTurno: SinalErroHarness[] = [];
      const correcaoUsuario = detectarCorrecaoExplicitaUsuario(texto);
      if (correcaoUsuario) sinaisErroTurno.push(correcaoUsuario);
      const autonomia = contaId && deps.onboardingAutonomo
        ? deps.onboardingAutonomo(contaId, telefone, evento.data.key)
        : undefined;
      const resposta = await responderAgente({
        texto, profissionais, semConta: !contaId, estadoConversa: estado,
        trabalhos,
        verificacaoAgendaPendente:tarefasPendentes.some(t=>t.tipo==='verificar_agenda'&&
          t.instancia===evento.instance&&t.remetenteRef===remetenteRef),
        painelUrl: deps.painelUrl,
        contexto: contextoTurnos,
        leituraEmocional,
        ...(memoriaNucleo ? { memoriaNucleo } : {}),
        ...(casosOperacionais.length ? { casosOperacionais } : {}),
        ...(assuntosConversa.length ? { assuntosConversa } : {}),
        ...(agendamentosAtivos.length ? { agendamentosAtivos } : {}),
        ...(midiaResolvida.comprovanteRecebidoNoTurno
          ? { comprovanteRecebidoNoTurno: midiaResolvida.comprovanteRecebidoNoTurno }
          : {}),
        ...(memoriaCarregada?.ultimaInteracaoEm
          ? { ultimaInteracaoIso: memoriaCarregada.ultimaInteracaoEm }
          : {})
      }, {
        apiKey: deps.apiKey, modeloNome: deps.modeloNome, tracesAtivos: deps.tracesAtivos,
        modeloTeste: deps.modeloTeste,controleCusto:deps.controleCusto,
        exigirControleCusto:deps.exigirControleCusto,
        consultarStatus: deps.consultarStatus, aoDiagnostico,
        aoSinalErroHarness: sinal => { sinaisErroTurno.push(sinal); },
        aoEventoObservabilidade: ev => obs({ ...ev, telefone }),
        ...(contaId ? { referenciaContaAgenda: async () => {
          // Novo acesso sempre pertence à conta. Para quem já tinha agenda
          // conectada sob médico, reutilizar a conexão antiga sem migrá-la.
          const chave = cofreIdDaConta(contaId!);
          const statusConta = await deps.consultarStatus(chave);
          if (statusConta.tribemd.salvo || statusConta.amplimed.salvo) return chave;
          const r = await deps.pool.query(
            'select id from medicos where conta_id=$1 order by criado_em,id limit 21',[contaId]);
          for (const p of r.rows) {
            const antigo = await deps.consultarStatus(p.id);
            if (antigo.tribemd.conectada || antigo.amplimed.conectada) return p.id;
          }
          return chave;
        } } : {}),
        aoComprovante: comprovante => comprovantes.push(comprovante),
        aoCertificadoSeguro:r=>{if(r.ok&&r.url)urlsCertificado.add(r.url);},
        ...(deps.descobrirProfissionais ? { descobrirProfissionais: async (medicoId: string, agenda: AgendaEscolhida) => {
          const r = await deps.descobrirProfissionais!(medicoId, agenda);
          if (r.ok && r.nomes?.length) descobertaVerificada = { agenda, nomes: r.nomes.filter(nomeProfissionalValido).slice(0,20) };
          return r;
        } } : {}),
        ...(deps.confirmarProfissionais ? {
          confirmarProfissionais: deps.confirmarProfissionais,
          ...(contaId ? {
            aoVinculo: async (fonte:AgendaEscolhida,medico:{id:string;nome:string}) => {
              // O vínculo foi persistido em medicos pela ferramenta. Este marco
              // conversacional precisa existir antes do balão e da busca.
              const feito=await registrarVinculoConversa(deps.pool,contaId!,fonte,medico);
              if(!feito.ok)return {registrado:false,pesquisa:'indisponivel' as const};
              vinculoDaMensagem.atual={
                agenda:fonte,id:medico.id,nome:medico.nome,restantes:feito.restantes
              };
              const pesquisa=deps.agendarPesquisa
                ? await deps.agendarPesquisa(contaId!,medico.id,medico.nome)
                : 'indisponivel';
              return {registrado:true,pesquisa};
            }
          }: {})
        } : {}),
        ...(deps.salvarDadosProfissionais ? { salvarDadosProfissionais: deps.salvarDadosProfissionais } : {}),
        ...(contaId&&deps.solicitarLinkRegistro?{
          solicitarLinkRegistro:(medicoId:string,acao:'solicitar'|'consultar'|'substituir'='solicitar')=>
            deps.solicitarLinkRegistro!(contaId!,medicoId,telefone,acao,evento.data.key.id)
        }:{}),
        ...(contaId&&deps.persistirConversa&&!autonomia?.consultarAgendaAtendimentos?{
          registrarPeriodoConferencia:async(profissionalId:string,inicio:string,substituirInicio?:string)=>{
            const gravado=await registrarPeriodoConferencia(deps.pool,contaId!,profissionalId,inicio,substituirInicio);
            if(gravado)periodoDaMensagem=true;
            return gravado;
          }
        }:{}),
        ...(contaId&&deps.adiarConfirmacaoRegistro?{
          adiarConfirmacaoRegistro:(medicoId:string)=>deps.adiarConfirmacaoRegistro!(contaId!,medicoId)
        }:{}),
        ...(contaId&&deps.aprovarRegistroProfissional?{
          aprovarRegistroProfissional:(medicoId:string,opcoes?:{confirmarRqe:boolean})=>
            opcoes?deps.aprovarRegistroProfissional!(contaId!,medicoId,opcoes):deps.aprovarRegistroProfissional!(contaId!,medicoId)
        }:{}),
        ...(contaId && deps.proporCorrecaoPesquisa ? {
          proporCorrecaoPesquisa:(medicoId:string,dados:{crm:string;rqe?:string})=>
            deps.proporCorrecaoPesquisa!(contaId!,medicoId,dados)
        } : {}),
        ...(contaId && deps.concluirRevisaoPesquisa ? {
          concluirRevisaoPesquisa:(medicoId:string)=>
            deps.concluirRevisaoPesquisa!(contaId!,medicoId)
        } : {}),
        ...(deps.solicitarLinkAgenda ? { solicitarLinkAgenda: (medicoId: string, agenda: AgendaEscolhida) => deps.solicitarLinkAgenda!(medicoId, agenda, telefone) } : {}),
        ...(deps.consultarEntregaLink ? { consultarEntregaLink: (ref:string,agenda:AgendaEscolhida) =>
          deps.consultarEntregaLink!(ref,agenda) } : {}),
        ...(deps.consultarProntidao ? { consultarProntidao: deps.consultarProntidao } : {}),
        ...(contaId && deps.consultarPanorama ? {
          consultarPanorama: (ids: string[]) => deps.consultarPanorama!(contaId!, ids),
          aoPanorama: (foco: string | null, resultado: ResultadoPanoramaFiscal) => {
            if (resultado.ok) panoramaDaMensagem.atual = { foco, resultado };
          }
        } : {}),
        ...(contaId && deps.solicitarTrabalho ? {
          solicitarTrabalho: (tipo, fonte, medicoId, inicioPeriodo) =>
            deps.solicitarTrabalho!({contaId:contaId!,instancia:evento.instance,
              mensagemId:evento.data.key.id,telefone,tipo,agenda:fonte,medicoId,...(inicioPeriodo?{inicioPeriodo}:{})})
        } : {}),
        ...(contaId && deps.consultarConferencia ? {
          consultarConferencia: (medicoId: string, fonte: AgendaEscolhida, inicioPeriodo?:string) =>
            deps.consultarConferencia!(contaId!,medicoId,fonte,...(inicioPeriodo?[inicioPeriodo] as const:[])),
          aoConferencia: (resultado: ResultadoConferencia) => {
            if (resultado.ok) conferenciaDaMensagem.atual=resultado;
          }
        } : {}),
        ...(autonomia ? {
          onboardingAutonomo: autonomia
        } : {})
      });

      // Envie o link antes da fala que pode orientar o usuário a abri-lo.
      const baloes = [
        ...urlsCertificado,
        ...separarBaloes(resposta).filter(balao => !urlsCertificado.has(balao))
      ];
      enviado = baloes.length > 0;
      if (baloes.length > 0) {
        await marcarTodasLidas();
        if (emoji && deps.reagir) {
          try { await deps.reagir(chaveAlvoReacao, emoji); } catch { /* Sem impacto. */ }
        }
        if (deps.presenca && !digitando) {
          digitando = true;
          manterDigitando();
        }
      }
      const enviarTodosBaloes = async () => {
        const pausaBase = deps.pausaEntreBaloesMs ?? 0;
        for (let i = 0; i < baloes.length; i++) {
          const balao = baloes[i]!;
          if (i > 0 && pausaBase > 0) {
            manterDigitando();
            const espera = Math.min(700, Math.max(250, Math.round(pausaBase * 0.5 + balao.length * 4)));
            await new Promise(r => setTimeout(r, espera));
          }
          const linkCertificado=urlsCertificado.has(balao);
          const ok = linkCertificado?await deps.enviar(telefone,balao,{linkPreview:false}):await deps.enviar(telefone,balao);
          if(ok&&linkCertificado)linksCertificadoAceitos++;
          if (!ok) { enviado = false; break; }
          if (reservada && contaId) await registrarBalaoConversa(deps.pool, contaId, evento.instance, evento.data.key.id);
        }
      };
      if (baloes.length > 0) {
        if (deps.serializarEnvio) {
          await deps.serializarEnvio(telefone, enviarTodosBaloes);
        } else {
          await enviarTodosBaloes();
        }
      }
      obs({
        tag: 'ENVIO',
        status: enviado ? 'concluido' : 'erro',
        titulo: enviado ? `Resposta enviada (${baloes.length} balão(ões))` : 'Falha ao enviar resposta no WhatsApp',
        detalhe: baloes.join(' | ').slice(0, 260),
        telefone,
        dados: { baloes: baloes.length }
      });

      if (enviado) {
        const baseEstado = descobertaVerificada ? { ...estado, descoberta: descobertaVerificada } : estado;
        const novo = evoluirEstadoConversa(baseEstado, texto, resposta, profissionais);
        if(vinculoDaMensagem.atual){
          const v=vinculoDaMensagem.atual;
          novo.profissionalConfirmadoId=v.id;
          novo.faseAgenda=v.restantes.length?'CONFIRMACAO_PENDENTE':'VINCULO_CONFIRMADO';
          novo.descoberta={agenda:v.agenda,nomes:v.restantes};
          novo.perguntaPendente=null;
          delete novo.nomeProfissionalPerguntado;
        }
        if (conferenciaDaMensagem.atual?.ok) {
          novo.ultimaConsultaFiscal = {
            escopo:'profissional', profissionalNome:conferenciaDaMensagem.atual.profissional,
            verificadaEm:new Date().toISOString()
          };
        } else if (panoramaDaMensagem.atual) {
          const { foco } = panoramaDaMensagem.atual;
          novo.ultimaConsultaFiscal = {
            escopo: foco === null ? 'conta' : 'profissional',
            ...(foco !== null ? { profissionalNome: foco } : {}),
            verificadaEm: new Date().toISOString()
          };
        }
        // Somente comprovante real da ferramenta confirma uma ação,
        // nunca a resposta livre da IA ou um status ainda indisponível.
        const concluida = diagnostico?.codigo === 'RESPOSTA' ? selecionarConclusao(
          tarefasPendentes, comprovantes, evento.instance, remetenteRef,
          novo.profissionalConfirmadoId
        ) : null;
        if (concluida) {
          try {
            const chaveOriginal = { id: concluida.mensagemId, remoteJid: evento.data.key.remoteJid, fromMe: false };
            if (await deps.reagir?.(chaveOriginal, '✅')) {
              tarefasPendentes = finalizarPedido(tarefasPendentes, concluida);
            }
          } catch { /* Falha de reação não apaga a pendência nem impede o atendimento. */ }
        } else if (!pedidoTipo && ehReacaoAcaoAtiva(emoji) && diagnostico?.codigo === 'RESPOSTA') {
          const concluiuAcao = diagnostico.ferramentas.some(f => [
            'PREFERENCIAS_SALVAS', 'MEMORIA_CONSULTADA', 'AGENDA_ATENDIMENTOS_CONSULTADOS',
            'EMISSAO_ENFILEIRADA', 'EMISSAO_PREPARADA', 'EMISSAO_CANCELADA', 'EMISSOES_CONSULTADAS', 'PAGADOR_SECUNDARIO_SALVO',
            'LINK_ACEITO_PARA_ENVIO', 'PROFISSIONAIS_ENCONTRADOS', 'DADOS_PROFISSIONAIS_SALVOS',
            'PANORAMA_FISCAL_CONSULTADO', 'CONFERENCIA_REALIZADA', 'PERIODO_REGISTRADO',
            'AGENDA_FISICA_REGISTRADA', 'PACIENTES_PDF_IMPORTADOS', 'COMPROVANTES_WHATSAPP_VERIFICADOS',
            'DADOS_PACIENTE_WHATSAPP_CONSULTADOS', 'PESQUISA_WHATSAPP_CONCLUIDA', 'PESQUISA_AGENDA_CONCLUIDA'
          ].includes(f.codigo)) || Boolean(midiaResolvida.comprovanteRecebidoNoTurno?.['ehComprovante']);
          if (concluiuAcao) {
            try { await deps.reagir?.(evento.data.key, '✅'); } catch { /* Sem impacto. */ }
          }
        }
        if (reservada && contaId) {
          // Resposta genérica NÃO é autoridade para regravar um snapshot
          // antigo de descoberta/vínculo. O worker ou a ferramenta gravam
          // o fato diretamente; saves tardios não podem desfazer o progresso.
          const delta:EstadoConversa={...novo,tarefasPendentes};
          // A revisão é persistida pela ferramenta; snapshot antigo não a desfaz.
          delete delta.agendaEscolhida; // A escolha é gravada antes das ferramentas.
          delete delta.pesquisasRegistro;
          delete delta.periodoConferencia;
          if(periodoDaMensagem||estado.perguntaPendente==='periodo')delete delta.perguntaPendente;
          if(!vinculoDaMensagem.atual){
            delete delta.profissionalConfirmadoId;
            if(!descobertaVerificada){
              delete delta.faseAgenda;
              delete delta.descoberta;
            }else{
              delta.faseAgenda='CONFIRMACAO_PENDENTE';
            }
          }
          await salvarEstadoConversa(deps.pool, contaId, delta);
        } else {
          tarefasEmMemoria.set(chaveContexto, tarefasPendentes);
        }
        // Persiste memória conversacional sanitizada (curto prazo do dia + compactação progressiva).
        if (contaId && deps.memoriaConversa) {
          await deps.memoriaConversa.registrarMensagem(contaId, 'medico', texto).catch(() => false);
          if (resposta.trim()) {
            await deps.memoriaConversa.registrarMensagem(contaId, 'noto', resposta).catch(() => false);
          }
          void deps.memoriaConversa.compactarSeNecessario(contaId).catch(() => false);
        }
        if (contaId) {
          deps.dispararSleepTime?.(contaId, sinaisErroTurno.length ? sinaisErroTurno : undefined);
          void deps.agendarFollowUpAssuntoAberto?.(contaId, telefone).catch(() => undefined);
        }
        // Mantém memória curta em RAM como fallback quando o repositório durável não estiver injetado.
        const novasTrocas = [
          ...(!contemCredencialAgenda(texto) ? [`Médico: ${texto.slice(0, 300)}`] : []),
          ...(!contemCredencialAgenda(resposta) ? [`Noto: ${resposta.slice(0, 400)}`] : [])
        ];
        if (novasTrocas.length) {
          contextoPorConta.set(chaveContexto, [...(contextoPorConta.get(chaveContexto) ?? []), ...novasTrocas].slice(-24));
          if (contextoPorConta.size > 300) {
            const primeiro = contextoPorConta.keys().next().value;
            if (primeiro) { contextoPorConta.delete(primeiro); tarefasEmMemoria.delete(primeiro); }
          }
        }
      }
      if (deps.diagnosticoAtivo && diagnostico) {
        const registro: DiagnosticoMensagem = {
          tipo: 'noto_agent_execucao', versao: 1,
          mensagemRef: referenciaDiagnostica(deps.segredo, 'mensagem', [evento.instance, evento.data.key.id, telefone]),
          respostaRef: referenciaDiagnostica(deps.segredo, 'resposta', [baloes.join('\n')]),
          ...(urlsCertificado.size?{linkCertificado:{produzidos:urlsCertificado.size,
            nosBaloes:baloes.filter(b=>urlsCertificado.has(b)).length,aceitosApi:linksCertificadoAceitos}}:{}),
          conta: contaId ? 'CADASTRADA' : 'SEM_CADASTRO', envio: enviado ? 'ENVIADO' : 'FALHOU', agente: diagnostico
        };
        try {
          if (contaId) await deps.registrarDiagnostico?.(registro, contaId);
        } catch { /* Observabilidade não bloqueia atendimento. */ }
      }
          if (reservada && contaId) await finalizarMensagemConversa(deps.pool, contaId, evento.instance, evento.data.key.id, enviado);
          return enviado ? 200 : 503;
        } finally {
          if (timerPresenca) {
            clearTimeout(timerPresenca);
            timerPresenca = undefined;
          }
          if (digitando) {
            digitando = false;
            geracaoPresenca++;
            await deps.presenca?.(telefone, 'paused').catch(() => false);
          }
        }
      });
      res.sendStatus(statusFinal);
    } catch (erroWebhook) {
      // Incerto: nenhum replay automático de balões possivelmente enviados.
      deps.aoEventoObservabilidade?.({
        traceId: `err-${evento.data.key.id.slice(-10)}`,
        tag: 'WEBHOOK',
        status: 'erro',
        titulo: 'Exceção no processamento do webhook (HTTP 503)',
        detalhe: erroWebhook instanceof Error ? erroWebhook.message : String(erroWebhook),
        telefone
      });
      if (reservada && contaId) {
        await finalizarMensagemConversa(deps.pool, contaId, evento.instance, evento.data.key.id, false).catch(() => {});
      }
      res.sendStatus(503);
    }
      },
      { resumirEntrada: () => ({ rota: req.path, evento: String(req.body?.event ?? 'mensagem') }) }
    );
    await executarNoContextoHarness({ pecaInicial: 'recepcao-webhook' }, () => executarRecepcaoWebhook());
  });
  return router;
}
