/**
 * Contrato leve e sem dependências para emissão de eventos de observabilidade do
 * Harness de Solicitações (webhook, validação, agente, subagentes, ferramentas,
 * jobs e envios). Permite instrumentar o núcleo sem acoplar à camada dev/HTTP.
 */

export type TagObservabilidade =
  | 'WEBHOOK'
  | 'VALIDACAO'
  | 'AGENTE'
  | 'SUBAGENTE'
  | 'FERRAMENTA'
  | 'JOB'
  | 'ENVIO'
  | 'SISTEMA';

export type StatusObservabilidade =
  | 'recebido'
  | 'aprovado'
  | 'processando'
  | 'concluido'
  | 'rejeitado'
  | 'erro';

export interface EventoObservabilidade {
  readonly traceId?: string;
  readonly tag: TagObservabilidade;
  readonly status: StatusObservabilidade;
  readonly titulo: string;
  readonly detalhe?: string;
  readonly duracaoMs?: number;
  readonly telefone?: string;
  readonly dados?: Record<string, unknown>;
}

export type PortaObservabilidade = (evento: EventoObservabilidade) => void;
