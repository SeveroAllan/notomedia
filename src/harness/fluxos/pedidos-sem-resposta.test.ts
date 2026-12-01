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

function modelo(tratados: string[]): PortaModeloJson {
  return {
    async gerarJson(req) {
      if (req.systemPrompt === 'planner md') {
        return { tokensEntrada: 1, tokensSaida: 1, dados: req.schema.parse({
          analise_pedido: 'Direto.', classificacao_assunto: 'fora_de_escopo_pessoal', modo_execucao: 'responder_direto',
          orientacao_resposta_direta: 'Curto.',
          entrega_text_chat: { fatos_autorizados: ['x'], proibido_afirmar: [], perguntas: [], valores_para_copiar: [], ordem_semantica: ['a'], acao_se_contexto_mudou: 'replanejar', pedidos_tratados: tratados },
          estrategia: 'Sem subagente.', exige_confirmacao_humana: false, subtarefas: []
        }) };
      }
      if (req.systemPrompt === PORTA_SAIDA_PROMPT) {
        const baloes = ((JSON.parse(req.userPrompt).baloes_escritos ?? []) as { indice: number }[]);
        return { tokensEntrada: 1, tokensSaida: 1, dados: req.schema.parse({ decisoes: baloes.map(b => ({ indice: b.indice, decisao: 'enviar' as const, motivo: 'ok' })) }) };
      }
      return { tokensEntrada: 1, tokensSaida: 1, dados: req.schema.parse({ baloes_whatsapp: [{ texto: 'a', papel: 'contexto' }, { texto: 'b', papel: 'contexto' }], aguardando_confirmacao_hitl: false, idempotency_key: 'k' }) };
    }
  };
}
const turno = (id: string) => ({ thread_id: 'th-p', tenant_id: 't', remetente_whatsapp: '5551993904763', mensagens_acumuladas: [{ message_id: id, timestamp: '2026-11-28T15:01:00Z', texto: 'msg ' + id, tipo: 'texto' as const }], texto_consolidado: 'msg ' + id });
const canalOk = { async enviarTexto() { return { ok: true }; } };

describe('pedidos sem resposta', () => {
  it('persiste no checkpoint e sobrevive a restart', () => {
    const arq = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'ckpt-')), 'c.json');
    const a = new CheckpointerHarness(arq);
    a.registrarPedidoSemResposta('th-p', 'm1', 'pergunta antiga');
    const b = new CheckpointerHarness(arq);
    assert.deepEqual(b.obterPedidosSemResposta('th-p').map(p => p.id), ['m1']);
  });

  it('resposta só ao assunto novo mantém o pedido pendente; ao tratar, dá baixa só dele', async () => {
    const ck = new CheckpointerHarness();
    ck.registrarPedidoSemResposta('th-p', 'm1', 'antigo 1');
    ck.registrarPedidoSemResposta('th-p', 'm2', 'antigo 2');
    await executarHarnessFluxo(turno('m3'), { modelo: modelo([]), checkpointer: ck, fontes: criarFontesDominioEmMemoria(), prompts: PROMPTS, canalEvolution: canalOk });
    assert.deepEqual(ck.obterPedidosSemResposta('th-p').map(p => p.id), ['m1', 'm2']);
    await executarHarnessFluxo(turno('m4'), { modelo: modelo(['m1', 'inexistente']), checkpointer: ck, fontes: criarFontesDominioEmMemoria(), prompts: PROMPTS, canalEvolution: canalOk });
    assert.deepEqual(ck.obterPedidosSemResposta('th-p').map(p => p.id), ['m2']);
  });

  it('envio parcial ou falho preserva os pedidos mesmo declarados tratados', async () => {
    const ck = new CheckpointerHarness();
    ck.registrarPedidoSemResposta('th-p', 'm1', 'antigo 1');
    let n = 0;
    const canalFalha = { async enviarTexto() { n += 1; return n === 1 ? { ok: true } : { ok: false }; } };
    await assert.rejects(executarHarnessFluxo(turno('m5'), { modelo: modelo(['m1']), checkpointer: ck, fontes: criarFontesDominioEmMemoria(), prompts: PROMPTS, canalEvolution: canalFalha }));
    assert.deepEqual(ck.obterPedidosSemResposta('th-p').map(p => p.id), ['m1']);
  });

  it('remetente não autorizado: bloqueia sem modelo e sem gravar o texto no checkpoint', async () => {
    const ck = new CheckpointerHarness();
    let chamadas = 0;
    const m: PortaModeloJson = { async gerarJson() { chamadas += 1; throw new Error('não deveria chamar'); } };
    const r = await executarHarnessFluxo({ ...turno('x1'), texto_consolidado: 'SEGREDO-TESTE' , mensagens_acumuladas: [{ message_id: 'x1', timestamp: '2026-11-28T15:01:00Z', texto: 'SEGREDO-TESTE', tipo: 'texto' }] }, { modelo: m, checkpointer: ck, fontes: criarFontesDominioEmMemoria(), prompts: PROMPTS, opcoesGuardrails: { telefonesAllowlist: ['5551981936133'] }, canalEvolution: canalOk });
    assert.equal(r.bloqueadoPorGuardrail, true);
    assert.equal(chamadas, 0);
    assert.equal(JSON.stringify(ck.obterOuCriar('th-p')).includes('SEGREDO-TESTE'), false);
  });
});
