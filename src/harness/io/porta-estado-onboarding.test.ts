import assert from 'node:assert/strict';
import test from 'node:test';
import { criarContaEmMemoria } from './porta-conta-harness.js';
import { criarEstadoOnboardingHomologacao } from './porta-estado-onboarding.js';
import { CONTEXTO_USUARIO_HOMOLOGACAO } from '../regras/contexto-usuario.js';
import { montarChecklistCadastro } from '../regras/assuntos-abertos.js';

test('estado reflete a conta criada pelo codigo e libera a coleta', async () => {
  const conta = criarContaEmMemoria();
  const porta = criarEstadoOnboardingHomologacao({ conta, contexto: () => structuredClone(CONTEXTO_USUARIO_HOMOLOGACAO) });
  const antes = await porta.consultar({ remetente: '5551' });
  assert.equal(antes.contaContratanteExiste, false);
  assert.equal(antes.agendaConectada, 'desconhecido');
  assert.equal(montarChecklistCadastro(CONTEXTO_USUARIO_HOMOLOGACAO, antes.contaContratanteExiste, antes).coleta_de_dados_liberada, false);
  await conta.criarContaParaContratante({ telefone: '5551' });
  const depois = await porta.consultar({ remetente: '5551' });
  assert.equal(depois.contaContratanteExiste, true);
  const ck = montarChecklistCadastro(CONTEXTO_USUARIO_HOMOLOGACAO, depois.contaContratanteExiste, depois);
  assert.equal(ck.coleta_de_dados_liberada, true);
  assert.equal(ck.conta_contratante, 'criada');
});
