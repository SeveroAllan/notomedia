/**
 * Porta de saída no fluxo: reparo limitado a UMA tentativa, descarte total e erro
 * da porta falham fechado (nada sai; o pedido fica registrado para retomada).
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { executarHarnessFluxo } from './executar-harness-fluxo.js';
import { CheckpointerHarness } from '../io/checkpointer-harness.js';
import { criarFontesDominioEmMemoria } from '../io/repositorio-historico-wpp.js';
import type { PortaModeloJson } from '../io/cliente-nvidia-ultra.js';
import type { PromptsHarness } from '../io/carregar-prompts-harness.js';
import { PORTA_SAIDA_PROMPT } from '../regras/porta-saida-harness.js';

const PROMPTS: PromptsHarness = { plannerMd: 'planner md', validadorMd: 'v', text_chatMd: 'text_chat md', skillOnboardingMd: 's', skillTriagemWppMd: 'w' };
const TEL = '5551993904763';
const turno = (id: string) => ({
  thread_id: 'th-porta', tenant_id: 't', remetente_whatsapp: TEL,
  mensagens_acumuladas: [{ message_id: id, timestamp: '2026-11-28T15:01:00Z', texto: 'msg ' + id, tipo: 'texto' as const }],
  texto_consolidado: 'msg ' + id
});
const PLANNER = {
  analise_pedido: 'x', classificacao_assunto: 'saudacao_ou_confirmacao', modo_execucao: 'responder_direto', orientacao_resposta_direta: 'curto',
  interpretacao: { conexao: 'nenhuma' },
  entrega_text_chat: { fatos_autorizados: ['x'], ordem_semantica: ['a'], ofertas: [{ acao: 'conectar_whatsapp_web' }] },
  estrategia: 's', exige_confirmacao_humana: false, subtarefas: []
};

async function rodar(ck: CheckpointerHarness, id: string, m: PortaModeloJson) {
  const enviadas: string[] = [];
  await executarHarnessFluxo(turno(id), {
    modelo: m, checkpointer: ck, fontes: criarFontesDominioEmMemoria(), prompts: PROMPTS,
    canalEvolution: { async enviarTexto({ texto }: { texto: string }) { enviadas.push(texto); return { ok: true }; }, async enviarMidiaBase64() { return { ok: true }; } } as never
  });
  return enviadas;
}

function modeloBase(porta: (req: { userPrompt: string; schema: { parse: (d: unknown) => unknown } }, chamada: number) => { dados: unknown } | 'throw', falaReparo?: unknown): PortaModeloJson {
  let chamadasPorta = 0;
  return {
    async gerarJson(req) {
      if (req.systemPrompt === 'planner md') return { tokensEntrada: 1, tokensSaida: 1, dados: req.schema.parse(PLANNER) };
      if (req.systemPrompt === PORTA_SAIDA_PROMPT) {
        chamadasPorta += 1;
        const r = porta(req, chamadasPorta);
        if (r === 'throw') throw new Error('provedor indisponível');
        return { tokensEntrada: 1, tokensSaida: 1, dados: req.schema.parse(r.dados) };
      }
      if (JSON.parse(req.userPrompt).feedback_porta_saida) {
        return { tokensEntrada: 1, tokensSaida: 1, dados: req.schema.parse(falaReparo ?? { baloes_whatsapp: [{ texto: 'reparado', papel: 'contexto' }], aguardando_confirmacao_hitl: false, idempotency_key: 'k', ofertas_feitas: [] }) };
      }
      return { tokensEntrada: 1, tokensSaida: 1, dados: req.schema.parse({
        baloes_whatsapp: [{ texto: 'a', papel: 'contexto' }, { texto: 'b', papel: 'contexto' }],
        aguardando_confirmacao_hitl: false, idempotency_key: 'k', ofertas_feitas: ['conectar_whatsapp_web']
      }) };
    }
  };
}

describe('porta de saída no fluxo', () => {
  it('descarte parcial com reparo aprovado envia aprovados + reparado, uma única reparação', async () => {
    const ck = new CheckpointerHarness();
    const m = modeloBase((req, n) => n === 1
      ? { dados: { decisoes: [{ indice: 1, decisao: 'descartar', motivo: 'repetição' }] } }
      : { dados: { decisoes: [{ indice: 0, decisao: 'enviar', motivo: 'ok' }] } });
    const enviadas = await rodar(ck, 'p1', m);
    assert.deepEqual(enviadas, ['a', 'reparado']);
    const etapa = ck.obterOuCriar('th-porta').etapas.find(e => e.node_id === 'porta_saida');
    assert.equal(etapa?.dados_estruturados?.reparada, true);
    assert.equal(etapa?.dados_estruturados?.baloes_enviados, 2);
  });

  it('reparo que falha mantém só os aprovados originais e limpa ofertas da fala descartada', async () => {
    const ck = new CheckpointerHarness();
    const m: PortaModeloJson = { async gerarJson(req) {
      if (req.systemPrompt === 'planner md') return { tokensEntrada: 1, tokensSaida: 1, dados: req.schema.parse(PLANNER) };
      if (req.systemPrompt === PORTA_SAIDA_PROMPT) {
        return { tokensEntrada: 1, tokensSaida: 1, dados: req.schema.parse({ decisoes: [{ indice: 1, decisao: 'descartar', motivo: 'oferta fora do contrato' }] }) };
      }
      if (JSON.parse(req.userPrompt).feedback_porta_saida) throw new Error('text_chat indisponível');
      return { tokensEntrada: 1, tokensSaida: 1, dados: req.schema.parse({
        baloes_whatsapp: [{ texto: 'a', papel: 'contexto' }, { texto: 'quer conectar o whatsapp?', papel: 'contexto' }],
        aguardando_confirmacao_hitl: false, idempotency_key: 'k', ofertas_feitas: ['conectar_whatsapp_web']
      }) };
    } };
    const enviadas = await rodar(ck, 'p2', m);
    assert.deepEqual(enviadas, ['a']);
    assert.equal(ck.obterOfertas('th-porta').length, 0); // oferta morreu com o balão descartado
    assert.equal(ck.obterPedidosSemResposta('th-porta').length, 0); // houve fala parcial
  });

  it('descarte total (reparo também descartado) não envia nada e registra o pedido', async () => {
    const ck = new CheckpointerHarness();
    const m = modeloBase(() => ({ dados: { decisoes: [{ indice: 0, decisao: 'descartar', motivo: 'inventado' }, { indice: 1, decisao: 'descartar', motivo: 'inventado' }] } }));
    const enviadas = await rodar(ck, 'p3', m);
    assert.deepEqual(enviadas, []);
    assert.equal(ck.obterPedidosSemResposta('th-porta').length, 1);
  });

  it('erro da porta falha fechado: nada sai, pedido registrado, etapa com erro', async () => {
    const ck = new CheckpointerHarness();
    const m = modeloBase(() => 'throw');
    const enviadas = await rodar(ck, 'p4', m);
    assert.deepEqual(enviadas, []);
    assert.equal(ck.obterPedidosSemResposta('th-porta').length, 1);
    const etapa = ck.obterOuCriar('th-porta').etapas.find(e => e.node_id === 'porta_saida');
    assert.ok(etapa?.dados_estruturados?.erro);
    assert.equal(etapa?.dados_estruturados?.baloes_enviados, 0);
  });

  it('fala aprovada integralmente passa sem reparo', async () => {
    const ck = new CheckpointerHarness();
    const m = modeloBase(() => ({ dados: { decisoes: [{ indice: 0, decisao: 'enviar', motivo: 'ok' }, { indice: 1, decisao: 'enviar', motivo: 'ok' }] } }));
    const enviadas = await rodar(ck, 'p5', m);
    assert.deepEqual(enviadas, ['a', 'b']);
    assert.equal(ck.obterPedidosSemResposta('th-porta').length, 0);
    const etapa = ck.obterOuCriar('th-porta').etapas.find(e => e.node_id === 'porta_saida');
    assert.equal(etapa?.dados_estruturados?.reparada, false);
  });
});
