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
import { ARESTAS_HARNESS, NOS_HARNESS } from './topologia-harness.js';

export interface EstadoVisualFluxo {
  readonly statusPorNo: Partial<Record<StudioNodeId, StudioNodeStatus>>;
  readonly mensagensAcumuladas?: number;
  readonly planner?: PlannerDecisao;
  readonly harness?: MontagemHarnessSnapshot;
  readonly tentativasSubagent?: number;
  readonly rubricsFechadas?: number;
  readonly totalRubrics?: number;
}

const TOPOLOGIA_BASE: Omit<StudioNode, 'status' | 'hover_popup'>[] = NOS_HARNESS.map(no => ({
  id: no.id,
  label: no.label,
  subtitulo: no.subtitulo,
  source_ids: ARESTAS_HARNESS.filter(a => a.target === no.id).map(a => a.source),
  target_ids: ARESTAS_HARNESS.filter(a => a.source === no.id).map(a => a.target)
}));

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
  if (id === 'text_chat') {
    return {
      resumo: 'Humaniza resposta imediata ou validada e envia na Evolution.',
      itens_internos: [
        { chave: 'Canal', valor: 'Evolution API Docker' },
        { chave: 'Formato', valor: 'Texto natural sem jargão' }
      ]
    };
  }
  if (id === 'porta_saida') {
    return {
      resumo: 'Modelo confere o que o text_chat escreveu (sentido, contrato, memória) antes de qualquer envio; o código só corta por índice.',
      itens_internos: [
        { chave: 'Veredito por balão', valor: 'enviar / descartar (indevido, resposta_necessaria, redundante)' },
        { chave: 'Reescrita', valor: 'Uma só, com motivos e lista avoid' },
        { chave: 'Erro da porta', valor: 'Fail-closed: nada sai' }
      ]
    };
  }
  if (id === 'silencio') {
    return {
      resumo: 'O planner decidiu não falar neste turno (responder=false). Lido e reação sim; sem fala, sem digitando, sem pedido pendente.',
      itens_internos: [{ chave: 'Quem decide', valor: 'Planner (modelo), não o código' }]
    };
  }
  if (id === 'pendente') {
    return {
      resumo: 'Pedido do usuário sem resposta comprovada: fica registrado no checkpoint, com no máximo uma retomada automática.',
      itens_internos: [{ chave: 'Retomada', valor: 'No máximo uma, durável no checkpoint' }]
    };
  }
  return {
    resumo: 'Encerramento com estado salvo no checkpointer.',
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
