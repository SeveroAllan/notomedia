/** Uma aprovação do modelo não prova a existência de balões no cache da fonte. */
import type { EvidenciaAncora, RubricItem, ValidadorResultado } from './harness-schemas.js';
import type { RepositorioHistoricoWppCache } from '../io/repositorio-historico-wpp.js';

export function validarAncorasNaFonte(p: {
  resultado: ValidadorResultado;
  rubrica: readonly RubricItem[];
  evidencias: readonly EvidenciaAncora[];
  cacheWpp: RepositorioHistoricoWppCache;
}): ValidadorResultado {
  const recusadas = new Set<string>();
  const avaliacao = p.resultado.avaliacao_rubrica.map(a => {
    if (p.rubrica.find(r => r.id === a.rubric_id)?.evidencia_exigida !== 'ancora_whatsapp') return a;
    const ev = p.evidencias.find(e => e.id === a.evidencia_id);
    const fonte = ev ? p.cacheWpp.obter(ev.historico_cache_key) : [];
    const confirmada = ev && ev.message_ids.length > 0 && ev.message_ids.every(id => fonte.some(m => m.message_id === id));
    if (confirmada) return a;
    recusadas.add(a.rubric_id);
    return { ...a, passou: false, valido_na_fonte: false, motivo: 'Âncora ausente da fonte coletada pelo código.' };
  });
  if (!recusadas.size) return p.resultado;
  return { ...p.resultado, avaliacao_rubrica: avaliacao,
    itens_aprovados_ids: [], rubrics_aprovadas_ids: p.resultado.rubrics_aprovadas_ids.filter(id => !recusadas.has(id)),
    lacunas: [...p.resultado.lacunas, 'Não há âncora verificável na fonte para confirmar a execução.'],
    instrucao_follow_up: 'Use apenas dados coletados pelo código; sem fonte, informe o bloqueio.' };
}
