/**
 * Dados do painel "Proativo e memória" do Studio. SÓ contagens e estados: nunca texto de conversa, motivo de seguimento ou fato da memória.
 */
import type { ConfigSeguimentos, Seguimento } from './seguimentos.js';
import { TIPOS_FATO, type FatoPessoa } from './memoria-pessoa.js';
import { minutosLocais } from './disparo-seguimentos.js';

export interface EntradaPainelProativo {
  readonly thread_id: string; readonly agora: Date;
  readonly seguimentos: readonly Seguimento[]; readonly config: ConfigSeguimentos;
  readonly envios: readonly string[]; readonly semResposta: number;
  readonly memoria: readonly FatoPessoa[];
  readonly apagamento: { pendente: boolean; apagar_apos: string | null };
  readonly conta: { whatsapp_web_conectado: boolean; modo_conexao_preferido: string | null; identidade_definida: boolean };
}

const contar = <T>(l: readonly T[], f: (x: T) => string) => l.reduce<Record<string, number>>((a, x) => { const k = f(x); a[k] = (a[k] ?? 0) + 1; return a; }, {});

export function montarPainelProativo(e: EntradaPainelProativo) {
  const hoje = minutosLocais(e.agora, e.config.fuso).dia;
  return {
    thread_id: e.thread_id,
    seguimentos: {
      por_estado: contar(e.seguimentos, s => s.estado),
      por_natureza: contar(e.seguimentos, s => s.natureza),
      disparados_secos: e.seguimentos.filter(s => s.estado === 'disparado' && s.seco).length,
      disparados_reais: e.seguimentos.filter(s => s.estado === 'disparado' && !s.seco).length,
      proximo_agendado: e.seguimentos.filter(s => s.estado === 'agendado').map(s => s.quando).sort()[0] ?? null,
      devolvidos_ao_planner: e.seguimentos.filter(s => s.estado === 'devolvido_ao_planner').map(s => ({ gatilho: s.gatilho, nota: s.nota }))
    },
    config: { modo: e.config.modo, janela: `${e.config.janela_inicio}-${e.config.janela_fim}`, fuso: e.config.fuso, frequencia_min_minutos: e.config.frequencia_min_minutos, max_por_dia: e.config.max_por_dia, parar_apos_sem_resposta: e.config.parar_apos_sem_resposta, limiar_discricionario: e.config.limiar_discricionario, assunto_parado_horas: e.config.assunto_parado_horas },
    envios: { total: e.envios.length, hoje: e.envios.filter(i => minutosLocais(new Date(i), e.config.fuso).dia === hoje).length, ultimo: e.envios.at(-1) ?? null, sem_resposta: e.semResposta },
    memoria: { total: e.memoria.length, por_tipo: Object.fromEntries(TIPOS_FATO.map(t => [t, e.memoria.filter(f => f.tipo === t).length])) },
    apagamento: e.apagamento,
    onboarding: e.conta
  };
}
