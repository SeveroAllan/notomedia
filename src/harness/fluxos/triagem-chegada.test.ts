import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { executarHarnessFluxo } from './executar-harness-fluxo.js';
import { CheckpointerHarness } from '../io/checkpointer-harness.js';
import { criarFontesDominioEmMemoria } from '../io/repositorio-historico-wpp.js';
import type { PortaModeloJson } from '../io/cliente-nvidia-ultra.js';
import type { PromptsHarness } from '../io/carregar-prompts-harness.js';

const PROMPTS: PromptsHarness = { plannerMd: 'planner md', validadorMd: 'validador md', sintetizadorMd: 'sintetizador md', skillTriagemWppMd: 'skill wpp' };
const turno = (texto: string) => ({
  thread_id: 'th-triagem', tenant_id: 'c1', remetente_whatsapp: '5551993904763',
  mensagens_acumuladas: [{ message_id: 'm1', timestamp: '2026-11-30T18:00:00Z', texto, tipo: 'texto' as const }],
  texto_consolidado: texto
});

describe('triagem na chegada', () => {
  it('responde já o que é óbvio: lido + digitando + envio, sem acionar o planner', async () => {
    const eventos: string[] = [];
    const modelo: PortaModeloJson = {
      async gerarJson(req) {
        assert.notEqual(req.systemPrompt, 'planner md', 'planner não deve rodar em pedido óbvio');
        return { tokensEntrada: 1, tokensSaida: 1, dados: req.schema.parse({ decisao: 'responder_ja', mensagem_whatsapp: 'Oi! Tudo bem?' }) };
      }
    };
    const checkpointer = new CheckpointerHarness();
    const res = await executarHarnessFluxo(turno('Oi'), {
      modelo, checkpointer, fontes: criarFontesDominioEmMemoria(), prompts: PROMPTS,
      canalEvolution: {
        async marcarComoLido({ messageIds }) { eventos.push(`lido:${messageIds.join(',')}`); },
        async sinalizarDigitando() { eventos.push('digitando'); },
        async enviarTexto({ texto }) { eventos.push(`envio:${texto}`); return { ok: true }; },
        async enviarMidiaBase64() { return { ok: true }; }
      }
    });
    assert.equal(res.ok, true);
    assert.equal(res.resposta?.mensagem_whatsapp, 'Oi! Tudo bem?');
    assert.deepEqual(eventos, ['lido:m1', 'digitando', 'envio:Oi! Tudo bem?']);
    assert.equal(checkpointer.obterOuCriar('th-triagem').nos.find(n => n.id === 'planner')?.status, 'skipped');
  });

  it('em pedido que depende do planner fica em silêncio e segue para o planner', async () => {
    const eventos: string[] = [];
    let plannerChamado = false;
    const modelo: PortaModeloJson = {
      async gerarJson(req) {
        if (req.systemPrompt === 'sintetizador md') {
          return { tokensEntrada: 1, tokensSaida: 1, dados: req.schema.parse({ decisao: 'aguardar_planner', mensagem_whatsapp: null }) };
        }
        plannerChamado = true;
        throw new Error('para o teste: basta saber que o planner foi chamado');
      }
    };
    await assert.rejects(executarHarnessFluxo(turno('Confere a nota da Ana'), {
      modelo, checkpointer: new CheckpointerHarness(), fontes: criarFontesDominioEmMemoria(), prompts: PROMPTS,
      canalEvolution: {
        async marcarComoLido() { eventos.push('lido'); },
        async sinalizarDigitando() { eventos.push('digitando'); },
        async enviarTexto() { eventos.push('envio'); return { ok: true }; },
        async enviarMidiaBase64() { return { ok: true }; }
      }
    }));
    assert.equal(plannerChamado, true);
    assert.deepEqual(eventos, []);
  });
});
