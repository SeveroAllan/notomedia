/**
 * Silêncio decidido pelo planner (julgamento do modelo) e veredito 'redundante' da porta de saída
 * com lista avoid na reescrita. Modelos são stubs: provam o encanamento, não a qualidade semântica.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { executarHarnessFluxo } from './executar-harness-fluxo.js';
import { CheckpointerHarness } from '../io/checkpointer-harness.js';
import { criarFontesDominioEmMemoria } from '../io/repositorio-historico-wpp.js';
import type { PortaModeloJson } from '../io/cliente-nvidia-ultra.js';
import type { PromptsHarness } from '../io/carregar-prompts-harness.js';
import { PORTA_SAIDA_PROMPT } from '../regras/porta-saida-harness.js';
import { PlannerDecisaoSchema } from '../regras/harness-schemas.js';

const PROMPTS: PromptsHarness = { plannerMd: 'planner md', validadorMd: 'v', text_chatMd: 'text_chat md', skillOnboardingMd: 's', skillTriagemWppMd: 'w' };
const TEL = '5551993904763';
const THREAD = 'th-sil';
const turno = (id: string) => ({
  thread_id: THREAD, tenant_id: 't', remetente_whatsapp: TEL,
  mensagens_acumuladas: [{ message_id: id, timestamp: '2026-11-28T15:01:00Z', texto: 'ok', tipo: 'texto' as const, remote_jid: TEL + '@s.whatsapp.net' }],
  texto_consolidado: 'ok'
});
const PLANNER = {
  analise_pedido: 'x', classificacao_assunto: 'saudacao_ou_confirmacao', modo_execucao: 'responder_direto', orientacao_resposta_direta: 'curto',
  interpretacao: { conexao: 'nenhuma', reacao: 'olhos' },
  entrega_text_chat: { fatos_autorizados: ['x'], ordem_semantica: ['a'] },
  estrategia: 's', exige_confirmacao_humana: false, subtarefas: []
};

async function rodar(ck: CheckpointerHarness, id: string, m: PortaModeloJson) {
  const enviadas: string[] = [];
  const lidos: string[] = [];
  const reacoes: string[] = [];
  let digitando = 0;
  const res = await executarHarnessFluxo(turno(id), {
    modelo: m, checkpointer: ck, fontes: criarFontesDominioEmMemoria(), prompts: PROMPTS,
    canalEvolution: {
      async enviarTexto({ texto }: { texto: string }) { enviadas.push(texto); return { ok: true }; },
      async enviarMidiaBase64() { return { ok: true }; },
      async marcarComoLido() { lidos.push('lido'); },
      async reagir({ emoji }: { emoji: string }) { reacoes.push(emoji); },
      async sinalizarDigitando() { digitando += 1; }
    } as never
  });
  return { enviadas, lidos, reacoes, digitando: () => digitando, res };
}

function modelo(planner: Record<string, unknown>, porta: (req: { userPrompt: string }, n: number) => unknown, contagem: { textChat: number; reparos: unknown[] }): PortaModeloJson {
  let n = 0;
  return {
    async gerarJson(req) {
      if (req.systemPrompt === 'planner md') return { tokensEntrada: 1, tokensSaida: 1, dados: req.schema.parse(planner) };
      if (req.systemPrompt === PORTA_SAIDA_PROMPT) { n += 1; return { tokensEntrada: 1, tokensSaida: 1, dados: req.schema.parse(porta(req, n)) }; }
      const payload = JSON.parse(req.userPrompt);
      if (payload.feedback_porta_saida) {
        contagem.reparos.push(payload.feedback_porta_saida);
        return { tokensEntrada: 1, tokensSaida: 1, dados: req.schema.parse({ baloes_whatsapp: [{ texto: 'reparado', papel: 'contexto' }], aguardando_confirmacao_hitl: false, idempotency_key: 'k', ofertas_feitas: [] }) };
      }
      contagem.textChat += 1;
      return { tokensEntrada: 1, tokensSaida: 1, dados: req.schema.parse({
        baloes_whatsapp: [{ texto: 'a', papel: 'contexto' }, { texto: 'b', papel: 'contexto' }],
        aguardando_confirmacao_hitl: false, idempotency_key: 'k', ofertas_feitas: []
      }) };
    }
  };
}

describe('planner: silêncio (responder=false)', () => {
  it('schema: ausente ou nulo = responder; false explícito é aceito', () => {
    const base = { analise_pedido: 'x', estrategia: 's', exige_confirmacao_humana: false, subtarefas: [] };
    assert.equal(PlannerDecisaoSchema.parse(base).responder, true);
    assert.equal(PlannerDecisaoSchema.parse({ ...base, responder: null }).responder, true);
    assert.equal(PlannerDecisaoSchema.parse({ ...base, responder: 'false', motivo_silencio: 'só acuse' }).responder, false);
  });

  it('planner decide silêncio: nada é enviado, text_chat nem porta rodam, sem digitando e sem pedido pendente; lido e reação saem', async () => {
    const ck = new CheckpointerHarness();
    const c = { textChat: 0, reparos: [] as unknown[] };
    const m = modelo({ ...PLANNER, responder: false, motivo_silencio: 'acuse de recebimento sem pendência' }, () => { throw new Error('porta não deveria rodar'); }, c);
    const { enviadas, lidos, reacoes, digitando, res } = await rodar(ck, 's1', m);
    assert.deepEqual(enviadas, []);
    assert.equal(c.textChat, 0);
    assert.equal(digitando(), 0);
    assert.equal(lidos.length, 1);
    assert.deepEqual(reacoes, ['👀']);
    assert.equal(ck.obterPedidosSemResposta(THREAD).length, 0);
    assert.equal(res.ok, true);
    const etapa = ck.obterOuCriar(THREAD).etapas.find(e => String(e.titulo).startsWith('Silêncio decidido pelo planner'));
    assert.equal(etapa?.dados_estruturados?.responder, false);
  });

  it('silêncio não vale com confirmação de conta pendente: o turno responde normalmente', async () => {
    const ck = new CheckpointerHarness();
    ck.definirAguardandoConfirmacaoConta(THREAD, true);
    const c = { textChat: 0, reparos: [] as unknown[] };
    const m = modelo({ ...PLANNER, responder: false }, () => ({ decisoes: ['enviar', 'enviar'], motivos: ['', ''] }), c);
    const { enviadas } = await rodar(ck, 's2', m);
    assert.equal(c.textChat >= 1, true);
    assert.deepEqual(enviadas, ['a', 'b']);
  });

  it('padrão (responder ausente) responde como antes', async () => {
    const ck = new CheckpointerHarness();
    const c = { textChat: 0, reparos: [] as unknown[] };
    const m = modelo(PLANNER, () => ({ decisoes: ['enviar', 'enviar'], motivos: ['', ''] }), c);
    const { enviadas } = await rodar(ck, 's3', m);
    assert.deepEqual(enviadas, ['a', 'b']);
  });
});

describe('porta de saída: veredito redundante e avoid', () => {
  it('descarte só redundante com outro balão aprovado: sem reescrita, envia o aprovado, sem pendência', async () => {
    const ck = new CheckpointerHarness();
    const c = { textChat: 0, reparos: [] as unknown[] };
    const m = modelo(PLANNER, () => ({ decisoes: ['enviar', 'descartar'], motivos: ['', 'já dito'], naturezas: ['enviar', 'redundante'], ja_dito: ['', 'limitação já explicada'] }), c);
    const { enviadas, res } = await rodar(ck, 'r1', m);
    assert.deepEqual(enviadas, ['a']);
    assert.equal(c.reparos.length, 0);
    assert.equal(ck.obterPedidosSemResposta(THREAD).length, 0);
    assert.equal(res.coberturaIncompleta, undefined);
  });

  it('tudo redundante: silêncio deliberado, sem pedido pendente e sem retomada', async () => {
    const ck = new CheckpointerHarness();
    const c = { textChat: 0, reparos: [] as unknown[] };
    const m = modelo(PLANNER, () => ({ decisoes: ['descartar', 'descartar'], motivos: ['já dito', 'já dito'], naturezas: ['redundante', 'redundante'], ja_dito: ['a', 'b'] }), c);
    const { enviadas, res } = await rodar(ck, 'r2', m);
    assert.deepEqual(enviadas, []);
    assert.equal(c.reparos.length, 0);
    assert.equal(ck.obterPedidosSemResposta(THREAD).length, 0);
    assert.equal(res.retomadaPorta, undefined);
    const etapa = ck.obterOuCriar(THREAD).etapas.find(e => e.node_id === 'porta_saida');
    assert.equal(etapa?.dados_estruturados?.silencio_por_redundancia, true);
  });

  it('mistura redundante + resposta_necessaria: reescreve com avoid (gist do já dito + balões aprovados)', async () => {
    const ck = new CheckpointerHarness();
    const c = { textChat: 0, reparos: [] as unknown[] };
    const m = modelo(PLANNER, (_req, n) => n === 1
      ? { decisoes: ['enviar', 'descartar'], motivos: ['', 'x'], naturezas: ['enviar', 'resposta_necessaria'], ja_dito: [] }
      : { decisoes: ['enviar'], motivos: [''], naturezas: ['enviar'] }, c);
    // balões: a (enviar), b (resposta_necessaria). Avoid deve conter o texto do balão aprovado.
    const { enviadas } = await rodar(ck, 'r3', m);
    assert.deepEqual(enviadas, ['a', 'reparado']);
    const fb = c.reparos[0] as { avoid: string[] };
    assert.ok(fb.avoid.includes('a'));
  });

  it('redundante + indevido: reescreve, e o gist do redundante vai no avoid', async () => {
    const ck = new CheckpointerHarness();
    const c = { textChat: 0, reparos: [] as unknown[] };
    const m = modelo(PLANNER, (_req, n) => n === 1
      ? { decisoes: ['descartar', 'descartar'], motivos: ['repete', 'inventa'], naturezas: ['redundante', 'indevido'], ja_dito: ['limitação já explicada', ''] }
      : { decisoes: ['enviar'], motivos: [''], naturezas: ['enviar'] }, c);
    const { enviadas } = await rodar(ck, 'r4', m);
    assert.deepEqual(enviadas, ['reparado']);
    const fb = c.reparos[0] as { avoid: string[] };
    assert.ok(fb.avoid.includes('limitação já explicada'));
  });

  it('natureza desconhecida continua tratada como resposta necessária (conservador)', async () => {
    const ck = new CheckpointerHarness();
    const c = { textChat: 0, reparos: [] as unknown[] };
    const m = modelo(PLANNER, () => ({ decisoes: ['descartar', 'descartar'], motivos: ['x', 'x'], naturezas: ['talvez', ''], ja_dito: [] }), c);
    const { enviadas } = await rodar(ck, 'r5', m);
    assert.ok(c.reparos.length === 1);
    assert.ok(enviadas.length <= 1);
  });
});
