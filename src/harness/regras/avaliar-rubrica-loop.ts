/**
 * Regras puras do loop de avaliação por Rubric: decide deterministicamente
 * quando a execução está pronta, consolida commits parciais entre tentativas e
 * recorta janelas do histórico em cache (evitando falsos positivos de contexto).
 */

import { MARGEM_JANELA_HISTORICO_PADRAO } from './harness-config.js';
import type {
  AchadoNotaFiscal,
  AvaliacaoRubricItem,
  EvidenciaAncora,
  RubricItem,
  SubagentResultado,
  ValidadorResultado
} from './harness-schemas.js';

export interface MensagemHistoricoExtraida {
  readonly message_id: string;
  readonly remetente: 'paciente' | 'clinica';
  readonly data: string;
  readonly hora: string;
  readonly texto: string;
}

export interface EstadoIncrementalLoop {
  readonly achadosAprovados: Map<string, AchadoNotaFiscal>;
  readonly evidenciasAprovadas: Map<string, EvidenciaAncora>;
  readonly rubricsAprovadasIds: Set<string>;
}

export function criarEstadoIncrementalLoop(): EstadoIncrementalLoop {
  return {
    achadosAprovados: new Map(),
    evidenciasAprovadas: new Map(),
    rubricsAprovadasIds: new Set()
  };
}

export function todasRubricsObrigatoriasPassaram(
  rubrica: readonly RubricItem[],
  avaliacao: readonly AvaliacaoRubricItem[]
): boolean {
  const porId = new Map(avaliacao.map(a => [a.rubric_id, a]));
  for (const item of rubrica) {
    if (!item.obrigatorio) continue;
    const resultado = porId.get(item.id);
    if (!resultado || !resultado.passou || !resultado.valido_na_fonte) {
      return false;
    }
  }
  return true;
}

export function consolidarCommitParcial(params: {
  estado: EstadoIncrementalLoop;
  resultadoSubagent: SubagentResultado;
  resultadoValidador: ValidadorResultado;
}): {
  itensAprovadosTotal: AchadoNotaFiscal[];
  evidenciasAprovadasTotal: EvidenciaAncora[];
  rubricsAprovadasIds: string[];
} {
  const { estado, resultadoSubagent, resultadoValidador } = params;
  const idsAprovados = new Set(resultadoValidador.itens_aprovados_ids);
  const evPorId = new Map(resultadoSubagent.evidencias.map(e => [e.id, e]));

  for (const achado of resultadoSubagent.achados) {
    if (!idsAprovados.has(achado.item_id)) continue;
    estado.achadosAprovados.set(achado.item_id, achado);
    const ev = evPorId.get(achado.evidencia_id);
    if (ev) estado.evidenciasAprovadas.set(ev.id, ev);
  }

  for (const av of resultadoValidador.avaliacao_rubrica) {
    if (av.passou && av.valido_na_fonte) {
      estado.rubricsAprovadasIds.add(av.rubric_id);
    }
  }

  return {
    itensAprovadosTotal: [...estado.achadosAprovados.values()],
    evidenciasAprovadasTotal: [...estado.evidenciasAprovadas.values()],
    rubricsAprovadasIds: [...estado.rubricsAprovadasIds]
  };
}

export function recortarJanelaHistorico(params: {
  mensagens: readonly MensagemHistoricoExtraida[];
  anchorMessageIds: readonly string[];
  margemMensagens?: number;
}): {
  recorte: MensagemHistoricoExtraida[];
  houveCorteAntes: boolean;
  houveCorteDepois: boolean;
} {
  const { mensagens, anchorMessageIds } = params;
  if (mensagens.length === 0) {
    return { recorte: [], houveCorteAntes: false, houveCorteDepois: false };
  }
  const margem = params.margemMensagens ?? MARGEM_JANELA_HISTORICO_PADRAO;
  const setAnchors = new Set(anchorMessageIds);

  let menorIdx = -1;
  let maiorIdx = -1;
  mensagens.forEach((msg, idx) => {
    if (!setAnchors.has(msg.message_id)) return;
    if (menorIdx === -1) menorIdx = idx;
    maiorIdx = idx;
  });

  if (menorIdx === -1) {
    const inicio = Math.max(0, mensagens.length - (margem * 2 + 1));
    return {
      recorte: mensagens.slice(inicio),
      houveCorteAntes: inicio > 0,
      houveCorteDepois: false
    };
  }

  const inicio = Math.max(0, menorIdx - margem);
  const fim = Math.min(mensagens.length, maiorIdx + margem + 1);
  return {
    recorte: mensagens.slice(inicio, fim),
    houveCorteAntes: inicio > 0,
    houveCorteDepois: fim < mensagens.length
  };
}
