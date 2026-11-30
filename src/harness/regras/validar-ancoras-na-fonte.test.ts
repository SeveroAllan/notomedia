import assert from 'node:assert/strict';
import { it } from 'node:test';
import { validarAncorasNaFonte } from './validar-ancoras-na-fonte.js';
import { RepositorioHistoricoWppCache } from '../io/repositorio-historico-wpp.js';
import { ValidadorResultadoSchema, EvidenciaAncoraSchema } from './harness-schemas.js';

it('recusa aprovação do modelo quando mensagem/cache não existem na fonte', () => {
  const resultado = ValidadorResultadoSchema.parse({ subtarefa_id: 's', confianca: 'alta',
    avaliacao_rubrica: [{ rubric_id: 'r', passou: true, valido_na_fonte: true, evidencia_id: 'e', motivo: 'ok' }],
    itens_aprovados_ids: ['item'], rubrics_aprovadas_ids: ['r'], lacunas: [], instrucao_follow_up: null });
  const cacheWpp = new RepositorioHistoricoWppCache();
  const ev = EvidenciaAncoraSchema.parse({ id: 'e', fonte: 'whatsapp_web', chat_id: 'c', contato_nome: 'Teste', data: '2026-11-30',
    horario_inicio: '10:00', horario_fim: '10:00', message_ids: ['m'], trecho_recortado: 'teste', historico_cache_key: 'inventado' });
  const rubrica = [{ id: 'r', criterio: 'fonte', obrigatorio: true, evidencia_exigida: 'ancora_whatsapp' as const, como_verificar: 'fonte' }];
  const recusado = validarAncorasNaFonte({ resultado, rubrica, evidencias: [ev], cacheWpp });
  assert.equal(recusado.avaliacao_rubrica[0]!.passou, false);
  assert.deepEqual(recusado.itens_aprovados_ids, []);
  const chave = cacheWpp.salvar('c', [{ message_id: 'm', remetente: 'clinica', data: '2026-11-30', hora: '10:00', texto: 'teste' }]);
  assert.equal(validarAncorasNaFonte({ resultado, rubrica, evidencias: [{ ...ev, historico_cache_key: chave }], cacheWpp }).avaliacao_rubrica[0]!.passou, true);
  assert.equal(validarAncorasNaFonte({ resultado, rubrica, evidencias: [{ ...ev, historico_cache_key: chave, message_ids: ['inexistente'] }], cacheWpp }).avaliacao_rubrica[0]!.passou, false);
});
