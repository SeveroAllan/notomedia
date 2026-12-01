/**
 * Porta de saída no fluxo: reparo limitado a UMA tentativa, descarte total e erro
 * da porta falham fechado (nada sai; o pedido fica registrado para retomada).
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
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
  entrega_text_chat: { fatos_autorizados: ['x'], ordem_semantica: ['a'], ofertas: [{ acao: 'conectar_whatsapp_web' }], pedidos_tratados: ['old'] },
  estrategia: 's', exige_confirmacao_humana: false, subtarefas: []
};

async function rodar(ck: CheckpointerHarness, id: string, m: PortaModeloJson, retomada = false) {
  const enviadas: string[] = [];
  const res = await executarHarnessFluxo({ ...turno(id), retomada_porta: retomada || undefined }, {
    modelo: m, checkpointer: ck, fontes: criarFontesDominioEmMemoria(), prompts: PROMPTS,
    canalEvolution: { async enviarTexto({ texto }: { texto: string }) { enviadas.push(texto); return { ok: true }; }, async enviarMidiaBase64() { return { ok: true }; } } as never
  });
  return { enviadas, res };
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
      ? { dados: { decisoes: ['enviar', 'descartar'], motivos: ['ok', 'repetição'] } }
      : { dados: { decisoes: ['enviar'], motivos: ['ok'] } });
    const { enviadas } = await rodar(ck, 'p1', m);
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
        return { tokensEntrada: 1, tokensSaida: 1, dados: req.schema.parse({ decisoes: ['enviar', 'descartar'], motivos: ['ok', 'oferta fora do contrato'], naturezas: ['enviar', 'indevido'] }) };
      }
      if (JSON.parse(req.userPrompt).feedback_porta_saida) throw new Error('text_chat indisponível');
      return { tokensEntrada: 1, tokensSaida: 1, dados: req.schema.parse({
        baloes_whatsapp: [{ texto: 'a', papel: 'contexto' }, { texto: 'quer conectar o whatsapp?', papel: 'contexto' }],
        aguardando_confirmacao_hitl: false, idempotency_key: 'k', ofertas_feitas: ['conectar_whatsapp_web']
      }) };
    } };
    const { enviadas } = await rodar(ck, 'p2', m);
    assert.deepEqual(enviadas, ['a']);
    assert.equal(ck.obterOfertas('th-porta').length, 0); // oferta morreu com o balão descartado
    assert.equal(ck.obterPedidosSemResposta('th-porta').length, 0); // houve fala parcial
  });

  it('descarte total (reparo também descartado) não envia nada e registra o pedido', async () => {
    const ck = new CheckpointerHarness();
    const m = modeloBase((req) => {
      const n = (JSON.parse(req.userPrompt).baloes_escritos ?? []).length;
      return { dados: { decisoes: Array.from({ length: n }, () => 'descartar'), motivos: Array.from({ length: n }, () => 'inventado') } };
    });
    const { enviadas, res } = await rodar(ck, 'p3', m);
    assert.deepEqual(enviadas, []);
    assert.equal(ck.obterPedidosSemResposta('th-porta').length, 1);
    assert.equal(res.retomadaPorta, true); // próximo passo limitado: uma retomada automática
  });

  it('erro da porta falha fechado: nada sai, pedido registrado, etapa com erro', async () => {
    const ck = new CheckpointerHarness();
    const m = modeloBase(() => 'throw');
    const { enviadas, res } = await rodar(ck, 'p4', m);
    assert.deepEqual(enviadas, []);
    assert.equal(ck.obterPedidosSemResposta('th-porta').length, 1);
    assert.equal(res.retomadaPorta, true);
    const etapa = ck.obterOuCriar('th-porta').etapas.find(e => e.node_id === 'porta_saida');
    assert.ok(etapa?.dados_estruturados?.erro);
    assert.equal(etapa?.dados_estruturados?.baloes_enviados, 0);
  });

  it('fala aprovada integralmente passa sem reparo', async () => {
    const ck = new CheckpointerHarness();
    const m = modeloBase(() => ({ dados: { decisoes: ['enviar', 'enviar'], motivos: ['ok', 'ok'] } }));
    const { enviadas } = await rodar(ck, 'p5', m);
    assert.deepEqual(enviadas, ['a', 'b']);
    assert.equal(ck.obterPedidosSemResposta('th-porta').length, 0);
    const etapa = ck.obterOuCriar('th-porta').etapas.find(e => e.node_id === 'porta_saida');
    assert.equal(etapa?.dados_estruturados?.reparada, false);
  });
  it('decisões sem cobertura completa do snapshot são inválidas: nenhum balão aprovado por omissão', async () => {
    const ck = new CheckpointerHarness();
    const m = modeloBase(() => ({ dados: { decisoes: ['enviar'], motivos: ['ok'] } })); // falta a decisão do balão 1
    const { enviadas, res } = await rodar(ck, 'p6', m);
    assert.deepEqual(enviadas, []);
    assert.equal(ck.obterPedidosSemResposta('th-porta').length, 1);
    assert.equal(res.retomadaPorta, true);
    const etapa = ck.obterOuCriar('th-porta').etapas.find(e => e.node_id === 'porta_saida');
    assert.ok(String(etapa?.dados_estruturados?.erro).includes('Decisões inválidas'));
  });

  it('contexto mudando durante a porta invalida a fala verificada: revalida antes do envio e descarta', async () => {
    const ck = new CheckpointerHarness();
    const m: PortaModeloJson = { async gerarJson(req) {
      if (req.systemPrompt === 'planner md') return { tokensEntrada: 1, tokensSaida: 1, dados: req.schema.parse(PLANNER) };
      if (req.systemPrompt === PORTA_SAIDA_PROMPT) {
        // Simula turno irmão falando DURANTE a verificação (versão sobe sem desconto próprio).
        ck.registrarMensagemMemoria('th-porta', 'noto', 'fala do turno irmão');
        const baloes = ((JSON.parse(req.userPrompt).baloes_escritos ?? []) as { indice: number }[]);
        return { tokensEntrada: 1, tokensSaida: 1, dados: req.schema.parse({ decisoes: baloes.map(() => 'enviar' as const), motivos: [] }) };
      }
      return { tokensEntrada: 1, tokensSaida: 1, dados: req.schema.parse({
        baloes_whatsapp: [{ texto: 'a', papel: 'contexto' }, { texto: 'b', papel: 'contexto' }],
        aguardando_confirmacao_hitl: false, idempotency_key: 'k', ofertas_feitas: []
      }) };
    } };
    const { enviadas, res } = await rodar(ck, 'p7', m);
    assert.deepEqual(enviadas, []); // aprovada pela porta, mas obsoleta: não sai
    assert.equal(res.interrompidoPorContexto, true);
    assert.equal(ck.obterPedidosSemResposta('th-porta').length, 1);
  });

  it('bloqueio total com turno irmão já falando não cria pendência fantasma nem agenda retomada', async () => {
    const ck = new CheckpointerHarness();
    const m: PortaModeloJson = { async gerarJson(req) {
      if (req.systemPrompt === 'planner md') return { tokensEntrada: 1, tokensSaida: 1, dados: req.schema.parse(PLANNER) };
      if (req.systemPrompt === PORTA_SAIDA_PROMPT) {
        ck.registrarMensagemMemoria('th-porta', 'noto', 'turno irmão respondeu a mesma coisa');
        const baloes = ((JSON.parse(req.userPrompt).baloes_escritos ?? []) as { indice: number }[]);
        return { tokensEntrada: 1, tokensSaida: 1, dados: req.schema.parse({ decisoes: baloes.map(() => 'descartar' as const), motivos: baloes.map(() => 'irmão já disse') }) };
      }
      return { tokensEntrada: 1, tokensSaida: 1, dados: req.schema.parse({
        baloes_whatsapp: [{ texto: 'a', papel: 'contexto' }, { texto: 'b', papel: 'contexto' }],
        aguardando_confirmacao_hitl: false, idempotency_key: 'k', ofertas_feitas: []
      }) };
    } };
    const { enviadas, res } = await rodar(ck, 'p8', m);
    assert.deepEqual(enviadas, []);
    assert.equal(ck.obterPedidosSemResposta('th-porta').length, 0); // sem pendência fantasma
    assert.equal(res.retomadaPorta, undefined);
  });

  it('turno de retomada com bloqueio total não agenda nova retomada (sem loop)', async () => {
    const ck = new CheckpointerHarness();
    const m = modeloBase((req) => {
      const n = (JSON.parse(req.userPrompt).baloes_escritos ?? []).length;
      return { dados: { decisoes: Array.from({ length: n }, (_, i) => ({ indice: i, decisao: 'descartar', motivo: 'inventado' })) } };
    });
    const primeiro = await rodar(ck, 'p9', m);
    assert.equal(primeiro.res.retomadaPorta, true);
    const segundo = await rodar(ck, 'p9', m, true); // retomada
    assert.equal(segundo.res.retomadaPorta, undefined); // não reagenda
    assert.equal(ck.obterPedidosSemResposta('th-porta').length, 1); // dedupe por id
  });

  it('marca de retomada é durável: sobrevive a restart do checkpointer e é consumida at-most-once', async () => {
    const arq = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'ckpt-porta-')), 'c.json');
    const ck = new CheckpointerHarness(arq);
    const m = modeloBase((req) => {
      const n = (JSON.parse(req.userPrompt).baloes_escritos ?? []).length;
      return { dados: { decisoes: Array.from({ length: n }, () => 'descartar'), motivos: Array.from({ length: n }, () => 'inventado') } };
    });
    const { res } = await rodar(ck, 'p10', m);
    assert.equal(res.retomadaPorta, true);
    // "Restart": novo checkpointer sobre o mesmo arquivo enxerga a marca com os dados do turno.
    const ck2 = new CheckpointerHarness(arq);
    const pendentes = ck2.listarRetomadasPortaPendentes();
    assert.equal(pendentes.length, 1);
    assert.equal(pendentes[0].thread_id, 'th-porta');
    assert.equal(pendentes[0].pedido.id, 'p10');
    assert.deepEqual(pendentes[0].pedido.retomada_porta, { remetente: TEL, tenant: 't', texto: 'msg p10' });
    // Consumo at-most-once: limpar antes de rodar; nova "reinicialização" já não vê nada.
    ck2.limparRetomadaPorta('th-porta', 'p10');
    const ck3 = new CheckpointerHarness(arq);
    assert.equal(ck3.listarRetomadasPortaPendentes().length, 0);
    assert.equal(ck3.obterPedidosSemResposta('th-porta').length, 1); // pedido segue durável
  });

  describe('cobertura do pedido em envio parcial', () => {
    const modeloReparoFalha = (naturezas: string[]): PortaModeloJson => ({ async gerarJson(req) {
      if (req.systemPrompt === 'planner md') return { tokensEntrada: 1, tokensSaida: 1, dados: req.schema.parse(PLANNER) };
      if (req.systemPrompt === PORTA_SAIDA_PROMPT) return { tokensEntrada: 1, tokensSaida: 1, dados: req.schema.parse({ decisoes: ['enviar', 'descartar'], motivos: ['ok', 'x'], naturezas }) };
      if (JSON.parse(req.userPrompt).feedback_porta_saida) throw new Error('text_chat indisponível');
      return { tokensEntrada: 1, tokensSaida: 1, dados: req.schema.parse({ baloes_whatsapp: [{ texto: 'a', papel: 'contexto' }, { texto: 'b', papel: 'contexto' }], aguardando_confirmacao_hitl: false, idempotency_key: 'k', ofertas_feitas: [] }) };
    } });
    const comPendenciaAntiga = () => { const ck = new CheckpointerHarness(); ck.registrarPedidoSemResposta('th-porta', 'old', 'pedido antigo'); return ck; };

    it('reparo falho com resposta necessária descartada: pedido atual e antigo ficam pendentes, sem retomada automática', async () => {
      const ck = comPendenciaAntiga();
      const { enviadas, res } = await rodar(ck, 'c1', modeloReparoFalha(['enviar', 'resposta_necessaria']));
      assert.deepEqual(enviadas, ['a']);
      assert.deepEqual(ck.obterPedidosSemResposta('th-porta').map(p => p.id).sort(), ['c1', 'old']);
      assert.equal(res.coberturaIncompleta, true);
      assert.equal(res.retomadaPorta, undefined);
      assert.equal(ck.obterOuCriar('th-porta').etapas.find(e => e.node_id === 'porta_saida')?.dados_estruturados?.cobertura_incompleta_pedido_pendente, true);
    });

    it('descarte parcial só de trecho indevido: nada pendente e a baixa do pedido tratado acontece', async () => {
      const ck = comPendenciaAntiga();
      const { enviadas, res } = await rodar(ck, 'c2', modeloReparoFalha(['enviar', 'indevido']));
      assert.deepEqual(enviadas, ['a']);
      assert.equal(ck.obterPedidosSemResposta('th-porta').length, 0);
      assert.equal(res.coberturaIncompleta, undefined);
    });

    it('natureza ausente é tratada como resposta necessária (cobertura não comprovada, sem baixa)', async () => {
      const ck = comPendenciaAntiga();
      const { res } = await rodar(ck, 'c3', modeloReparoFalha([]));
      assert.equal(res.coberturaIncompleta, true);
      assert.ok(ck.obterPedidosSemResposta('th-porta').some(p => p.id === 'old'));
    });

    it('conjunto reparado e aprovado cobre o pedido: sem pendência e com baixa', async () => {
      const ck = comPendenciaAntiga();
      const m = modeloBase((req, n) => n === 1
        ? { dados: { decisoes: ['enviar', 'descartar'], motivos: ['ok', 'x'], naturezas: ['enviar', 'resposta_necessaria'] } }
        : { dados: { decisoes: ['enviar'], motivos: ['ok'], naturezas: ['enviar'] } });
      const { enviadas, res } = await rodar(ck, 'c4', m);
      assert.deepEqual(enviadas, ['a', 'reparado']);
      assert.equal(ck.obterPedidosSemResposta('th-porta').length, 0);
      assert.equal(res.coberturaIncompleta, undefined);
    });

    it('reparo que ainda deixa resposta necessária descartada: pedido pendente, sem baixa', async () => {
      const ck = comPendenciaAntiga();
      const m = modeloBase((req, n) => n === 1
        ? { dados: { decisoes: ['enviar', 'descartar'], motivos: ['ok', 'x'], naturezas: ['enviar', 'resposta_necessaria'] } }
        : { dados: { decisoes: ['descartar'], motivos: ['x'], naturezas: ['resposta_necessaria'] } });
      const { enviadas, res } = await rodar(ck, 'c5', m);
      assert.deepEqual(enviadas, ['a']);
      assert.equal(res.coberturaIncompleta, true);
      assert.deepEqual(ck.obterPedidosSemResposta('th-porta').map(p => p.id).sort(), ['c5', 'old']);
    });
  });
});
