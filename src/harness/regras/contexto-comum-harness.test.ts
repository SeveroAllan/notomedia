import assert from 'node:assert/strict';
import { it } from 'node:test';
import { montarContextoComumHarness } from './contexto-comum-harness.js';
import { CONTEXTO_USUARIO_HOMOLOGACAO, montarContextoUsuarioParaPlanner } from './contexto-usuario.js';

const turno = {
  thread_id: 'th-comum',
  tenant_id: 'clinica-teste',
  remetente_whatsapp: '5551981936133',
  mensagens_acumuladas: [{ message_id: 'm1', timestamp: '2026-12-01T00:00:00Z', texto: 'Oi', tipo: 'texto' as const }],
  texto_consolidado: 'Oi'
};

const estadoConta = { whatsapp_web_conectado: true, modo_conexao_preferido: 'codigo' as const };
const usuario = montarContextoUsuarioParaPlanner(CONTEXTO_USUARIO_HOMOLOGACAO);
const trabalhoVazio = { em_andamento: [], concluido_aguardando_resposta: [], finalizado: [] };

it('separa contexto estável, dinâmico e memória longa ainda não integrada', () => {
  const comum = montarContextoComumHarness({
    turno,
    estadoConta,
    contextoUsuario: usuario,
    memoriaRecente: [{ papel: 'contratante', texto: 'Oi', timestamp: '2026-12-01T00:00:00Z' }],
    estadoTrabalho: trabalhoVazio,
    pendenciasSemSatisfacao: [],
    mensagensEmBuffer: [{ id: 'm2', texto: 'chegou depois' }],
    versaoContexto: 3,
    agoraIso: '2026-12-01T00:00:01Z'
  });

  assert.equal(comum.estavel.usuario_atual.remetente_whatsapp, '5551981936133');
  assert.deepEqual(comum.estavel.usuario_atual.medicos_da_conta, usuario.medicos_da_conta);
  assert.equal(JSON.stringify(comum.estavel.conta).includes('medicos_da_conta'), false);
  assert.equal(comum.estavel.conta.onboarding_5_passos.whatsapp_conectado, true);
  assert.equal(comum.estavel.tools.some(t => t.nome === 'consultar_notas_paciente' && t.fonte === 'simulada'), true);
  assert.equal(comum.estavel.tools.some(t => t.nome === 'consultar_status_nf' && !t.implementado), true);
  assert.equal(comum.estavel.skills.some(s => s.id === 'triagem-whatsapp-nf' && s.conteudo_completo_para === 'subagente'), true);
  assert.equal(comum.estavel.skills.some(s => s.id === 'onboarding' && s.consumidor === 'text_chat'), true);
  assert.deepEqual(comum.dinamico.mensagens_em_buffer, [{ id: 'm2', texto: 'chegou depois' }]);
  assert.equal(comum.frescura.versao_contexto, 3);
  assert.equal(comum.frescura.ultima_mensagem_recebida_id, 'm1');
  assert.deepEqual(comum.recuperado_sob_demanda.memoria_longo_prazo, { status: 'nao_integrada', resumo: null, fontes: [] });
});

it('mantém hash do estável quando só muda o bloco dinâmico', () => {
  const base = {
    turno,
    estadoConta,
    contextoUsuario: usuario,
    pendenciasSemSatisfacao: [],
    mensagensEmBuffer: []
  };
  const a = montarContextoComumHarness({ ...base, memoriaRecente: [], estadoTrabalho: trabalhoVazio, versaoContexto: 1, agoraIso: '2026-12-01T00:00:01Z' });
  const b = montarContextoComumHarness({
    ...base,
    memoriaRecente: [{ papel: 'noto', texto: 'Oi!', timestamp: '2026-12-01T00:00:02Z' }],
    estadoTrabalho: { ...trabalhoVazio, em_andamento: [{ subtarefa_id: 'sub-1', titulo: 'Ler', objetivo: 'Ler', permissoes: ['ler'], resumo_resultado: null }] },
    versaoContexto: 2,
    agoraIso: '2026-12-01T00:00:03Z'
  });

  assert.equal(a.frescura.hash_contexto_estavel, b.frescura.hash_contexto_estavel);
  assert.notEqual(a.frescura.versao_contexto, b.frescura.versao_contexto);
});
