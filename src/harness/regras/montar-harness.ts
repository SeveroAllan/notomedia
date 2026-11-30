/**
 * Montagem determinística do Harness por subtarefa. Aplica o princípio de menor
 * privilégio: filtra as ferramentas reais pelas `permissoes` concedidas pelo
 * Planner e ordena o contexto do mais estático ao mais volátil para preservar
 * o cache de prefixo do LLM.
 */

import {
  CATALOGO_TOOLS_HARNESS,
  MODELO_NVIDIA_ULTRA,
  MODELO_VALIDADOR_PADRAO,
  type DefinicaoToolHarness,
  type NivelPermissao
} from './harness-config.js';
import type {
  MontagemHarnessSnapshot,
  SubtarefaPlanejada,
  WorkflowSpecSubagent
} from './harness-schemas.js';

export interface ConfigMontagemHarness {
  readonly modeloExecutor?: string;
  readonly modeloValidador?: string;
  readonly skillMdPadrao?: string;
  readonly catalogoTools?: readonly DefinicaoToolHarness[];
}

export interface ContextoOrdenadoHarness {
  readonly systemEstatico: string;
  readonly skillDinamicaMd: string;
  readonly especificacaoToolsJson: string;
  readonly blocoMemoriaSemantica: string;
  readonly turnoDinamico: string;
}

export function filtrarToolsPorPermissao(params: {
  toolsSolicitadas: readonly string[];
  permissoesConcedidas: readonly NivelPermissao[];
  catalogo?: readonly DefinicaoToolHarness[];
}): { injetadas: DefinicaoToolHarness[]; bloqueadas: string[] } {
  const catalogo = params.catalogo ?? CATALOGO_TOOLS_HARNESS;
  const mapaCatalogo = new Map(catalogo.map(item => [item.nome, item]));
  const permitidas = new Set(params.permissoesConcedidas);
  const injetadas: DefinicaoToolHarness[] = [];
  const bloqueadas: string[] = [];

  for (const nome of params.toolsSolicitadas) {
    const def = mapaCatalogo.get(nome);
    if (!def || !permitidas.has(def.permissaoExigida)) {
      bloqueadas.push(nome);
      continue;
    }
    injetadas.push(def);
  }

  return { injetadas, bloqueadas };
}

export function montarHarnessParaSubtarefa(
  subtarefa: SubtarefaPlanejada,
  config: ConfigMontagemHarness = {}
): {
  snapshot: MontagemHarnessSnapshot;
  toolsInjetadas: DefinicaoToolHarness[];
  skillMd: string;
} {
  const { injetadas, bloqueadas } = filtrarToolsPorPermissao({
    toolsSolicitadas: subtarefa.tools_solicitadas,
    permissoesConcedidas: subtarefa.permissoes,
    catalogo: config.catalogoTools
  });

  const skillMd = config.skillMdPadrao ?? 'prompts/skills/triagem-whatsapp-nf.md';
  const toolsLiberadas = injetadas.map(t => t.nome);
  const workflowSpec: WorkflowSpecSubagent = {
    subtarefa_id: subtarefa.id,
    titulo: subtarefa.titulo,
    papel: subtarefa.papel,
    objetivo: subtarefa.objetivo,
    resultado_esperado: subtarefa.resultado_esperado,
    permissoes: [...subtarefa.permissoes],
    tools_liberadas: toolsLiberadas,
    rubrica: subtarefa.rubrica
  };
  const snapshot: MontagemHarnessSnapshot = {
    subtarefa_id: subtarefa.id,
    modelo_executor: config.modeloExecutor ?? MODELO_NVIDIA_ULTRA,
    modelo_validador: config.modeloValidador ?? MODELO_VALIDADOR_PADRAO,
    skill_md_carregada: skillMd,
    permissoes_aplicadas: [...subtarefa.permissoes],
    tools_injetadas: toolsLiberadas,
    tools_bloqueadas: bloqueadas,
    workflow_spec: workflowSpec,
    memoria_ativa: {
      episodica: true,
      semantica: true,
      rag_regras_fiscais: false
    },
    recursion_limit: subtarefa.max_tentativas,
    prefix_cache_ordenado: true
  };

  return { snapshot, toolsInjetadas: injetadas, skillMd };
}

export function formatarBriefingWorkflowSpec(spec: WorkflowSpecSubagent): string {
  return [
    `## Workflow Spec (${spec.subtarefa_id}) — ${spec.titulo}`,
    `Quem você é agora (Papel): ${spec.papel}`,
    `Objetivo: ${spec.objetivo}`,
    `Resultado esperado: ${spec.resultado_esperado}`,
    `Permissões ativas: ${spec.permissoes.join(', ')}`,
    `Ferramentas liberadas: ${spec.tools_liberadas.join(', ') || 'nenhuma'}`
  ].join('\n');
}

export function ordenarContextoEstavelParaVolatil(params: {
  systemEstatico: string;
  skillDinamicaMd: string;
  tools: readonly DefinicaoToolHarness[];
  memoriaSemantica?: string;
  turnoAtual: string;
}): ContextoOrdenadoHarness {
  return {
    systemEstatico: params.systemEstatico.trim(),
    skillDinamicaMd: params.skillDinamicaMd.trim(),
    especificacaoToolsJson: JSON.stringify(
      params.tools.map(t => ({
        nome: t.nome,
        descricao: t.descricao,
        risco: t.risco
      }))
    ),
    blocoMemoriaSemantica: (params.memoriaSemantica ?? '').trim(),
    turnoDinamico: params.turnoAtual.trim()
  };
}
