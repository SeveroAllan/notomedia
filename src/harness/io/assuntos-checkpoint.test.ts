import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { CheckpointerHarness } from './checkpointer-harness.js';
import { OperacaoAssuntoSchema } from '../regras/assuntos-abertos.js';

test('assuntos abertos sobrevivem a restart e entram no contexto comum', async () => {
  const arq = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'assuntos-')), 'ck.json');
  const c1 = new CheckpointerHarness(arq);
  c1.aplicarOperacoesAssuntos('t:1', [OperacaoAssuntoSchema.parse({ op: 'abrir', tipo: 'onboarding', titulo: 'Cadastro', passo: 'criar conta', proxima_acao: 'pedir consentimento' })]);
  const c2 = new CheckpointerHarness(arq);
  const lista = c2.obterAssuntos('t:1');
  assert.equal(lista.length, 1);
  assert.equal(lista[0]!.estado, 'aberto');
  const { montarContextoComumHarness } = await import('../regras/contexto-comum-harness.js');
  const { montarChecklistCadastro } = await import('../regras/assuntos-abertos.js');
  const est = c2.obterOuCriar('t:1');
  const ctx = montarContextoComumHarness({
    turno: { thread_id: 't:1', tenant_id: 't', remetente_whatsapp: '5551', mensagens_acumuladas: [], texto_consolidado: '' },
    estadoConta: est.estado_conta, contextoUsuario: { ...est.contexto_usuario, pendencias_para_emitir: [], dados_fiscais_faltantes: [] } as never,
    memoriaRecente: [], estadoTrabalho: c2.obterEstadoTrabalho('t:1'), pendenciasSemSatisfacao: [], mensagensEmBuffer: [], versaoContexto: 0,
    assuntosAbertos: lista, checklistCadastro: montarChecklistCadastro(est.contexto_usuario, false)
  });
  assert.equal(ctx.dinamico.assuntos_abertos.length, 1);
  assert.equal(ctx.dinamico.checklist_cadastro?.coleta_de_dados_liberada, false);
});
