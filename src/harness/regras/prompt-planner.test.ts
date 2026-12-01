import assert from 'node:assert/strict';
import { it } from 'node:test';
import { montarPromptPlannerJson } from './prompt-planner.js';

it('entrega ao planner o escopo real das fontes, incluindo o que não existe', () => {
  const prompt = montarPromptPlannerJson({
    turno: {
      thread_id: 'th',
      tenant_id: 'tenant',
      remetente_whatsapp: '5551981936133',
      mensagens_acumuladas: [{ message_id: 'm1', timestamp: '2026-12-01T00:00:00Z', texto: 'Hoje teve muita nota?', tipo: 'texto' }],
      texto_consolidado: 'Hoje teve muita nota?'
    },
    estadoConta: { whatsapp_web_conectado: false },
    memoriaRecente: [],
    estadoTrabalho: { em_andamento: [], concluido_aguardando_resposta: [], finalizado: [] }
  });
  const entrada = JSON.parse(prompt) as {
    capacidades_runtime: {
      fontes_dominio: { modo: string; real_disponivel: boolean };
      tools_executaveis: Array<{ nome: string; fonte: string; oferecer_ao_usuario: boolean; nao_cobre: string }>;
      ofertas_ao_usuario: string[];
      limite: string;
    };
    skills_disponiveis: Array<{ id: string; descricao: string }>;
  };

  const notas = entrada.capacidades_runtime.tools_executaveis.find(t => t.nome === 'consultar_notas_paciente');
  assert.equal(entrada.capacidades_runtime.fontes_dominio.real_disponivel, false);
  assert.equal(notas?.fonte, 'simulada');
  assert.equal(notas?.oferecer_ao_usuario, false);
  assert.deepEqual(entrada.capacidades_runtime.ofertas_ao_usuario, []);
  assert.ok(notas?.nao_cobre.includes('por dia/período'));
  assert.ok(notas?.nao_cobre.includes('descobrir pacientes'));
  assert.ok(entrada.capacidades_runtime.limite.includes('Não existe fonte real de conversas ou notas'));
  assert.ok(entrada.skills_disponiveis[0]?.descricao.includes('Não é fonte real'));
});
