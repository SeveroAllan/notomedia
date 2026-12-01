/**
 * Decisão pura de disparo e geração automática dos gatilhos (b) tarefa pendente e (c) assunto parado. Sem relógio próprio: recebe "agora".
 */
import type { AssuntoAberto } from './assuntos-abertos.js';
import type { ConfigSeguimentos, Seguimento } from './seguimentos.js';

const min = (hhmm: string) => { const [h, m] = hhmm.split(':').map(Number); return (h ?? 0) * 60 + (m ?? 0); };

export function minutosLocais(agora: Date, fuso: string): { minutos: number; dia: string } {
  const p = new Intl.DateTimeFormat('en-CA', { timeZone: fuso, hour12: false, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
    .formatToParts(agora).reduce<Record<string, string>>((a, x) => { a[x.type] = x.value; return a; }, {});
  return { minutos: (Number(p['hour']) % 24) * 60 + Number(p['minute']), dia: `${p['year']}-${p['month']}-${p['day']}` };
}

export interface HistoricoEnvios { readonly enviados: readonly string[] } // instantes ISO de disparos (reais ou secos)

/** No máximo UM seguimento por chamada. Cancela os que já ficaram sem resposta demais. */
export function decidirDisparo(lista: readonly Seguimento[], cfg: ConfigSeguimentos, agora: Date, hist: HistoricoEnvios) {
  const cancelar = lista.filter(s => s.estado === 'agendado' && s.sem_resposta >= cfg.parar_apos_sem_resposta).map(s => s.id);
  const local = minutosLocais(agora, cfg.fuso);
  const dentroJanela = local.minutos >= min(cfg.janela_inicio) && local.minutos < min(cfg.janela_fim);
  const hoje = hist.enviados.filter(i => minutosLocais(new Date(i), cfg.fuso).dia === local.dia);
  const ultimo = hist.enviados.length ? Math.max(...hist.enviados.map(i => Date.parse(i))) : 0;
  const espacado = agora.getTime() - ultimo >= cfg.frequencia_min_minutos * 60_000;
  const vencidos = lista.filter(s => s.estado === 'agendado' && !cancelar.includes(s.id) && Date.parse(s.quando) <= agora.getTime())
    .sort((a, b) => Date.parse(a.quando) - Date.parse(b.quando));
  const motivoAdiado = !vencidos.length ? null : !dentroJanela ? 'fora_da_janela' : hoje.length >= cfg.max_por_dia ? 'teto_do_dia' : !espacado ? 'frequencia' : null;
  return { disparar: motivoAdiado || !vencidos.length ? null : vencidos[0]!, adiado: motivoAdiado, cancelar };
}

/** Gatilhos (b) e (c): cria seguimentos a vencer agora para o que ficou pendente, sem duplicar por origem_id. */
export function gerarSeguimentosAutomaticos(p: {
  existentes: readonly Seguimento[]; remetente: string; agora: Date; cfg: ConfigSeguimentos;
  pedidosSemResposta: readonly { id: string }[]; tarefasAguardandoResposta: readonly { id: string }[]; assuntos: readonly AssuntoAberto[];
  novoId: () => string;
}): Seguimento[] {
  const ja = new Set(p.existentes.filter(s => s.estado === 'agendado' || s.estado === 'devolvido_ao_planner').map(s => s.origem_id));
  const novos: Seguimento[] = [];
  const iso = p.agora.toISOString();
  const add = (gatilho: Seguimento['gatilho'], origem: string, motivo: string, natureza: Seguimento['natureza']) => {
    if (ja.has(origem)) return; ja.add(origem);
    novos.push({ id: p.novoId(), gatilho, natureza, nota: null, motivo_devolucao: null, origem_id: origem, remetente: p.remetente, quando: iso, motivo, estado: 'agendado', sem_resposta: 0, criado_em: iso, disparado_em: null, seco: false });
  };
  for (const t of p.tarefasAguardandoResposta) add('tarefa_pendente', t.id, 'voltar com o resultado da tarefa', 'obrigatorio');
  for (const r of p.pedidosSemResposta) add('tarefa_pendente', r.id, 'pedido sem resposta', 'discricionario');
  const limite = p.agora.getTime() - p.cfg.assunto_parado_horas * 3_600_000;
  for (const a of p.assuntos) if (a.estado !== 'concluido' && Date.parse(a.atualizado_em) <= limite) add('assunto_parado', a.id, 'assunto parado há tempo', 'discricionario');
  return novos;
}
