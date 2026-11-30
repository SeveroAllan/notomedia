/**
 * Teste E2E do fluxo do Harness em memória: valida Rubric no Planner, trava de
 * permissões no `montar_harness`, follow-up incremental do Validador preservando
 * item já aprovado e atualização limpa dos nós/etapas do Studio.
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { executarHarnessFluxo } from './executar-harness-fluxo.js';
import { CheckpointerHarness } from '../io/checkpointer-harness.js';
import { criarFontesDominioEmMemoria } from '../io/repositorio-historico-wpp.js';
import type { PortaModeloJson } from '../io/cliente-nvidia-ultra.js';
import type { PromptsHarness } from '../io/carregar-prompts-harness.js';

const PROMPTS_TESTE: PromptsHarness = {
  plannerMd: 'planner md',
  validadorMd: 'validador md',
  sintetizadorMd: 'sintetizador md',
  skillTriagemWppMd: 'skill wpp'
};

describe('executar-harness-fluxo', () => {
  it('executa loop com follow-up na Rubric, bloqueia escrita e alimenta o Studio', async () => {
    const modelosChamados: string[] = [];
    const mensagensEnviadas: string[] = [];
    let tentativaSubagent = 0;
    let tentativaValidador = 0;

    const modeloFake: PortaModeloJson = {
      async gerarJson(req) {
        modelosChamados.push(req.modelo);
        if (req.systemPrompt === 'planner md') {
          return {
            tokensEntrada: 100,
            tokensSaida: 80,
            dados: req.schema.parse({
              analise_pedido: 'Contratante quer saber se Ana Paula pediu NF e se já foi emitida.',
              estrategia: 'Auditar conversa da Ana e consultar banco fiscal em modo leitura.',
              exige_confirmacao_humana: false,
              atribuicoes: [
                {
                  id: 'atr-1',
                  mensagens_referentes: ['Oi'],
                  tipo: 'saudacao_ou_relacionamento',
                  destino: 'sintetizador_imediato',
                  orientacao_natural: 'Saudação; responda e avise que já está verificando o pedido.',
                  subtarefa_id: null
                },
                {
                  id: 'atr-2',
                  mensagens_referentes: ['Confere a nota da Ana Paula'],
                  tipo: 'demanda_servico_com_acao',
                  destino: 'subagente',
                  orientacao_natural: 'Delegar auditoria da conversa e do banco fiscal da Ana Paula.',
                  subtarefa_id: 'sub-ana'
                }
              ],
              subtarefas: [
                {
                  id: 'sub-ana',
                  titulo: 'Auditar pedido da Ana Paula',
                  papel: 'Auditor WhatsApp Fiscal',
                  objetivo: 'Confirmar pedido de NF e checar emissão no banco',
                  permissoes: ['ler'],
                  tools_solicitadas: [
                    'abrir_conversa_wpp',
                    'extrair_historico_wpp',
                    'consultar_notas_paciente',
                    'emitir_nfse'
                  ],
                  resultado_esperado: 'Situação da Ana com âncora',
                  rubrica: [
                    {
                      id: 'R1',
                      criterio: 'Confirmar valor e pedido na conversa',
                      obrigatorio: true,
                      evidencia_exigida: 'ancora_whatsapp',
                      como_verificar: 'Checar balão na conversa'
                    },
                    {
                      id: 'R2',
                      criterio: 'Confirmar se existe NF emitida no banco',
                      obrigatorio: true,
                      evidencia_exigida: 'registro_nf',
                      como_verificar: 'Consultar banco de notas'
                    }
                  ],
                  max_tentativas: 3
                }
              ]
            })
          };
        }

        if (req.systemPrompt === 'validador md') {
          tentativaValidador++;
          if (tentativaValidador === 1) {
            return {
              tokensEntrada: 90,
              tokensSaida: 60,
              dados: req.schema.parse({
                subtarefa_id: 'sub-ana',
                confianca: 'media',
                avaliacao_rubrica: [
                  { rubric_id: 'R1', passou: true, valido_na_fonte: true, evidencia_id: 'ev-1', motivo: 'Pedido confirmado (R$ 350).' },
                  { rubric_id: 'R2', passou: false, valido_na_fonte: false, motivo: 'Faltou informar ausência no banco.' }
                ],
                itens_aprovados_ids: ['ana-1'],
                rubrics_aprovadas_ids: ['R1'],
                lacunas: ['Confirmar consulta ao banco de notas (R2).'],
                instrucao_follow_up: 'Mantenha o achado da Ana e registre que R2 foi checado no banco.'
              })
            };
          }
          return {
            tokensEntrada: 90,
            tokensSaida: 60,
            dados: req.schema.parse({
              subtarefa_id: 'sub-ana',
              confianca: 'alta',
              avaliacao_rubrica: [
                { rubric_id: 'R1', passou: true, valido_na_fonte: true, evidencia_id: 'ev-1', motivo: 'OK' },
                { rubric_id: 'R2', passou: true, valido_na_fonte: true, motivo: 'Confirmado: nenhuma NF emitida.' }
              ],
              itens_aprovados_ids: ['ana-1'],
              rubrics_aprovadas_ids: ['R1', 'R2'],
              lacunas: [],
              instrucao_follow_up: null
            })
          };
        }

        if (req.systemPrompt === 'sintetizador md') {
          return {
            tokensEntrada: 50,
            tokensSaida: 30,
            dados: req.schema.parse({
              mensagem_whatsapp: 'A Ana Paula pediu a nota de R$ 350 ontem às 09:52 e ainda não foi emitida. Quer que eu emita agora?',
              aguardando_confirmacao_hitl: false,
              idempotency_key: 'th-1:m2'
            })
          };
        }

        tentativaSubagent++;
        const payloadTurno = JSON.parse(req.userPrompt) as { dados_coletados_pelas_tools: { historicoCacheKey: string } };
        return {
          tokensEntrada: 120,
          tokensSaida: 90,
          dados: req.schema.parse({
            subtarefa_id: 'sub-ana',
            tentativa_atual: tentativaSubagent,
            status: tentativaSubagent === 1 ? 'parcial' : 'concluido',
            resumo_execucao: tentativaSubagent === 1 ? 'Leu conversa' : 'Leu conversa e confirmou banco vazio',
            achados: [
              {
                item_id: 'ana-1',
                paciente_nome: 'Ana Paula',
                valor: 350,
                situacao: 'emitir_nova',
                evidencia_id: 'ev-1'
              }
            ],
            evidencias: [
              {
                id: 'ev-1',
                fonte: 'whatsapp_web',
                chat_id: 'chat-ana-01',
                contato_nome: 'Ana Paula',
                data: '2026-11-27',
                horario_inicio: '09:52',
                horario_fim: '09:53',
                message_ids: ['m2', 'm3'],
                trecho_recortado: 'Pode emitir a nota da consulta de 350 reais?',
                historico_cache_key: payloadTurno.dados_coletados_pelas_tools.historicoCacheKey || 'cache-1'
              }
            ],
            autochecagem_rubrica: [
              { rubric_id: 'R1', atendido: true, evidencia_id: 'ev-1' },
              { rubric_id: 'R2', atendido: tentativaSubagent > 1 }
            ]
          })
        };
      }
    };

    const checkpointer = new CheckpointerHarness();
    const res = await executarHarnessFluxo(
      {
        thread_id: 'th-teste',
        tenant_id: 'clinica-1',
        remetente_whatsapp: '5511999990000',
        mensagens_acumuladas: [
          { message_id: 'm1', timestamp: '2026-11-28T13:00:00Z', texto: 'Oi', tipo: 'texto' },
          { message_id: 'm2', timestamp: '2026-11-28T13:00:02Z', texto: 'Confere a nota da Ana Paula', tipo: 'texto' }
        ],
        texto_consolidado: 'Oi\nConfere a nota da Ana Paula'
      },
      {
        modelo: modeloFake,
        checkpointer,
        fontes: criarFontesDominioEmMemoria(),
        prompts: PROMPTS_TESTE,
        canalEvolution: {
          async enviarTexto({ texto }) {
            mensagensEnviadas.push(texto);
            return { ok: true };
          },
          async enviarMidiaBase64() {
            return { ok: true };
          }
        }
      }
    );

    assert.equal(res.ok, true);
    assert.equal(res.aprovadoNaRubrica, true);
    assert.equal(tentativaSubagent, 2);
    assert.equal(tentativaValidador, 2);
    assert.equal(mensagensEnviadas.length, 2);

    const estadoStudio = checkpointer.obterOuCriar('th-teste');
    const noHarness = estadoStudio.nos.find(n => n.id === 'harness');
    assert.ok(noHarness?.hover_popup.itens_internos.some(i => i.chave === 'Bloqueadas' && i.valor.includes('emitir_nfse')));
    assert.ok(estadoStudio.etapas.some(e => e.node_id === 'planner'));
    assert.ok(estadoStudio.etapas.some(e => e.node_id === 'validador'));
    assert.ok(modelosChamados.includes('nvidia/nemotron-3.5-super-vl-120b-a12b'));
  });

  it('bloqueia número não autorizado em silêncio e pula subagente em assunto fora do escopo', async () => {
    const mensagensEnviadas: string[] = [];
    const checkpointer = new CheckpointerHarness();
    const modeloDireto: PortaModeloJson = {
      async gerarJson(req) {
        if (req.systemPrompt === 'planner md') {
          return {
            tokensEntrada: 50,
            tokensSaida: 40,
            dados: req.schema.parse({
              analise_pedido: 'Assunto pessoal fora do escopo fiscal.',
              classificacao_assunto: 'fora_de_escopo_pessoal',
              modo_execucao: 'responder_direto',
              orientacao_resposta_direta: 'Responder com gentileza em 1 frase e voltar para notas fiscais.',
              estrategia: 'Resposta direta sem acionar subagente.',
              exige_confirmacao_humana: false,
              subtarefas: []
            })
          };
        }
        return {
          tokensEntrada: 30,
          tokensSaida: 20,
          dados: req.schema.parse({
            mensagem_whatsapp: 'Melhoras por aí! Quando precisar conferir ou emitir alguma nota fiscal, me avisa.',
            aguardando_confirmacao_hitl: false,
            idempotency_key: 'th-ok:m2'
          })
        };
      }
    };

    const bloqueado = await executarHarnessFluxo(
      {
        thread_id: 'th-bloq',
        tenant_id: 'clinica-1',
        remetente_whatsapp: '5551988887777',
        mensagens_acumuladas: [{ message_id: 'm1', timestamp: '2026-11-28T15:00:00Z', texto: 'Oi', tipo: 'texto' }],
        texto_consolidado: 'Oi'
      },
      {
        modelo: modeloDireto,
        checkpointer,
        fontes: criarFontesDominioEmMemoria(),
        prompts: PROMPTS_TESTE,
        opcoesGuardrails: { telefonesAllowlist: ['51993904763'] },
        canalEvolution: {
          async enviarTexto({ texto }) {
            mensagensEnviadas.push(texto);
            return { ok: true };
          },
          async enviarMidiaBase64() {
            return { ok: true };
          }
        }
      }
    );
    assert.equal(bloqueado.bloqueadoPorGuardrail, true);
    assert.equal(mensagensEnviadas.length, 0);

    const direto = await executarHarnessFluxo(
      {
        thread_id: 'th-ok',
        tenant_id: 'clinica-1',
        remetente_whatsapp: '5551993904763',
        mensagens_acumuladas: [{ message_id: 'm2', timestamp: '2026-11-28T15:01:00Z', texto: 'Tô com cólica hoje', tipo: 'texto' }],
        texto_consolidado: 'Tô com cólica hoje'
      },
      {
        modelo: modeloDireto,
        checkpointer,
        fontes: criarFontesDominioEmMemoria(),
        prompts: PROMPTS_TESTE,
        opcoesGuardrails: { telefonesAllowlist: ['51993904763'] }
      }
    );
    assert.equal(direto.ok, true);
    const nos = checkpointer.obterOuCriar('th-ok').nos;
    assert.equal(nos.find(n => n.id === 'subagent')?.status, 'skipped');
    assert.equal(nos.find(n => n.id === 'validador')?.status, 'skipped');
    assert.equal(nos.find(n => n.id === 'end')?.status, 'done');
    assert.equal(checkpointer.obterMemoriaRecente('th-ok').length, 2);
  });

  it('envia retorno imediato paralelo ao sintetizador enquanto delega ao subagente', async () => {
    const mensagensEnviadas: string[] = [];
    const checkpointer = new CheckpointerHarness();
    const modeloParalelo: PortaModeloJson = {
      async gerarJson(req) {
        if (req.systemPrompt === 'planner md') {
          return {
            tokensEntrada: 80,
            tokensSaida: 60,
            dados: req.schema.parse({
              analise_pedido: 'Saudação junto com consulta da Ana Paula.',
              classificacao_assunto: 'fiscal_operacional',
              modo_execucao: 'executar_subtarefas',
              estrategia: 'Responder saudação imediatamente e acionar subagente para Ana Paula.',
              exige_confirmacao_humana: false,
              atribuicoes: [
                {
                  id: 'atr-1',
                  mensagens_referentes: ['Oi', 'Boa tarde'],
                  tipo: 'saudacao_ou_relacionamento',
                  destino: 'sintetizador_imediato',
                  orientacao_natural: 'Cumprimentar e avisar que já está verificando a nota da Ana.',
                  subtarefa_id: null
                },
                {
                  id: 'atr-2',
                  mensagens_referentes: ['Vê a nota da Ana'],
                  tipo: 'demanda_servico_com_acao',
                  destino: 'subagente',
                  orientacao_natural: 'Auditar conversa da Ana.',
                  subtarefa_id: 'sub-1'
                }
              ],
              subtarefas: [
                {
                  id: 'sub-1',
                  titulo: 'Auditar Ana',
                  papel: 'Auditor WhatsApp NF',
                  objetivo: 'Checar pedido da Ana',
                  permissoes: ['ler'],
                  tools_solicitadas: ['abrir_conversa_wpp', 'extrair_historico_wpp'],
                  resultado_esperado: 'Pedido encontrado',
                  rubrica: [
                    {
                      id: 'R1',
                      criterio: 'Confirmar pedido na conversa',
                      obrigatorio: true,
                      evidencia_exigida: 'ancora_whatsapp',
                      como_verificar: 'Checar histórico'
                    }
                  ],
                  max_tentativas: 2
                }
              ]
            })
          };
        }
        if (req.systemPrompt === 'validador md') {
          return {
            tokensEntrada: 50,
            tokensSaida: 40,
            dados: req.schema.parse({
              subtarefa_id: 'sub-1',
              confianca: 'alta',
              avaliacao_rubrica: [{ rubric_id: 'R1', passou: true, valido_na_fonte: true, motivo: 'OK' }],
              itens_aprovados_ids: ['ana-1'],
              rubrics_aprovadas_ids: ['R1'],
              lacunas: [],
              instrucao_follow_up: null
            })
          };
        }
        if (req.systemPrompt === 'sintetizador md') {
          const payload = JSON.parse(req.userPrompt) as { fase: string };
          return {
            tokensEntrada: 40,
            tokensSaida: 25,
            dados: req.schema.parse({
              mensagem_whatsapp:
                payload.fase === 'imediato_paralelo'
                  ? 'Oi, boa tarde! Já estou vendo a conversa da Ana aqui.'
                  : 'Achei: Ana pediu nota de R$ 350.',
              aguardando_confirmacao_hitl: false,
              idempotency_key: 'k'
            })
          };
        }
        return {
          tokensEntrada: 60,
          tokensSaida: 40,
          dados: req.schema.parse({
            subtarefa_id: 'sub-1',
            tentativa_atual: 1,
            status: 'concluido',
            resumo_execucao: 'Pedido achado',
            achados: [{ item_id: 'ana-1', paciente_nome: 'Ana', valor: 350, situacao: 'emitir_nova', evidencia_id: 'ev-1' }],
            evidencias: [
              {
                id: 'ev-1',
                fonte: 'whatsapp_web',
                data: '2026-11-27',
                horario_inicio: '09:52',
                horario_fim: '09:53',
                message_ids: ['m2'],
                trecho_recortado: '350',
                historico_cache_key: 'cache'
              }
            ],
            autochecagem_rubrica: [{ rubric_id: 'R1', atendido: true, evidencia_id: 'ev-1' }]
          })
        };
      }
    };

    const res = await executarHarnessFluxo(
      {
        thread_id: 'th-par',
        tenant_id: 'c1',
        remetente_whatsapp: '5551993904763',
        mensagens_acumuladas: [
          { message_id: 'm1', timestamp: '2026-11-28T19:00:00Z', texto: 'Oi', tipo: 'texto' },
          { message_id: 'm2', timestamp: '2026-11-28T19:00:02Z', texto: 'Vê a nota da Ana', tipo: 'texto' }
        ],
        texto_consolidado: 'Oi\nVê a nota da Ana'
      },
      {
        modelo: modeloParalelo,
        checkpointer,
        fontes: criarFontesDominioEmMemoria(),
        prompts: PROMPTS_TESTE,
        canalEvolution: {
          async enviarTexto({ texto }) {
            mensagensEnviadas.push(texto);
            return { ok: true };
          },
          async enviarMidiaBase64() {
            return { ok: true };
          }
        }
      }
    );

    assert.equal(res.ok, true);
    assert.equal(mensagensEnviadas.length, 2);
    assert.ok(mensagensEnviadas[0]?.includes('Já estou vendo'));
    assert.ok(mensagensEnviadas[1]?.includes('R$ 350'));
    assert.equal(checkpointer.obterOuCriar('th-par').nos.find(n => n.id === 'end')?.status, 'done');
  });

  it('roda subtarefas independentes em paralelo e dependentes em sequência com resultados', async () => {
    let emVoo = 0;
    let maxEmVoo = 0;
    let ordemValidacao: string[] = [];
    let depsRecebidasPorC: unknown[] = [];

    const subtarefaBase = (id: string, titulo: string, dependeDe: string[]) => ({
      id,
      titulo,
      papel: 'Auditor',
      objetivo: `Objetivo de ${id}`,
      permissoes: ['ler'],
      tools_solicitadas: ['consultar_notas_paciente'],
      resultado_esperado: `Resultado de ${id}`,
      depende_de: dependeDe,
      rubrica: [
        {
          id: 'R1',
          criterio: 'Critério único',
          obrigatorio: true,
          evidencia_exigida: 'registro_nf',
          como_verificar: 'Consultar banco'
        }
      ],
      max_tentativas: 2
    });

    const modeloGrafo: PortaModeloJson = {
      async gerarJson(req) {
        if (req.systemPrompt === 'planner md') {
          return {
            tokensEntrada: 50,
            tokensSaida: 40,
            dados: req.schema.parse({
              analise_pedido: 'Dois pedidos independentes e um encadeado.',
              estrategia: 'sub-a e sub-b em paralelo; sub-c depende de sub-a.',
              exige_confirmacao_humana: false,
              atribuicoes: [
                {
                  id: 'atr-1',
                  mensagens_referentes: ['Confere Ana, vê o Carlos e já emite o que a Ana confirmou'],
                  tipo: 'demanda_servico_com_acao',
                  destino: 'subagente',
                  orientacao_natural: 'Três frentes de trabalho.',
                  subtarefa_id: 'sub-a'
                }
              ],
              subtarefas: [
                subtarefaBase('sub-a', 'Conferir Ana', []),
                subtarefaBase('sub-b', 'Ver Carlos', []),
                subtarefaBase('sub-c', 'Emitir da Ana', ['sub-a'])
              ]
            })
          };
        }
        if (req.systemPrompt === 'validador md') {
          const corpo = JSON.parse(req.userPrompt) as { entrega_subagente: { subtarefa_id: string } };
          ordemValidacao.push(corpo.entrega_subagente.subtarefa_id);
          return {
            tokensEntrada: 40,
            tokensSaida: 30,
            dados: req.schema.parse({
              subtarefa_id: corpo.entrega_subagente.subtarefa_id,
              confianca: 'alta',
              avaliacao_rubrica: [
                { rubric_id: 'R1', passou: true, valido_na_fonte: true, motivo: 'ok' }
              ],
              itens_aprovados_ids: [],
              rubrics_aprovadas_ids: ['R1'],
              lacunas: [],
              instrucao_follow_up: null
            })
          };
        }
        if (req.systemPrompt === 'sintetizador md') {
          return {
            tokensEntrada: 30,
            tokensSaida: 20,
            dados: req.schema.parse({
              mensagem_whatsapp: 'Pronto, conferi tudo.',
              aguardando_confirmacao_hitl: false,
              idempotency_key: 'k'
            })
          };
        }
        // Subagente: mede concorrência real e captura o contexto de sub-c
        emVoo++;
        maxEmVoo = Math.max(maxEmVoo, emVoo);
        await new Promise(r => setTimeout(r, 25));
        const corpo = JSON.parse(req.userPrompt) as {
          workflow_spec: { subtarefa_id: string };
          resultados_dependencias: unknown[];
        };
        if (corpo.workflow_spec.subtarefa_id === 'sub-c') {
          depsRecebidasPorC = corpo.resultados_dependencias;
        }
        emVoo--;
        return {
          tokensEntrada: 60,
          tokensSaida: 40,
          dados: req.schema.parse({
            subtarefa_id: corpo.workflow_spec.subtarefa_id,
            tentativa_atual: 1,
            status: 'concluido',
            resumo_execucao: `Feito ${corpo.workflow_spec.subtarefa_id}`,
            achados: [],
            evidencias: [],
            autochecagem_rubrica: [{ rubric_id: 'R1', atendido: true }]
          })
        };
      }
    };

    const checkpointer = new CheckpointerHarness();
    const res = await executarHarnessFluxo(
      {
        thread_id: 'th-grafo',
        tenant_id: 'clinica-1',
        remetente_whatsapp: '5511999990000',
        mensagens_acumuladas: [
          {
            message_id: 'm1',
            timestamp: '2026-11-28T20:00:00Z',
            texto: 'Confere Ana, vê o Carlos e já emite o que a Ana confirmou',
            tipo: 'texto'
          }
        ],
        texto_consolidado: 'Confere Ana, vê o Carlos e já emite o que a Ana confirmou'
      },
      {
        modelo: modeloGrafo,
        checkpointer,
        fontes: criarFontesDominioEmMemoria(),
        prompts: PROMPTS_TESTE
      }
    );

    assert.equal(res.ok, true);
    assert.equal(res.aprovadoNaRubrica, true);
    // sub-a e sub-b sobrepostas no tempo = paralelismo real
    assert.ok(maxEmVoo >= 2, `esperava concorrência >= 2, veio ${maxEmVoo}`);
    // sub-c só valida depois de sub-a (sequência por dependência)
    assert.ok(
      ordemValidacao.indexOf('sub-c') > ordemValidacao.indexOf('sub-a'),
      `ordem inesperada: ${ordemValidacao.join(',')}`
    );
    // sub-c recebeu o resultado validado de sub-a no contexto
    assert.equal((depsRecebidasPorC as { subtarefa_id: string }[])[0]?.subtarefa_id, 'sub-a');
  });
});
