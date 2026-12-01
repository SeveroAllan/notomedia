/**
 * Agendador de seguimentos. MODO SECO por padrão: agenda e registra (estado 'disparado' com seco=true), não envia nada.
 * Envio real exige config.modo='real' E um `aoDisparar` injetado; o servidor não injeta nenhum (só com ordem do Allan).
 * Só atende threads cujo remetente está na allowlist. Um disparo por thread por ciclo.
 */
import type { CheckpointerHarness } from './checkpointer-harness.js';
import { decidirDisparo, gerarSeguimentosAutomaticos } from '../regras/disparo-seguimentos.js';
import type { PortaDecisaoSeguimento } from './porta-decisao-seguimento.js';
import type { Seguimento } from '../regras/seguimentos.js';

export interface DepsAgendadorSeguimentos {
  readonly checkpointer: CheckpointerHarness;
  readonly telefonesAllowlist: readonly string[];
  readonly agora?: () => Date;
  /** Porta de decisão dos discricionários (ponto de troca: modelo hoje, classificador dedicado depois). Ausente ou com erro = NÃO chama. */
  readonly decidirDiscricionario?: PortaDecisaoSeguimento;
  /** Operador: trata como 'real' mesmo com config seco (só vale com aoDisparar). O modelo nunca controla isso. */
  readonly forcarReal?: boolean;
  /** Só usado com config.modo === 'real'. Devolve true se o envio saiu pela porta de saída. */
  readonly aoDisparar?: (s: Seguimento, threadId: string) => Promise<boolean>;
}

export async function executarCicloSeguimentos(d: DepsAgendadorSeguimentos) {
  const agora = (d.agora ?? (() => new Date()))();
  const out = { threads: 0, secos: 0, reais: 0, adiados: 0, devolvidos: 0 };
  for (const t of d.checkpointer.listarThreads()) {
    const remetente = d.checkpointer.obterRemetenteConhecido(t.thread_id);
    if (!remetente || !d.telefonesAllowlist.includes(remetente)) continue;
    out.threads++;
    const cfg = d.checkpointer.obterConfigSeguimentos(t.thread_id);
    const semResp = d.checkpointer.obterSemRespostaSeguimentos(t.thread_id);
    const estadoTrab = d.checkpointer.obterEstadoTrabalho(t.thread_id);
    let lista: Seguimento[] = [...d.checkpointer.obterSeguimentos(t.thread_id)];
    lista = [...lista, ...gerarSeguimentosAutomaticos({
      existentes: lista, remetente, agora, cfg, novoId: () => `sg-${agora.getTime().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      pedidosSemResposta: d.checkpointer.obterPedidosSemResposta(t.thread_id),
      tarefasAguardandoResposta: estadoTrab.concluido_aguardando_resposta.map(x => ({ id: x.subtarefa_id })),
      assuntos: d.checkpointer.obterAssuntos(t.thread_id)
    })].map(s => s.estado === 'agendado' ? { ...s, sem_resposta: semResp } : s);
    const dec = decidirDisparo(lista, cfg, agora, { enviados: d.checkpointer.obterEnviosSeguimentos(t.thread_id) });
    lista = lista.map(s => dec.cancelar.includes(s.id) ? { ...s, estado: 'cancelado' as const } : s);
    let envio: string | undefined;
    if (dec.adiado) out.adiados++;
    let disparar = dec.disparar;
    if (disparar && disparar.natureza === 'discricionario') {
      const r = await (d.decidirDiscricionario?.(disparar, { agora, semResposta: semResp }) ?? Promise.resolve(null)).catch(() => null);
      if (!r || r.nota < cfg.limiar_discricionario) {
        const alvo = disparar.id;
        lista = lista.map(s => s.id === alvo ? { ...s, estado: 'devolvido_ao_planner' as const, nota: r?.nota ?? null, motivo_devolucao: r ? r.motivo.slice(0, 200) : 'porta de decisão indisponível' } : s);
        out.devolvidos++;
        disparar = null;
      } else disparar = { ...disparar, nota: r.nota };
    }
    if (disparar) {
      const dec2 = { disparar };
      const real = (cfg.modo === 'real' || d.forcarReal === true) && d.aoDisparar !== undefined;
      const ok = real ? await d.aoDisparar!(dec2.disparar, t.thread_id).catch(() => false) : true;
      if (ok) {
        lista = lista.map(s => s.id === dec2.disparar.id ? { ...s, nota: dec2.disparar.nota, estado: 'disparado' as const, disparado_em: agora.toISOString(), seco: !real } : s);
        envio = agora.toISOString();
        real ? out.reais++ : out.secos++;
      }
    }
    d.checkpointer.gravarProativo(t.thread_id, { seguimentos: lista, ...(envio ? { envio, semResposta: semResp + 1 } : {}) });
  }
  return out;
}

export function iniciarAgendadorSeguimentos(d: DepsAgendadorSeguimentos, intervaloMs = 60_000): () => void {
  const timer = setInterval(() => { void executarCicloSeguimentos(d).catch(() => undefined); }, intervaloMs);
  timer.unref();
  return () => clearInterval(timer);
}
