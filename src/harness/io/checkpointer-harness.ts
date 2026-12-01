import { FilaFalasTextChat } from './continuidade-text-chat.js';
import { aplicarOperacoesMemoria, type FatoPessoa, type OperacaoMemoria } from '../regras/memoria-pessoa.js';
import { aplicarAjusteConfig, aplicarOperacoesSeguimentos, CONFIG_SEGUIMENTOS_PADRAO_TESTE, type ConfigSeguimentos, type OperacaoSeguimento, type Seguimento } from '../regras/seguimentos.js';
import fs from 'node:fs';
import path from 'node:path';
/**
 * Checkpointer e barramento de eventos em tempo real para o Studio. Persiste
 * snapshots por `thread_id`, histórico sequencial de decisões no painel
 * direito e interrupts de aprovação humana (HITL).
 */

import type { MensagemRecebidaRef } from './adaptador-evolution-docker.js';
import { EventEmitter } from 'node:events';
import type { EstadoVisualFluxo } from '../regras/construir-estado-studio.js';
import { construirNosStudio } from '../regras/construir-estado-studio.js';
import { CONTEXTO_USUARIO_HOMOLOGACAO, type ContextoUsuario } from '../regras/contexto-usuario.js';
import type { StudioNode, StudioPainelEtapa } from '../regras/harness-schemas.js';
import { aplicarIdentidade, type IdentidadeUsuario } from '../regras/identidade-usuario.js';
import { aplicarOperacoesAssuntos, type AssuntoAberto, type OperacaoAssunto, type ResultadoOperacoesAssuntos } from '../regras/assuntos-abertos.js';

export interface InterruptHitlPendente {
  readonly interrupt_id: string;
  readonly thread_id: string;
  readonly motivo: string;
  readonly acao_proposta: Record<string, unknown>;
  readonly status: 'pendente' | 'aprovado' | 'rejeitado';
  readonly criado_em: string;
}

export interface MensagemMemoriaRecente {
  /** Identificador estável da fala (ex.: para apontar a oferta que um aceite confirma). */
  readonly id?: string;
  readonly papel: 'contratante' | 'noto';
  readonly texto: string;
  readonly timestamp: string;
}

export interface TrabalhoThread {
  readonly subtarefa_id: string;
  readonly titulo: string;
  readonly objetivo: string;
  readonly permissoes: readonly string[];
  readonly status: 'em_execucao' | 'concluida' | 'finalizada';
  readonly resumo_resultado: string | null;
  readonly iniciado_em: string;
  cancelada?: boolean;
}

/** Visão do trabalho da conversa entregue ao Planner (sem o status, que vira o agrupamento). */
export interface ItemTrabalhoVisivel {
  readonly subtarefa_id: string;
  readonly titulo: string;
  readonly objetivo: string;
  readonly permissoes: readonly string[];
  readonly resumo_resultado: string | null;
}

export interface EstadoTrabalhoConversa {
  em_andamento: ItemTrabalhoVisivel[];
  concluido_aguardando_resposta: ItemTrabalhoVisivel[];
  finalizado: ItemTrabalhoVisivel[];
}

export interface EstadoContaThread {
  whatsapp_web_conectado: boolean;
  modo_conexao_preferido: 'qr' | 'codigo' | null;
}

export interface OfertaPendente { id: string; acao: string; origem: 'planner_text_chat'; estado: 'aberta' | 'aceita' | 'recusada' | 'substituida'; criada_em: string; atualizada_em: string }

export interface PedidoSemResposta {
  id: string;
  pedido: string;
  descartado_em: string;
  /** Retomada automática pendente (bloqueio total da porta de saída). Persistido: sobrevive a restart; consumo é at-most-once. */
  retomada_porta?: { remetente: string; tenant: string; texto: string };
}

export interface EstadoThreadStudio {
  pedidos_sem_resposta?: PedidoSemResposta[];
  ofertas_pendentes?: OfertaPendente[];
  /** Assuntos paralelos da conversa (onboarding, pedidos), mantidos pelo código a partir das operações do Planner. */
  assuntos_abertos?: AssuntoAberto[];
  identidade_usuario?: IdentidadeUsuario;
  /** Memória de longo prazo sobre a pessoa (só dados de teste nesta fase). */
  memoria_pessoa?: FatoPessoa[];
  /** Proativo: seguimentos, config por usuário, histórico de disparos e contagem sem resposta. */
  seguimentos?: Seguimento[];
  config_seguimentos?: ConfigSeguimentos;
  envios_seguimentos?: string[];
  seguimentos_sem_resposta?: number;
  remetente_conhecido?: string;
  /** Apagamento: 'solicitado' aguarda confirmação; apagar_apos é o instante em que a varredura remove a thread inteira. */
  apagamento_pendente?: boolean;
  apagar_apos?: string;
  /** Comprovante real: o sistema entregou instruções/código de pareamento neste momento. Só é gravado após envio bem-sucedido. */
  ultimo_pareamento_entregue?: { em: string; status: string };
  readonly thread_id: string;
  readonly atualizado_em: string;
  visual: EstadoVisualFluxo;
  nos: StudioNode[];
  etapas: StudioPainelEtapa[];
  interrupts: InterruptHitlPendente[];
  memoria_recente: MensagemMemoriaRecente[];
  aguardando_confirmacao_conta?: boolean;
  trabalho: TrabalhoThread[];
  contexto_usuario: ContextoUsuario;
  estado_conta: EstadoContaThread;
}

export class CheckpointerHarness {
  readonly filaFalas = new FilaFalasTextChat();
  private readonly versoesContexto = new Map<string, number>();
  versaoContexto(thread: string): number { return this.versoesContexto.get(thread) ?? 0; }
  private readonly versoesContratante = new Map<string, number>();
  /** Muda só quando chega mensagem nova do contratante (já existe um turno próprio para ela). */
  versaoContratante(thread: string): number { return this.versoesContratante.get(thread) ?? 0; }
  private contadorFalas = 0;
  cancelarTrabalhos(thread: string, ids: readonly string[]): void {
    const estado = this.obterOuCriar(thread);
    for (const t of estado.trabalho) if (ids.includes(t.subtarefa_id)) t.cancelada = true;
    this.emitir(thread, estado);
  }
  trabalhoCancelado(thread: string, id: string): boolean { return this.obterOuCriar(thread).trabalho.some(t => t.subtarefa_id === id && t.cancelada); }
  private readonly threads = new Map<string, EstadoThreadStudio>();
  private readonly emitter = new EventEmitter();

  constructor(private readonly arquivo?: string) {
    if (arquivo && fs.existsSync(arquivo)) {
      const estados = JSON.parse(fs.readFileSync(arquivo, 'utf8')) as EstadoThreadStudio[];
      for (const estado of estados) {
        // Promessas não sobrevivem ao processo. Trabalho interrompido não é conclusão.
        if (estado.trabalho.some(t => t.status !== 'finalizada')) {
          estado.memoria_recente.push({ papel: 'noto', texto: 'O trabalho foi interrompido pelo reinício, sem confirmação de conclusão. É preciso verificar antes de retomar.', timestamp: new Date().toISOString() });
          estado.trabalho = estado.trabalho.filter(t => t.status === 'finalizada');
        }
        // Migração de nome de nó, sem reescrever falas ou registros históricos.
        const antigos = estado.visual.statusPorNo as Record<string, unknown>;
        const nomeAntigo = ['sinte', 'tizador'].join('');
        if (antigos[nomeAntigo]) { antigos.text_chat = antigos[nomeAntigo]; delete antigos[nomeAntigo]; }
        estado.nos = construirNosStudio(estado.visual);
        this.threads.set(estado.thread_id, estado);
      }
    }
  }
  private salvar(): void {
    if (!this.arquivo) return;
    fs.mkdirSync(path.dirname(this.arquivo), { recursive: true });
    fs.writeFileSync(this.arquivo + '.tmp', JSON.stringify([...this.threads.values()]), { mode: 0o600 });
    fs.renameSync(this.arquivo + '.tmp', this.arquivo);
  }
  obterOuCriar(threadId: string): EstadoThreadStudio {
    const existente = this.threads.get(threadId);
    if (existente) return existente;
    const visual: EstadoVisualFluxo = { statusPorNo: {} };
    const criado: EstadoThreadStudio = {
      thread_id: threadId,
      atualizado_em: new Date().toISOString(),
      visual,
      nos: construirNosStudio(visual),
      etapas: [],
      interrupts: [],
      memoria_recente: [],
      trabalho: [],
      contexto_usuario: structuredClone(CONTEXTO_USUARIO_HOMOLOGACAO),
      estado_conta: { whatsapp_web_conectado: false, modo_conexao_preferido: null }
    };
    this.threads.set(threadId, criado);
    return criado;
  }

  atualizarEstadoConta(threadId: string, patch: Partial<EstadoContaThread>): EstadoContaThread {
    const estado = this.obterOuCriar(threadId);
    estado.estado_conta = { ...estado.estado_conta, ...patch };
    this.emitir(threadId, estado);
    return estado.estado_conta;
  }

  atualizarContextoUsuario(threadId: string, patch: Partial<ContextoUsuario>): ContextoUsuario {
    const estado = this.obterOuCriar(threadId);
    const novo = { ...estado.contexto_usuario, ...patch } as ContextoUsuario;
    novo.onboarding = { ...estado.contexto_usuario.onboarding, ...(patch.onboarding ?? {}) };
    novo.preferencias = { ...estado.contexto_usuario.preferencias, ...(patch.preferencias ?? {}) };
    novo.liberado_para_emitir = Object.values(novo.onboarding).every(Boolean);
    estado.contexto_usuario = novo;
    this.emitir(threadId, estado);
    return novo;
  }

  obterMemoriaRecente(threadId: string, limite = 8): MensagemMemoriaRecente[] {
    const estado = this.obterOuCriar(threadId);
    return estado.memoria_recente.slice(-limite);
  }

  private readonly promessasTrabalho = new Map<string, Promise<unknown>>();
  private readonly contadorTurnos = new Map<string, number>();

  proximoTurno(threadId: string): number {
    const historico = this.obterOuCriar(threadId).trabalho.map(t => Number(/^t(\d+)-/.exec(t.subtarefa_id)?.[1] ?? 0));
    const n = Math.max(this.contadorTurnos.get(threadId) ?? 0, ...historico, 0) + 1;
    this.contadorTurnos.set(threadId, n);
    return n;
  }

  registrarPromessaTrabalho(threadId: string, subtarefaId: string, promessa: Promise<unknown>): void {
    this.promessasTrabalho.set(`${threadId}|${subtarefaId}`, promessa);
  }

  obterPromessaTrabalho(threadId: string, subtarefaId: string): Promise<unknown> | undefined {
    return this.promessasTrabalho.get(`${threadId}|${subtarefaId}`);
  }

  /** Estado completo do trabalho da conversa, agrupado para o Planner. */
  obterEstadoTrabalho(threadId: string): EstadoTrabalhoConversa {
    const itens = this.obterOuCriar(threadId).trabalho;
    const proj = (t: TrabalhoThread) => ({
      subtarefa_id: t.subtarefa_id,
      titulo: t.titulo,
      objetivo: t.objetivo,
      permissoes: t.permissoes,
      resumo_resultado: t.resumo_resultado
    });
    return {
      em_andamento: itens.filter(t => t.status === 'em_execucao').map(proj),
      concluido_aguardando_resposta: itens.filter(t => t.status === 'concluida').map(proj),
      finalizado: itens.filter(t => t.status === 'finalizada').slice(-8).map(proj)
    };
  }

  /** Trabalho ainda sem resposta final ao contratante (em execução ou concluído e não entregue). */

  aguardandoConfirmacaoConta(threadId: string): boolean {
    return this.obterOuCriar(threadId).aguardando_confirmacao_conta === true;
  }

  definirAguardandoConfirmacaoConta(threadId: string, aguardando: boolean): void {
    const estado = this.obterOuCriar(threadId);
    estado.aguardando_confirmacao_conta = aguardando;
    this.emitir(threadId, estado);
  }

  private readonly mensagensEmBuffer = new Map<string, Array<{id:string;texto:string}>>();
  obterMensagensEmBuffer(thread: string) { return this.mensagensEmBuffer.get(thread) ?? []; }
  consumirMensagensEmBuffer(thread: string, ids: readonly string[]): void {
    this.mensagensEmBuffer.set(thread, this.obterMensagensEmBuffer(thread).filter(m => !ids.includes(m.id)));
  }
  private readonly recebidasNaoLidas = new Map<string, MensagemRecebidaRef[]>();

  registrarRecebida(threadId: string, ref: MensagemRecebidaRef, texto?: string): void {
    if (texto !== undefined) {
      this.mensagensEmBuffer.set(threadId, [...this.obterMensagensEmBuffer(threadId), {id:ref.id,texto}].slice(-50));
      this.versoesContexto.set(threadId, this.versaoContexto(threadId) + 1);
      this.versoesContratante.set(threadId, this.versaoContratante(threadId) + 1);
    }
    const lista = this.recebidasNaoLidas.get(threadId) ?? [];
    lista.push(ref);
    this.recebidasNaoLidas.set(threadId, lista.slice(-50));
  }

  /** Entrega e esquece as mensagens recebidas que ainda não foram marcadas como lidas. */
  retirarRecebidasNaoLidas(threadId: string): MensagemRecebidaRef[] {
    const lista = this.recebidasNaoLidas.get(threadId) ?? [];
    this.recebidasNaoLidas.delete(threadId);
    return lista;
  }

  obterTrabalhoAberto(threadId: string): TrabalhoThread[] {
    return this.obterOuCriar(threadId).trabalho.filter(t => t.status !== 'finalizada');
  }

  registrarTrabalho(threadId: string, itens: TrabalhoThread[]): void {
    const estado = this.obterOuCriar(threadId);
    estado.trabalho.push(...itens);
    this.emitir(threadId, estado);
  }

  marcarTrabalho(threadId: string, ids: readonly string[], status: 'concluida' | 'finalizada', resumoPorId: Record<string, string> = {}): void {
    const estado = this.obterOuCriar(threadId);
    estado.trabalho = estado.trabalho.map(t =>
      ids.includes(t.subtarefa_id)
        ? { ...t, status, resumo_resultado: resumoPorId[t.subtarefa_id] ?? t.resumo_resultado }
        : t
    );
    this.emitir(threadId, estado);
  }

  /** Registra oferta realmente entregue; oferta aberta anterior da mesma ação fica substituída. */
  registrarOferta(threadId: string, acao: string): OfertaPendente {
    const estado = this.obterOuCriar(threadId);
    const agora = new Date().toISOString();
    const lista = (estado.ofertas_pendentes ?? []).map(o => o.acao === acao && o.estado === 'aberta' ? { ...o, estado: 'substituida' as const, atualizada_em: agora } : o);
    const nova: OfertaPendente = { id: `of-${Date.now().toString(36)}-${lista.length + 1}`, acao, origem: 'planner_text_chat', estado: 'aberta', criada_em: agora, atualizada_em: agora };
    estado.ofertas_pendentes = [...lista, nova].slice(-10);
    this.salvar();
    return nova;
  }
  obterIdentidade(threadId: string): IdentidadeUsuario | undefined { return this.threads.get(threadId)?.identidade_usuario; }
  aplicarIdentidade(threadId: string, proposta: IdentidadeUsuario | null | undefined): IdentidadeUsuario {
    const estado = this.obterOuCriar(threadId);
    const nova = aplicarIdentidade(estado.identidade_usuario, proposta);
    if (JSON.stringify(nova) !== JSON.stringify(estado.identidade_usuario ?? null)) { estado.identidade_usuario = nova; this.salvar(); }
    return nova;
  }
  obterMemoria(threadId: string): readonly FatoPessoa[] { return this.threads.get(threadId)?.memoria_pessoa ?? []; }
  aplicarOperacoesMemoria(threadId: string, ops: readonly OperacaoMemoria[]) {
    const estado = this.obterOuCriar(threadId);
    const r = aplicarOperacoesMemoria(estado.memoria_pessoa ?? [], ops, new Date().toISOString(), () => `mp-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`);
    if (ops.length > 0) { estado.memoria_pessoa = r.lista; this.salvar(); }
    return r;
  }
  obterSeguimentos(threadId: string): readonly Seguimento[] { return this.threads.get(threadId)?.seguimentos ?? []; }
  obterConfigSeguimentos(threadId: string): ConfigSeguimentos { return this.threads.get(threadId)?.config_seguimentos ?? CONFIG_SEGUIMENTOS_PADRAO_TESTE; }
  obterEnviosSeguimentos(threadId: string): readonly string[] { return this.threads.get(threadId)?.envios_seguimentos ?? []; }
  /** Turno do usuário: guarda o remetente e zera a contagem de seguimentos sem resposta. */
  registrarTurnoUsuario(threadId: string, remetente: string): void {
    const e = this.obterOuCriar(threadId);
    if (e.remetente_conhecido !== remetente || e.seguimentos_sem_resposta) { e.remetente_conhecido = remetente; e.seguimentos_sem_resposta = 0; this.salvar(); }
  }
  aplicarProativoDoPlanner(threadId: string, remetente: string, ops: readonly OperacaoSeguimento[], ajuste: Record<string, unknown> | null | undefined): void {
    const e = this.obterOuCriar(threadId);
    if (ops.length > 0) e.seguimentos = aplicarOperacoesSeguimentos(e.seguimentos ?? [], ops, remetente, new Date().toISOString(), () => `sg-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`).lista;
    if (ajuste) e.config_seguimentos = aplicarAjusteConfig(e.config_seguimentos ?? CONFIG_SEGUIMENTOS_PADRAO_TESTE, ajuste);
    if (ops.length > 0 || ajuste) this.salvar();
  }
  /** Usado pelo agendador: grava a lista de seguimentos e o histórico de disparos. */
  gravarProativo(threadId: string, p: { seguimentos: Seguimento[]; envio?: string; semResposta?: number }): void {
    const e = this.obterOuCriar(threadId);
    e.seguimentos = p.seguimentos.slice(-20);
    if (p.envio) e.envios_seguimentos = [...(e.envios_seguimentos ?? []), p.envio].slice(-50);
    if (p.semResposta !== undefined) e.seguimentos_sem_resposta = p.semResposta;
    this.salvar();
  }
  obterSemRespostaSeguimentos(threadId: string): number { return this.threads.get(threadId)?.seguimentos_sem_resposta ?? 0; }
  /** Planner propõe; o código exige 'solicitado' antes de 'confirmado'. O apagamento acontece depois, pela varredura (dá tempo de o turno terminar). */
  aplicarPedidoApagar(threadId: string, pedido: 'nenhum' | 'solicitado' | 'confirmado', agora: Date, atrasoMs = 120_000): 'nada' | 'aguardando_confirmacao' | 'agendado' {
    const e = this.threads.get(threadId);
    if (!e || pedido === 'nenhum') return 'nada';
    if (pedido === 'solicitado') { e.apagamento_pendente = true; this.salvar(); return 'aguardando_confirmacao'; }
    if (!e.apagamento_pendente) return 'nada';
    e.apagar_apos = new Date(agora.getTime() + atrasoMs).toISOString(); e.apagamento_pendente = false; this.salvar(); return 'agendado';
  }
  /** Threads a remover: apagamento confirmado já vencido, ou retenção vencida para os telefones sujeitos a ela. */
  listarParaApagar(agora: Date, retencaoDias: number, telefonesComRetencao: readonly string[]): string[] {
    const limite = agora.getTime() - retencaoDias * 86_400_000;
    return [...this.threads.values()].filter(t =>
      (t.apagar_apos !== undefined && Date.parse(t.apagar_apos) <= agora.getTime()) ||
      (t.remetente_conhecido !== undefined && telefonesComRetencao.includes(t.remetente_conhecido) && Date.parse(t.atualizado_em) <= limite)
    ).map(t => t.thread_id);
  }
  apagarThread(threadId: string): boolean { const ok = this.threads.delete(threadId); if (ok) this.salvar(); return ok; }
  obterRemetenteConhecido(threadId: string): string | undefined { return this.threads.get(threadId)?.remetente_conhecido; }
  obterAssuntos(threadId: string): readonly AssuntoAberto[] { return this.threads.get(threadId)?.assuntos_abertos ?? []; }
  aplicarOperacoesAssuntos(threadId: string, ops: readonly OperacaoAssunto[]): ResultadoOperacoesAssuntos {
    const estado = this.obterOuCriar(threadId);
    const r = aplicarOperacoesAssuntos(estado.assuntos_abertos ?? [], ops, new Date().toISOString(), () => `as-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`);
    if (ops.length > 0) { estado.assuntos_abertos = r.lista; this.salvar(); }
    return r;
  }
  obterOfertas(threadId: string): readonly OfertaPendente[] { return this.threads.get(threadId)?.ofertas_pendentes ?? []; }
  registrarEntregaPareamento(threadId: string, status: string): void {
    const estado = this.obterOuCriar(threadId);
    estado.ultimo_pareamento_entregue = { em: new Date().toISOString(), status };
    this.salvar();
  }
  obterUltimoPareamento(threadId: string): { em: string; status: string } | undefined { return this.threads.get(threadId)?.ultimo_pareamento_entregue; }
  atualizarOferta(threadId: string, id: string, novo: OfertaPendente['estado']): void {
    const estado = this.threads.get(threadId);
    if (!estado?.ofertas_pendentes) return;
    estado.ofertas_pendentes = estado.ofertas_pendentes.map(o => o.id === id ? { ...o, estado: novo, atualizada_em: new Date().toISOString() } : o);
    this.salvar();
  }
  /** Pedido cuja fala foi descartada por mudança de contexto. Persistido no checkpoint; baixa só por ID. */
  registrarPedidoSemResposta(threadId: string, id: string, pedido: string): void {
    const estado = this.obterOuCriar(threadId);
    const lista = estado.pedidos_sem_resposta ?? [];
    if (lista.some(p => p.id === id)) return;
    estado.pedidos_sem_resposta = [...lista, { id, pedido, descartado_em: new Date().toISOString() }].slice(-10);
    this.salvar();
  }
  obterPedidosSemResposta(threadId: string): readonly PedidoSemResposta[] {
    return this.threads.get(threadId)?.pedidos_sem_resposta ?? [];
  }
  /** Marca o pedido para UMA retomada automática (dados mínimos para reconstituir o turno após restart). */
  marcarRetomadaPorta(threadId: string, pedidoId: string, dados: { remetente: string; tenant: string; texto: string }): void {
    const estado = this.threads.get(threadId);
    const lista = estado?.pedidos_sem_resposta ?? [];
    if (!lista.some(p => p.id === pedidoId)) return;
    estado!.pedidos_sem_resposta = lista.map(p => p.id === pedidoId ? { ...p, retomada_porta: dados } : p);
    this.salvar();
  }
  /** Consome a marca (at-most-once): limpa antes de rodar, para que crash no meio não reagende. */
  limparRetomadaPorta(threadId: string, pedidoId: string): void {
    const estado = this.threads.get(threadId);
    const lista = estado?.pedidos_sem_resposta ?? [];
    if (!lista.some(p => p.id === pedidoId && p.retomada_porta)) return;
    estado!.pedidos_sem_resposta = lista.map(p => {
      if (p.id !== pedidoId) return p;
      const { retomada_porta: _omit, ...resto } = p;
      return resto;
    });
    this.salvar();
  }
  /** Threads com retomada pendente (varredura de startup do servidor). */
  listarRetomadasPortaPendentes(): Array<{ thread_id: string; pedido: PedidoSemResposta }> {
    const out: Array<{ thread_id: string; pedido: PedidoSemResposta }> = [];
    for (const [thread_id, estado] of this.threads) {
      for (const pedido of estado.pedidos_sem_resposta ?? []) {
        if (pedido.retomada_porta) out.push({ thread_id, pedido });
      }
    }
    return out;
  }
  /** Dá baixa apenas nos IDs informados que existem; devolve os IDs baixados. */
  baixarPedidosSemResposta(threadId: string, ids: readonly string[]): string[] {
    const estado = this.threads.get(threadId);
    const atuais = estado?.pedidos_sem_resposta ?? [];
    const baixados = atuais.filter(p => ids.includes(p.id)).map(p => p.id);
    if (estado && baixados.length > 0) {
      estado.pedidos_sem_resposta = atuais.filter(p => !baixados.includes(p.id));
      this.salvar();
    }
    return baixados;
  }

  registrarMensagemMemoria(threadId: string, papel: 'contratante' | 'noto', texto: string): void {
    const limpo = texto.trim();
    if (!limpo) return;
    const estado = this.obterOuCriar(threadId);
    // Fala do Noto também muda o contexto: outro turno em paralelo precisa revalidar o que ia dizer.
    this.versoesContexto.set(threadId, this.versaoContexto(threadId) + 1);
    if (papel === 'contratante') this.versoesContratante.set(threadId, this.versaoContratante(threadId) + 1);
    this.contadorFalas += 1;
    estado.memoria_recente.push({ id: `${papel === 'noto' ? 'noto' : 'ctr'}-${Date.now().toString(36)}-${this.contadorFalas}`, papel, texto: limpo, timestamp: new Date().toISOString() });
    if (estado.memoria_recente.length > 20) {
      estado.memoria_recente.splice(0, estado.memoria_recente.length - 20);
    }
    this.salvar();
  }

  listarThreads(): Array<{ thread_id: string; atualizado_em: string; total_etapas: number; pendentes_hitl: number }> {
    return [...this.threads.values()].map(t => ({
      thread_id: t.thread_id,
      atualizado_em: t.atualizado_em,
      total_etapas: t.etapas.length,
      pendentes_hitl: t.interrupts.filter(i => i.status === 'pendente').length
    }));
  }

  atualizarVisual(threadId: string, patch: Partial<EstadoVisualFluxo>): EstadoThreadStudio {
    const estado = this.obterOuCriar(threadId);
    estado.visual = {
      ...estado.visual,
      ...patch,
      statusPorNo: { ...estado.visual.statusPorNo, ...(patch.statusPorNo ?? {}) }
    };
    estado.nos = construirNosStudio(estado.visual);
    this.emitir(threadId, estado);
    return estado;
  }

  registrarEtapa(threadId: string, etapa: StudioPainelEtapa): EstadoThreadStudio {
    const estado = this.obterOuCriar(threadId);
    estado.etapas.push(etapa);
    this.emitir(threadId, estado);
    return estado;
  }

  registrarInterrupt(threadId: string, interrupt: InterruptHitlPendente): void {
    const estado = this.obterOuCriar(threadId);
    estado.interrupts.push(interrupt);
    this.emitir(threadId, estado);
  }

  resolverInterrupt(threadId: string, interruptId: string, aprovado: boolean): InterruptHitlPendente | null {
    const estado = this.obterOuCriar(threadId);
    const idx = estado.interrupts.findIndex(i => i.interrupt_id === interruptId);
    if (idx < 0) return null;
    const atual = estado.interrupts[idx]!;
    const atualizado: InterruptHitlPendente = {
      ...atual,
      status: aprovado ? 'aprovado' : 'rejeitado'
    };
    estado.interrupts[idx] = atualizado;
    this.emitir(threadId, estado);
    return atualizado;
  }

  assinar(threadId: string, listener: (estado: EstadoThreadStudio) => void): () => void {
    const evento = `thread:${threadId}`;
    this.emitter.on(evento, listener);
    return () => this.emitter.off(evento, listener);
  }

  private emitir(threadId: string, estado: EstadoThreadStudio): void {
    (estado as { atualizado_em: string }).atualizado_em = new Date().toISOString();
    this.salvar();
    this.emitter.emit(`thread:${threadId}`, estado);
  }
}
