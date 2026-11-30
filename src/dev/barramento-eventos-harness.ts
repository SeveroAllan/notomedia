/**
 * Barramento em memória (ring buffer + pub/sub) para o Harness de Visualização
 * de Solicitações somente-desenvolvedor (`localhost`). Mantém zero dependência
 * de Express ou banco para qualquer módulo emitir eventos sem acoplamento.
 */

export type TagEventoHarness =
  | 'WEBHOOK'
  | 'VALIDACAO'
  | 'AGENTE'
  | 'SUBAGENTE'
  | 'FERRAMENTA'
  | 'JOB'
  | 'ENVIO'
  | 'SISTEMA';

export type StatusEventoHarness =
  | 'recebido'
  | 'aprovado'
  | 'processando'
  | 'concluido'
  | 'rejeitado'
  | 'erro';

export interface EntradaEventoHarness {
  readonly traceId?: string;
  readonly tag: TagEventoHarness;
  readonly status: StatusEventoHarness;
  readonly titulo: string;
  readonly detalhe?: string;
  readonly duracaoMs?: number;
  readonly telefone?: string;
  readonly dados?: Record<string, unknown>;
}

export interface EventoHarnessSolicitacao {
  readonly id: number;
  readonly em: string;
  readonly traceId: string;
  readonly tag: TagEventoHarness;
  readonly status: StatusEventoHarness;
  readonly titulo: string;
  readonly detalhe: string | null;
  readonly duracaoMs: number | null;
  readonly telefoneRef: string | null;
  readonly dados: Record<string, unknown> | null;
}

export interface FiltroEventosHarness {
  readonly tag?: TagEventoHarness | null;
  readonly status?: StatusEventoHarness | null;
  readonly traceId?: string | null;
  readonly limite?: number;
}

export type OuvinteEventoHarness = (evento: EventoHarnessSolicitacao) => void;

export interface BarramentoEventosHarness {
  emitir(entrada: EntradaEventoHarness): EventoHarnessSolicitacao;
  listar(filtro?: FiltroEventosHarness): EventoHarnessSolicitacao[];
  inscrever(ouvinte: OuvinteEventoHarness): () => void;
  limpar(): void;
}

export function mascararTelefoneHarness(telefone: string | null | undefined): string | null {
  const digitos = (telefone ?? '').replace(/\D/g, '');
  if (!digitos) return null;
  if (digitos.length <= 4) return `***${digitos}`;
  return `***${digitos.slice(-4)}`;
}

export function criarBarramentoEventosHarness(limiteBuffer = 500): BarramentoEventosHarness {
  const maxItens = Math.max(20, Math.min(2000, limiteBuffer));
  const buffer: EventoHarnessSolicitacao[] = [];
  const ouvintes = new Set<OuvinteEventoHarness>();
  let seq = 0;

  return {
    emitir(entrada) {
      seq += 1;
      const registro: EventoHarnessSolicitacao = {
        id: seq,
        em: new Date().toISOString(),
        traceId: entrada.traceId?.trim() || `sys-${seq}`,
        tag: entrada.tag,
        status: entrada.status,
        titulo: entrada.titulo.slice(0, 220),
        detalhe: entrada.detalhe ? entrada.detalhe.slice(0, 1200) : null,
        duracaoMs: typeof entrada.duracaoMs === 'number' && Number.isFinite(entrada.duracaoMs)
          ? Math.max(0, Math.round(entrada.duracaoMs))
          : null,
        telefoneRef: mascararTelefoneHarness(entrada.telefone),
        dados: entrada.dados ?? null
      };
      buffer.push(registro);
      if (buffer.length > maxItens) {
        buffer.splice(0, buffer.length - maxItens);
      }
      for (const fn of ouvintes) {
        try {
          fn(registro);
        } catch {
          // Ouvinte SSE desconectado ou falho nunca bloqueia o fluxo principal.
        }
      }
      return registro;
    },

    listar(filtro) {
      const limite = Math.max(1, Math.min(maxItens, filtro?.limite ?? 200));
      const filtrados = buffer.filter(ev => {
        if (filtro?.tag && ev.tag !== filtro.tag) return false;
        if (filtro?.status && ev.status !== filtro.status) return false;
        if (filtro?.traceId && ev.traceId !== filtro.traceId) return false;
        return true;
      });
      return filtrados.slice(-limite).reverse();
    },

    inscrever(ouvinte) {
      ouvintes.add(ouvinte);
      return () => {
        ouvintes.delete(ouvinte);
      };
    },

    limpar() {
      buffer.length = 0;
    }
  };
}
