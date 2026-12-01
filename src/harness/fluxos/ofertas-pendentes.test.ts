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

function modelo(opts: { conexao?: string; origem?: string; ref?: string | null; ofertaPlanner?: boolean; ofertaFala?: boolean; id: string }): PortaModeloJson {
  return {
    async gerarJson(req) {
      if (req.systemPrompt === 'planner md') {
        return { tokensEntrada: 1, tokensSaida: 1, dados: req.schema.parse({
          analise_pedido: 'x', classificacao_assunto: 'saudacao_ou_confirmacao', modo_execucao: 'responder_direto', orientacao_resposta_direta: 'curto',
          interpretacao: { conexao: opts.conexao ?? 'nenhuma', conexao_origem: opts.origem ?? 'nenhuma', oferta_ref_id: opts.ref ?? null, mensagens_confirmacao_ids: opts.conexao && opts.conexao !== 'nenhuma' ? [opts.id] : [] },
          entrega_text_chat: { fatos_autorizados: ['x'], ordem_semantica: ['a'], ofertas: opts.ofertaPlanner ? [{ acao: 'conectar_whatsapp_web' }] : [] },
          estrategia: 's', exige_confirmacao_humana: false, subtarefas: []
        }) };
      }
      if (req.systemPrompt === PORTA_SAIDA_PROMPT) {
        const baloes = ((JSON.parse(req.userPrompt).baloes_escritos ?? []) as { indice: number }[]);
        return { tokensEntrada: 1, tokensSaida: 1, dados: req.schema.parse({ decisoes: baloes.map(b => ({ indice: b.indice, decisao: 'enviar' as const, motivo: 'ok' })) }) };
      }
      return { tokensEntrada: 1, tokensSaida: 1, dados: req.schema.parse({ baloes_whatsapp: [{ texto: 'fala', papel: 'contexto' }], aguardando_confirmacao_hitl: false, idempotency_key: 'k', ofertas_feitas: opts.ofertaFala ? ['conectar_whatsapp_web'] : [] }) };
    }
  };
}
function rodar(ck: CheckpointerHarness, id: string, m: PortaModeloJson, ts = '2026-11-28T15:01:00Z') {
  const iniciados: string[] = []; const falas: string[] = [];
  const deps: any = { modelo: m, checkpointer: ck, fontes: criarFontesDominioEmMemoria(), prompts: PROMPTS,
    conexaoHarness: { async iniciar(_t: string, modo: string) { iniciados.push(modo); return { status: 'codigo', codigo: 'ABCDEFGH' }; }, async consultar() { return false; } },
    canalEvolution: { async enviarTexto(p: any) { falas.push(p.texto); return { ok: true }; }, async enviarMidiaBase64() { return { ok: true }; } } };
  const p = executarHarnessFluxo({ thread_id: 'th-o', tenant_id: 't', remetente_whatsapp: TEL, mensagens_acumuladas: [{ message_id: id, timestamp: ts, texto: 'x', tipo: 'texto' }], texto_consolidado: 'x' }, deps);
  return p.then(() => ({ iniciados, falas }));
}

describe('ofertas pendentes e aceite de conexão', () => {
  it('oferta só é registrada se o planner previu e a fala entregue a fez', async () => {
    const ck = new CheckpointerHarness();
    await rodar(ck, 'o1', modelo({ id: 'o1', ofertaPlanner: true, ofertaFala: false }));
    assert.equal(ck.obterOfertas('th-o').length, 0);
    await rodar(ck, 'o2', modelo({ id: 'o2', ofertaPlanner: false, ofertaFala: true }));
    assert.equal(ck.obterOfertas('th-o').length, 0);
    await rodar(ck, 'o3', modelo({ id: 'o3', ofertaPlanner: true, ofertaFala: true }));
    assert.deepEqual(ck.obterOfertas('th-o').map(o => [o.acao, o.estado]), [['conectar_whatsapp_web', 'aberta']]);
    await rodar(ck, 'o4', modelo({ id: 'o4', ofertaPlanner: true, ofertaFala: true }));
    assert.deepEqual(ck.obterOfertas('th-o').map(o => o.estado), ['substituida', 'aberta']);
  });

  it('aceite sem oferta registrada não inicia pareamento e só esclarece', async () => {
    const ck = new CheckpointerHarness();
    const r = await rodar(ck, 'a1', modelo({ id: 'a1', conexao: 'confirmada_codigo', origem: 'aceite_de_oferta', ref: 'of-inexistente' }));
    assert.deepEqual(r.iniciados, []);
    assert.equal(r.falas.length, 1);
  });

  it('aceite apontando oferta aberta inicia e marca aceita; recusa fecha ofertas abertas', async () => {
    const ck = new CheckpointerHarness();
    await rodar(ck, 'b1', modelo({ id: 'b1', ofertaPlanner: true, ofertaFala: true }));
    const id = ck.obterOfertas('th-o')[0]!.id;
    const r = await rodar(ck, 'b2', modelo({ id: 'b2', conexao: 'confirmada_codigo', origem: 'aceite_de_oferta', ref: id }));
    assert.deepEqual(r.iniciados, ['codigo']);
    assert.equal(ck.obterOfertas('th-o')[0]!.estado, 'aceita');
    const ck2 = new CheckpointerHarness();
    await rodar(ck2, 'c1', modelo({ id: 'c1', ofertaPlanner: true, ofertaFala: true }));
    const r2 = await rodar(ck2, 'c2', modelo({ id: 'c2', conexao: 'recusada' }));
    assert.deepEqual(r2.iniciados, []);
    assert.equal(ck2.obterOfertas('th-o')[0]!.estado, 'recusada');
  });

  it('pedido explícito novo inicia sem depender de oferta', async () => {
    const ck = new CheckpointerHarness();
    const r = await rodar(ck, 'd1', modelo({ id: 'd1', conexao: 'confirmada_codigo', origem: 'pedido_explicito' }));
    assert.deepEqual(r.iniciados, ['codigo']);
  });

  it('oferta persiste no checkpoint após restart', async () => {
    const fs = await import('node:fs'); const os = await import('node:os'); const path = await import('node:path');
    const arq = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'of-')), 'c.json');
    const ck = new CheckpointerHarness(arq);
    await rodar(ck, 'e1', modelo({ id: 'e1', ofertaPlanner: true, ofertaFala: true }));
    assert.equal(new CheckpointerHarness(arq).obterOfertas('th-o')[0]!.estado, 'aberta');
  });

  it('aceite de oferta já aceita não reexecuta; entrega posterior à mensagem silencia', async () => {
    const ck = new CheckpointerHarness();
    await rodar(ck, 'f1', modelo({ id: 'f1', ofertaPlanner: true, ofertaFala: true }));
    const id = ck.obterOfertas('th-o')[0]!.id;
    await rodar(ck, 'f2', modelo({ id: 'f2', conexao: 'confirmada_codigo', origem: 'aceite_de_oferta', ref: id }));
    const r = await rodar(ck, 'f3', modelo({ id: 'f3', conexao: 'confirmada_codigo', origem: 'aceite_de_oferta', ref: id }));
    assert.deepEqual(r.iniciados, []);
    assert.deepEqual(r.falas, []); // comprovante posterior à mensagem: a própria entrega já respondeu
    assert.deepEqual(ck.obterOfertas('th-o').map(o => o.estado), ['aceita']);
    assert.equal(ck.obterPedidosSemResposta('th-o').length, 0);
  });

  it('aceite de oferta já aceita com pedido posterior à entrega informa o fato, sem afirmar validade', async () => {
    const ck = new CheckpointerHarness();
    await rodar(ck, 'f1', modelo({ id: 'f1', ofertaPlanner: true, ofertaFala: true }));
    const id = ck.obterOfertas('th-o')[0]!.id;
    await rodar(ck, 'f2', modelo({ id: 'f2', conexao: 'confirmada_codigo', origem: 'aceite_de_oferta', ref: id }));
    const depoisDaEntrega = new Date(Date.now() + 60000).toISOString();
    const r = await rodar(ck, 'f4', modelo({ id: 'f4', conexao: 'confirmada_codigo', origem: 'aceite_de_oferta', ref: id }), depoisDaEntrega);
    assert.deepEqual(r.iniciados, []);
    assert.equal(r.falas.length, 1);
    assert.deepEqual(ck.obterOfertas('th-o').map(o => o.estado), ['aceita']);
  });

  it('aceite de oferta já aceita sem comprovante real silencia e registra pedido sem resposta', async () => {
    const ck = new CheckpointerHarness();
    await rodar(ck, 'g1', modelo({ id: 'g1', ofertaPlanner: true, ofertaFala: true }));
    const id = ck.obterOfertas('th-o')[0]!.id;
    ck.atualizarOferta('th-o', id, 'aceita'); // aceita sem entrega: nenhum comprovante de envio existe
    const r = await rodar(ck, 'g2', modelo({ id: 'g2', conexao: 'confirmada_codigo', origem: 'aceite_de_oferta', ref: id }));
    assert.deepEqual(r.iniciados, []);
    assert.deepEqual(r.falas, []);
    assert.equal(ck.obterPedidosSemResposta('th-o').length, 1);
  });

  it('turno que executa a conexão não registra oferta da mesma ação', async () => {
    const ck = new CheckpointerHarness();
    const r = await rodar(ck, 'h1', modelo({ id: 'h1', conexao: 'confirmada_codigo', origem: 'pedido_explicito', ofertaPlanner: true, ofertaFala: true }));
    assert.deepEqual(r.iniciados, ['codigo']);
    assert.equal(ck.obterOfertas('th-o').length, 0);
  });

  it('confirmação ambígua não executa, não força pergunta e não registra oferta', async () => {
    const ck = new CheckpointerHarness();
    const r = await rodar(ck, 'i1', modelo({ id: 'i1', conexao: 'confirmada_codigo', origem: 'aceite_de_oferta', ref: 'of-inexistente', ofertaPlanner: true, ofertaFala: true }));
    assert.deepEqual(r.iniciados, []);
    assert.equal(ck.obterOfertas('th-o').length, 0);
  });

  it('porta de saída descarta pergunta repetida na fala gerada e envia só o aprovado', async () => {
    const ck = new CheckpointerHarness();
    ck.obterOuCriar('th-o').memoria_recente.push({ papel: 'noto', texto: 'Sobre o que você gostaria de falar?', timestamp: new Date().toISOString() });
    let chamadasPorta = 0;
    const m: PortaModeloJson = { async gerarJson(req: any) {
      if (req.systemPrompt === 'planner md') {
        return { tokensEntrada: 1, tokensSaida: 1, dados: req.schema.parse({
          analise_pedido: 'x', classificacao_assunto: 'saudacao_ou_confirmacao', modo_execucao: 'responder_direto', orientacao_resposta_direta: 'curto',
          interpretacao: { conexao: 'nenhuma' },
          entrega_text_chat: { fatos_autorizados: ['x'], perguntas: [], ordem_semantica: ['a'] },
          estrategia: 's', exige_confirmacao_humana: false, subtarefas: []
        }) };
      }
      if (req.systemPrompt === PORTA_SAIDA_PROMPT) {
        chamadasPorta += 1;
        if (chamadasPorta === 1) {
          return { tokensEntrada: 1, tokensSaida: 1, dados: req.schema.parse({ decisoes: [
            { indice: 0, decisao: 'enviar', motivo: 'acuso curto adequado' },
            { indice: 1, decisao: 'descartar', motivo: 'pergunta já feita sem resposta e sem chamado novo' }
          ] }) };
        }
        const baloes = ((JSON.parse(req.userPrompt).baloes_escritos ?? []) as { indice: number }[]);
        return { tokensEntrada: 1, tokensSaida: 1, dados: req.schema.parse({ decisoes: baloes.map(b => ({ indice: b.indice, decisao: 'enviar' as const, motivo: 'ok' })) }) };
      }
      if (JSON.parse(req.userPrompt ?? '{}').feedback_porta_saida) {
        // Reparo: reescreve só o balão descartado.
        return { tokensEntrada: 1, tokensSaida: 1, dados: req.schema.parse({ baloes_whatsapp: [{ texto: 'Sigo por aqui.', papel: 'contexto' }], aguardando_confirmacao_hitl: false, idempotency_key: 'k', ofertas_feitas: [] }) };
      }
      return { tokensEntrada: 1, tokensSaida: 1, dados: req.schema.parse({ baloes_whatsapp: [{ texto: 'Certo, estou aqui.', papel: 'contexto' }, { texto: 'Sobre o que você gostaria de falar?', papel: 'contexto' }], aguardando_confirmacao_hitl: false, idempotency_key: 'k', ofertas_feitas: [] }) };
    } };
    const r = await rodar(ck, 'm1', m);
    assert.equal(chamadasPorta, 2); // verificação original + verificação do reparo
    assert.deepEqual(r.falas, ['Certo, estou aqui.', 'Sigo por aqui.']);
    const etapa = ck.obterOuCriar('th-o').etapas.find((e: any) => e.node_id === 'porta_saida');
    assert.equal(etapa?.dados_estruturados?.reparada, true);
  });
});
