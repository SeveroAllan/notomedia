/**
 * Topologia do harness: FONTE ÚNICA de nós e arestas do fluxo real. O Studio (grafo, status por nó,
 * painel de etapas) deriva daqui; nenhum outro arquivo mantém uma lista própria de nós. Quem altera o
 * fluxo (novo passo, novo desvio) altera esta lista, e o teste `topologia-harness.test.ts` falha se o
 * código emitir um node_id que não está aqui ou se um nó daqui nunca for emitido.
 *
 * `emissao`: 'etapa' = o fluxo grava etapas com `node_id` igual ao id do nó; 'status' = o nó só recebe
 * status visual (`statusPorNo`), sem etapa própria.
 */

export const NOS_HARNESS = [
  { id: 'start', label: 'start', subtitulo: 'Buffer WhatsApp + fila por conversa', tipo: 'codigo', emissao: 'etapa', x: 20, y: 20 },
  { id: 'guardrails', label: 'guardrails', subtitulo: 'Allowlist + PII + Auth', tipo: 'codigo', emissao: 'etapa', x: 20, y: 90 },
  { id: 'planner', label: 'planner', subtitulo: 'Decide o quê: responder, silêncio, despachar', tipo: 'llm', emissao: 'etapa', x: 20, y: 160 },
  { id: 'harness', label: 'harness', subtitulo: 'Permissões + Skill', tipo: 'codigo', emissao: 'etapa', x: 20, y: 230 },
  { id: 'subagent', label: 'subagent', subtitulo: 'Executor + Evidência', tipo: 'llm', emissao: 'etapa', x: 20, y: 300 },
  { id: 'validador', label: 'validador', subtitulo: 'Auditoria Rubric', tipo: 'llm', emissao: 'etapa', x: 20, y: 370 },
  { id: 'text_chat', label: 'text_chat', subtitulo: 'Decide o como: escreve os balões', tipo: 'llm', emissao: 'etapa', x: 20, y: 440 },
  { id: 'porta_saida', label: 'porta_saida', subtitulo: 'Confere o balão antes de enviar', tipo: 'llm', emissao: 'etapa', x: 20, y: 510 },
  { id: 'end', label: 'end', subtitulo: 'Fim do turno', tipo: 'codigo', emissao: 'status', x: 20, y: 580 },
  { id: 'silencio', label: 'silencio', subtitulo: 'Planner decidiu não falar', tipo: 'estado', emissao: 'etapa', x: 250, y: 230 },
  { id: 'pendente', label: 'pendente', subtitulo: 'Pedido sem resposta (retomada limitada)', tipo: 'estado', emissao: 'status', x: 250, y: 580 }
] as const;

export type NoHarnessId = (typeof NOS_HARNESS)[number]['id'];
export type TipoNoHarness = (typeof NOS_HARNESS)[number]['tipo'];

export interface ArestaHarness {
  readonly source: NoHarnessId;
  readonly target: NoHarnessId;
  readonly tipo: 'normal' | 'retry';
  readonly descricao: string;
}

export const ARESTAS_HARNESS: readonly ArestaHarness[] = [
  { source: 'start', target: 'guardrails', tipo: 'normal', descricao: 'Turno consolidado entra no fluxo.' },
  { source: 'guardrails', target: 'planner', tipo: 'normal', descricao: 'Só remetente autorizado chega ao modelo.' },
  { source: 'planner', target: 'harness', tipo: 'normal', descricao: 'Há subtarefas a despachar.' },
  { source: 'planner', target: 'text_chat', tipo: 'normal', descricao: 'Fala imediata ou de continuidade, com o contrato do planner.' },
  { source: 'planner', target: 'silencio', tipo: 'normal', descricao: 'responder=false: sem fala, sem pedido pendente.' },
  { source: 'harness', target: 'subagent', tipo: 'normal', descricao: 'Subtarefa liberada com tools e permissões.' },
  { source: 'subagent', target: 'validador', tipo: 'normal', descricao: 'Achados com âncora vão à auditoria.' },
  { source: 'validador', target: 'subagent', tipo: 'retry', descricao: 'Rubric não fechada: nova tentativa.' },
  { source: 'validador', target: 'text_chat', tipo: 'normal', descricao: 'Só resultado aprovado pelo validador vai bruto ao text_chat, sem nova chamada ao planner. A porta_saida é a trava.' },
  { source: 'text_chat', target: 'porta_saida', tipo: 'normal', descricao: 'Balões escritos vão à conferência antes do envio.' },
  { source: 'porta_saida', target: 'text_chat', tipo: 'retry', descricao: 'Balão descartado: uma reescrita com avoid e motivos.' },
  { source: 'porta_saida', target: 'end', tipo: 'normal', descricao: 'Balões aprovados enviados (ou nenhum balão sobrou).' },
  { source: 'porta_saida', target: 'pendente', tipo: 'normal', descricao: 'Sem cobertura comprovada ou sem balão: pedido pendente e uma retomada.' }
];

export function idAresta(a: Pick<ArestaHarness, 'source' | 'target'>): string {
  return `e-${a.source}-${a.target}`;
}
