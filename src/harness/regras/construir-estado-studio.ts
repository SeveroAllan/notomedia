/**
 * Construtor puro dos payloads visuais do Studio React Flow: mantém o grafo
 * minimalista (7 nós principais de cima para baixo) e popula os pop-ups de
 * hover com os detalhes internos de cada etapa sem poluir o canvas.
 */

import type {
  MontagemHarnessSnapshot,
  PlannerDecisao,
  StudioNode,
  StudioNodeId,
  StudioNodeStatus
} from './harness-schemas.js';

export interface EstadoVisualFluxo {
  readonly statusPorNo: Partial<Record<StudioNodeId, StudioNodeStatus>>;
  readonly mensagensAcumuladas?: number;
  readonly planner?: PlannerDecisao;
  readonly harness?: MontagemHarnessSnapshot;
  readonly tentativasSubagent?: number;
  readonly rubricsFechadas?: number;
  readonly totalRubrics?: number;
}

const TOPOLOGIA_BASE: Omit<StudioNode, 'status' | 'hover_popup'>[] = [
  { id: 'start', label: 'start', subtitulo: 'Buffer WhatsApp', source_ids: [], target_ids: ['guardrails'] },
  { id: 'guardrails', label: 'guardrails', subtitulo: 'PII + Auth', source_ids: ['start'], target_ids: ['planner'] },
  { id: 'planner', label: 'planner', subtitulo: 'Metas + Rubric', source_ids: ['guardrails'], target_ids: ['harness'] },
  { id: 'harness', label: 'harness', subtitulo: 'Permissões + Skill', source_ids: ['planner'], target_ids: ['subagent'] },
  { id: 'subagent', label: 'subagent', subtitulo: 'Executor + Evidência', source_ids: ['harness', 'validador'], target_ids: ['validador'] },
  { id: 'validador', label: 'validador', subtitulo: 'Auditoria Rubric', source_ids: ['subagent'], target_ids: ['subagent', 'sintetizador'] },
  { id: 'sintetizador', label: 'sintetizador', subtitulo: 'Resposta Evolution', source_ids: ['validador', 'planner'], target_ids: ['end'] },
  { id: 'end', label: 'end', subtitulo: 'Fim do Turno', source_ids: ['sintetizador'], target_ids: [] }
];

function montarHoverPopup(id: StudioNodeId, estado: EstadoVisualFluxo): StudioNode['hover_popup'] {
  if (id === 'start') {
    return {
      resumo: 'Recebe e acumula balões picados da Evolution antes de acordar o fluxo.',
      itens_internos: [
        { chave: 'Balões no turno', valor: String(estado.mensagensAcumuladas ?? 0) },
        { chave: 'Debounce', valor: 'Ativo por conversa' }
      ]
    };
  }
  if (id === 'guardrails') {
    return {
      resumo: 'Camada determinística: allowlist de tenant, teto de tamanho e máscara PII.',
      itens_internos: [
        { chave: 'PII Log', valor: 'CPF/CNPJ/Chaves ocultos' },
        { chave: 'Camada', valor: '100% Determinística' }
      ]
    };
  }
  if (id === 'planner') {
    const sub = estado.planner?.subtarefas[0];
    return {
      resumo: 'Separa atribuições paralelas de contexto, metas e Rubric.',
      itens_internos: [
        { chave: 'Atribuições', valor: String(estado.planner?.atribuicoes?.length ?? 0) },
        { chave: 'Subtarefas', valor: String(estado.planner?.subtarefas.length ?? 0) },
        { chave: 'Papel', valor: sub?.papel ?? 'Resposta direta' },
        { chave: 'Rubrics', valor: String(sub?.rubrica.length ?? 0) }
      ]
    };
  }
  if (id === 'harness') {
    const h = estado.harness;
    return {
      resumo: 'Monta contexto estático→volátil, carrega skill .md e aplica trava de tools.',
      itens_internos: [
        { chave: 'Memória', valor: h?.memoria_ativa.episodica ? 'Episódica + Semântica' : 'Padrão' },
        { chave: 'Skill .md', valor: h?.skill_md_carregada ?? '-' },
        { chave: 'Permissões', valor: h?.permissoes_aplicadas.join(', ') || '-' },
        { chave: 'Tools ativas', valor: h?.tools_injetadas.join(', ') || '-' },
        { chave: 'Bloqueadas', valor: h?.tools_bloqueadas.join(', ') || 'nenhuma' }
      ]
    };
  }
  if (id === 'subagent') {
    return {
      resumo: 'Executa a meta no WhatsApp Web/NF e devolve achados com âncora.',
      itens_internos: [
        { chave: 'Modelo', valor: estado.harness?.modelo_executor ?? 'NVIDIA Ultra' },
        { chave: 'Tentativas', valor: String(estado.tentativasSubagent ?? 0) }
      ]
    };
  }
  if (id === 'validador') {
    return {
      resumo: 'Modelo separado audita a Rubric na fonte real e gera follow-up se faltar algo.',
      itens_internos: [
        { chave: 'Modelo', valor: estado.harness?.modelo_validador ?? 'Modelo independente' },
        { chave: 'Rubric', valor: `${estado.rubricsFechadas ?? 0}/${estado.totalRubrics ?? 0} aprovadas` }
      ]
    };
  }
  if (id === 'sintetizador') {
    return {
      resumo: 'Humaniza resposta imediata ou validada e envia na Evolution.',
      itens_internos: [
        { chave: 'Canal', valor: 'Evolution API Docker' },
        { chave: 'Formato', valor: 'Texto natural sem jargão' }
      ]
    };
  }
  return {
    resumo: 'Encerramento do turno com estado salvo no checkpointer.',
    itens_internos: [{ chave: 'Status', valor: 'Turno concluído' }]
  };
}

export function construirNosStudio(estado: EstadoVisualFluxo): StudioNode[] {
  return TOPOLOGIA_BASE.map(no => ({
    ...no,
    status: estado.statusPorNo[no.id] ?? 'idle',
    hover_popup: montarHoverPopup(no.id, estado)
  }));
}
