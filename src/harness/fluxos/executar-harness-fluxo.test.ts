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
import { PORTA_SAIDA_PROMPT } from '../regras/porta-saida-harness.js';

const PROMPTS_TESTE: PromptsHarness = {
  plannerMd: 'planner md',
  validadorMd: 'validador md',
  text_chatMd: 'text_chat md',
  skillOnboardingMd: 'skill onboarding md',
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
        if (req.systemPrompt === 'planner md' && req.userPrompt.includes('"fase":"planejar_continuidade"')) { throw new Error('planner não deve ser chamado na continuidade');
          const entrada = JSON.parse(req.userPrompt);
          return { tokensEntrada: 10, tokensSaida: 10, dados: req.schema.parse({ falar: true,
            orientacao_text_chat: 'Comunique o resultado validado sem repetir a abertura.', fatos_autorizados: [],
            resultados_utilizados_ids: entrada.resultados.map((r: {subtarefa_id:string}) => r.subtarefa_id), motivo_silencio: null }) };
        }
        if (req.systemPrompt === 'planner md') {
          return {
            tokensEntrada: 100,
            tokensSaida: 80,
            dados: req.schema.parse({
              interpretacao: { reacao: 'olhos' },
              analise_pedido: 'Contratante quer saber se Ana Paula pediu NF e se já foi emitida.',
              estrategia: 'Auditar conversa da Ana e consultar banco fiscal em modo leitura.',
              exige_confirmacao_humana: false,
              atribuicoes: [
                {
                  id: 'atr-1',
                  mensagens_referentes: ['Oi'],
                  tipo: 'saudacao_ou_relacionamento',
                  destino: 'text_chat_imediato',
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
                  titulo: 'Auditar pedido da Ana Paula', contato_alvo: 'Ana Paula',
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

        if (req.systemPrompt === PORTA_SAIDA_PROMPT) {
          const baloes = ((JSON.parse(req.userPrompt).baloes_escritos ?? []) as { indice: number }[]);
          return { tokensEntrada: 1, tokensSaida: 1, dados: req.schema.parse({ decisoes: baloes.map(() => 'enviar' as const), motivos: [] }) };
        }
        if (req.systemPrompt === 'text_chat md') {
          return {
            tokensEntrada: 50,
            tokensSaida: 30,
            dados: req.schema.parse({
              baloes_whatsapp: [{ texto: 'A Ana Paula pediu a nota de R$ 350 ontem às 09:52 e ainda não foi emitida. Quer que eu emita agora?', papel: 'contexto' }],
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
        if (req.systemPrompt === 'planner md' && req.userPrompt.includes('"fase":"planejar_continuidade"')) { throw new Error('planner não deve ser chamado na continuidade');
          const entrada = JSON.parse(req.userPrompt);
          return { tokensEntrada: 10, tokensSaida: 10, dados: req.schema.parse({ falar: true,
            orientacao_text_chat: 'Comunique o resultado validado sem repetir a abertura.', fatos_autorizados: [],
            resultados_utilizados_ids: entrada.resultados.map((r: {subtarefa_id:string}) => r.subtarefa_id), motivo_silencio: null }) };
        }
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
        if (req.systemPrompt === PORTA_SAIDA_PROMPT) {
          const baloes = ((JSON.parse(req.userPrompt).baloes_escritos ?? []) as { indice: number }[]);
          return { tokensEntrada: 1, tokensSaida: 1, dados: req.schema.parse({ decisoes: baloes.map(() => 'enviar' as const), motivos: [] }) };
        }
        return {
          tokensEntrada: 30,
          tokensSaida: 20,
          dados: req.schema.parse({
            baloes_whatsapp: [{ texto: 'Melhoras por aí! Quando precisar conferir ou emitir alguma nota fiscal, me avisa.', papel: 'contexto' }],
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

  it('envia retorno imediato paralelo ao text_chat enquanto delega ao subagente', async () => {
    const mensagensEnviadas: string[] = [];
    const ordem: string[] = [];
    const checkpointer = new CheckpointerHarness();
    const modeloParalelo: PortaModeloJson = {
      async gerarJson(req) {
        if (req.systemPrompt === 'planner md' && req.userPrompt.includes('"fase":"planejar_continuidade"')) { throw new Error('planner não deve ser chamado na continuidade');
          const entrada = JSON.parse(req.userPrompt);
          return { tokensEntrada: 10, tokensSaida: 10, dados: req.schema.parse({ falar: true,
            orientacao_text_chat: 'Comunique o resultado validado sem repetir a abertura.', fatos_autorizados: [],
            resultados_utilizados_ids: entrada.resultados.map((r: {subtarefa_id:string}) => r.subtarefa_id), motivo_silencio: null }) };
        }
        if (req.systemPrompt === 'planner md') {
          await new Promise(r => setTimeout(r, 40));
          ordem.push('planner-pronto');
          return {
            tokensEntrada: 80,
            tokensSaida: 60,
            dados: req.schema.parse({
              interpretacao: { reacao: 'olhos' },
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
                  destino: 'text_chat_imediato',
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
        if (req.systemPrompt === PORTA_SAIDA_PROMPT) {
          const baloes = ((JSON.parse(req.userPrompt).baloes_escritos ?? []) as { indice: number }[]);
          return { tokensEntrada: 1, tokensSaida: 1, dados: req.schema.parse({ decisoes: baloes.map(() => 'enviar' as const), motivos: [] }) };
        }
        if (req.systemPrompt === 'text_chat md') {
          const payload = JSON.parse(req.userPrompt) as { fase: string };
          return {
            tokensEntrada: 40,
            tokensSaida: 25,
            dados: req.schema.parse({
              baloes_whatsapp: [
                {
                  texto:
                    payload.fase === 'imediato_paralelo'
                      ? 'Oi, boa tarde! Já estou vendo a conversa da Ana aqui.'
                      : 'Achei: Ana pediu nota de R$ 350.',
                  papel: 'contexto'
                }
              ],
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
          async marcarComoLido() { ordem.push('lido'); },
          async reagir() { ordem.push('reacao'); },
          async sinalizarDigitando() { ordem.push('digitando'); },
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
    // Silêncio durante o planner; lido, reação e digitando só depois do plano.
    assert.equal(ordem[0], 'planner-pronto');
    assert.deepEqual(ordem.slice(1, 4).sort(), ['digitando', 'lido', 'reacao']);
    assert.equal(checkpointer.obterOuCriar('th-par').nos.find(n => n.id === 'end')?.status, 'done');
  });

  it('text_chat declara nada novo a dizer na continuidade: não envia, não cria pendência, registra o silêncio', async () => {
    const mensagensEnviadas: string[] = [];
    const ordem: string[] = [];
    const checkpointer = new CheckpointerHarness();
    const modeloParalelo: PortaModeloJson = {
      async gerarJson(req) {
        if (req.systemPrompt === 'planner md' && req.userPrompt.includes('"fase":"planejar_continuidade"')) { throw new Error('planner não deve ser chamado na continuidade');
          const entrada = JSON.parse(req.userPrompt);
          return { tokensEntrada: 10, tokensSaida: 10, dados: req.schema.parse({ falar: true,
            orientacao_text_chat: 'Comunique o resultado validado sem repetir a abertura.', fatos_autorizados: [],
            resultados_utilizados_ids: entrada.resultados.map((r: {subtarefa_id:string}) => r.subtarefa_id), motivo_silencio: null }) };
        }
        if (req.systemPrompt === 'planner md') {
          await new Promise(r => setTimeout(r, 40));
          ordem.push('planner-pronto');
          return {
            tokensEntrada: 80,
            tokensSaida: 60,
            dados: req.schema.parse({
              interpretacao: { reacao: 'olhos' },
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
                  destino: 'text_chat_imediato',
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
        if (req.systemPrompt === PORTA_SAIDA_PROMPT) {
          const baloes = ((JSON.parse(req.userPrompt).baloes_escritos ?? []) as { indice: number }[]);
          return { tokensEntrada: 1, tokensSaida: 1, dados: req.schema.parse({ decisoes: baloes.map(() => 'enviar' as const), motivos: [] }) };
        }
        if (req.systemPrompt === 'text_chat md') {
          const payload = JSON.parse(req.userPrompt) as { fase: string; plano_do_turno?: unknown; estado_das_tasks?: unknown; catalogo_ferramentas?: unknown };
          if (payload.fase === 'continuidade_resultado') {
            // O text_chat recebe o contexto do planner na continuidade.
            assert.ok(payload.plano_do_turno && payload.estado_das_tasks && payload.catalogo_ferramentas);
            return { tokensEntrada: 40, tokensSaida: 25, dados: req.schema.parse({ nada_novo_a_dizer: true, motivo_silencio: 'sem novidade', baloes_whatsapp: [], idempotency_key: 'k' }) };
          }
          return {
            tokensEntrada: 40,
            tokensSaida: 25,
            dados: req.schema.parse({
              baloes_whatsapp: [
                {
                  texto:
                    payload.fase === 'imediato_paralelo'
                      ? 'Oi, boa tarde! Já estou vendo a conversa da Ana aqui.'
                      : 'Achei: Ana pediu nota de R$ 350.',
                  papel: 'contexto'
                }
              ],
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
        thread_id: 'th-nada-novo',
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
          async marcarComoLido() { ordem.push('lido'); },
          async reagir() { ordem.push('reacao'); },
          async sinalizarDigitando() { ordem.push('digitando'); },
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
    assert.equal(mensagensEnviadas.length, 1);
    assert.ok(mensagensEnviadas[0]?.includes('Já estou vendo'));
    assert.equal(checkpointer.obterPedidosSemResposta('th-nada-novo').length, 0);
    assert.ok(checkpointer.obterOuCriar('th-nada-novo').etapas.some(e => e.node_id === 'silencio'));
    // Silêncio durante o planner; lido, reação e digitando só depois do plano.
    assert.equal(ordem[0], 'planner-pronto');
    assert.deepEqual(ordem.slice(1, 4).sort(), ['digitando', 'lido', 'reacao']);
    assert.equal(checkpointer.obterOuCriar('th-nada-novo').nos.find(n => n.id === 'end')?.status, 'done');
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
        if (req.systemPrompt === 'planner md' && req.userPrompt.includes('"fase":"planejar_continuidade"')) { throw new Error('planner não deve ser chamado na continuidade');
          const entrada = JSON.parse(req.userPrompt);
          return { tokensEntrada: 10, tokensSaida: 10, dados: req.schema.parse({ falar: true,
            orientacao_text_chat: 'Comunique o resultado validado sem repetir a abertura.', fatos_autorizados: [],
            resultados_utilizados_ids: entrada.resultados.map((r: {subtarefa_id:string}) => r.subtarefa_id), motivo_silencio: null }) };
        }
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
        if (req.systemPrompt === PORTA_SAIDA_PROMPT) {
          const baloes = ((JSON.parse(req.userPrompt).baloes_escritos ?? []) as { indice: number }[]);
          return { tokensEntrada: 1, tokensSaida: 1, dados: req.schema.parse({ decisoes: baloes.map(() => 'enviar' as const), motivos: [] }) };
        }
        if (req.systemPrompt === 'text_chat md') {
          return {
            tokensEntrada: 30,
            tokensSaida: 20,
            dados: req.schema.parse({
              baloes_whatsapp: [{ texto: 'Pronto, conferi tudo.', papel: 'contexto' }],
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
        if (corpo.workflow_spec.subtarefa_id.endsWith('sub-c')) {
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
      ordemValidacao.indexOf('t1-sub-c') > ordemValidacao.indexOf('t1-sub-a'),
      `ordem inesperada: ${ordemValidacao.join(',')}`
    );
    // sub-c recebeu o resultado validado de sub-a no contexto
    assert.equal((depsRecebidasPorC as { subtarefa_id: string }[])[0]?.subtarefa_id, 't1-sub-a');
  });

  it('turno novo depende de trabalho em andamento de outro turno da mesma conversa (sem fila serial)', async () => {
    const inicios: Record<string, number> = {};
    const fins: Record<string, number> = {};
    let depsDeX: unknown[] = [];
    let estadoVistoNoTurno2: unknown = null;
    const sub = (id: string, deps: string[]) => ({
      id,
      titulo: id,
      papel: 'p',
      objetivo: `obj ${id}`,
      permissoes: ['ler'],
      tools_solicitadas: [],
      resultado_esperado: 'r',
      rubrica: [{ id: 'R1', criterio: 'c', obrigatorio: true, evidencia_exigida: 'texto_calculado', como_verificar: 'v' }],
      depende_de: deps,
      max_tentativas: 1
    });
    const plano = (texto: string, subs: ReturnType<typeof sub>[]) => ({
      analise_pedido: 'a',
      estrategia: 'e',
      exige_confirmacao_humana: false,
      atribuicoes: [
        {
          id: 'atr',
          mensagens_referentes: [texto],
          tipo: 'demanda_servico_com_acao',
          destino: 'subagente',
          orientacao_natural: 'o',
          subtarefa_id: subs[0]!.id
        }
      ],
      subtarefas: subs
    });
    const modelo: PortaModeloJson = {
      async gerarJson(req) {
        if (req.systemPrompt === 'planner md' && req.userPrompt.includes('"fase":"planejar_continuidade"')) { throw new Error('planner não deve ser chamado na continuidade');
          const entrada = JSON.parse(req.userPrompt);
          return { tokensEntrada: 10, tokensSaida: 10, dados: req.schema.parse({ falar: true,
            orientacao_text_chat: 'Comunique o resultado validado sem repetir a abertura.', fatos_autorizados: [],
            resultados_utilizados_ids: entrada.resultados.map((r: {subtarefa_id:string}) => r.subtarefa_id), motivo_silencio: null }) };
        }
        if (req.systemPrompt === 'planner md') {
          const corpo = JSON.parse(req.userPrompt) as { pedido_consolidado: string; estado_trabalho: unknown };
          if (corpo.pedido_consolidado === 'primeiro') {
            return { tokensEntrada: 1, tokensSaida: 1, dados: req.schema.parse(plano('primeiro', [sub('sub-a', [])])) };
          }
          estadoVistoNoTurno2 = corpo.estado_trabalho;
          return { tokensEntrada: 1, tokensSaida: 1, dados: req.schema.parse(plano('segundo', [sub('sub-x', ['t1-sub-a'])])) };
        }
        if (req.systemPrompt === 'validador md') {
          const corpo = JSON.parse(req.userPrompt) as { entrega_subagente: { subtarefa_id: string } };
          return {
            tokensEntrada: 1,
            tokensSaida: 1,
            dados: req.schema.parse({
              subtarefa_id: corpo.entrega_subagente.subtarefa_id,
              confianca: 'alta',
              avaliacao_rubrica: [{ rubric_id: 'R1', passou: true, valido_na_fonte: true, motivo: 'ok' }],
              itens_aprovados_ids: [],
              rubrics_aprovadas_ids: ['R1'],
              lacunas: [],
              instrucao_follow_up: null
            })
          };
        }
        if (req.systemPrompt === PORTA_SAIDA_PROMPT) {
          const baloes = ((JSON.parse(req.userPrompt).baloes_escritos ?? []) as { indice: number }[]);
          return { tokensEntrada: 1, tokensSaida: 1, dados: req.schema.parse({ decisoes: baloes.map(() => 'enviar' as const), motivos: [] }) };
        }
        if (req.systemPrompt === 'text_chat md') {
          return {
            tokensEntrada: 1,
            tokensSaida: 1,
            dados: req.schema.parse({ baloes_whatsapp: [{ texto: 'ok', papel: 'contexto' }], aguardando_confirmacao_hitl: false, idempotency_key: 'k' })
          };
        }
        const corpo = JSON.parse(req.userPrompt) as { workflow_spec: { subtarefa_id: string }; resultados_dependencias: unknown[] };
        const id = corpo.workflow_spec.subtarefa_id;
        inicios[id] = Date.now();
        if (id === 't1-sub-a') await new Promise(r => setTimeout(r, 120));
        if (id === 't2-sub-x') depsDeX = corpo.resultados_dependencias;
        fins[id] = Date.now();
        return {
          tokensEntrada: 1,
          tokensSaida: 1,
          dados: req.schema.parse({
            subtarefa_id: id,
            tentativa_atual: 1,
            status: 'concluido',
            resumo_execucao: `Feito ${id}`,
            achados: [],
            evidencias: [],
            autochecagem_rubrica: [{ rubric_id: 'R1', atendido: true }]
          })
        };
      }
    };
    const checkpointer = new CheckpointerHarness();
    const base = { thread_id: 'th-par', tenant_id: 'clinica-1', remetente_whatsapp: '5511999990000' };
    const deps = { modelo, checkpointer, fontes: criarFontesDominioEmMemoria(), prompts: PROMPTS_TESTE };
    const turno = (texto: string, id: string) => ({
      ...base,
      mensagens_acumuladas: [{ message_id: id, timestamp: '2026-11-28T20:00:00Z', texto, tipo: 'texto' as const }],
      texto_consolidado: texto
    });
    const p1 = executarHarnessFluxo(turno('primeiro', 'm1'), deps);
    await new Promise(r => setTimeout(r, 40));
    const p2 = executarHarnessFluxo(turno('segundo', 'm2'), deps);
    const [r1, r2] = await Promise.all([p1, p2]);

    assert.equal(r1.ok, true);
    assert.equal(r2.ok, true);
    // turno 2 viu o trabalho do turno 1 em andamento no estado do Planner
    const emAndamento = (estadoVistoNoTurno2 as { em_andamento: { subtarefa_id: string }[] }).em_andamento;
    assert.equal(emAndamento[0]?.subtarefa_id, 't1-sub-a');
    // e esperou o resultado dele antes de iniciar (dependência entre turnos)
    assert.ok(inicios['t2-sub-x']! >= fins['t1-sub-a']!, 'sub-x iniciou antes de sub-a terminar');
    assert.equal((depsDeX as { subtarefa_id: string }[])[0]?.subtarefa_id, 't1-sub-a');
    // fila não é serial: o turno 2 começou o planner enquanto o 1 ainda rodava
    const estado = checkpointer.obterEstadoTrabalho('th-par');
    assert.equal(estado.finalizado.length, 2);
  });

  it('descarta resposta direta se o contexto muda durante o text_chat e o próximo planner recebe o pedido pendente', async () => {
    const checkpointer = new CheckpointerHarness();
    const enviadas: string[] = [];
    const entradasTextChat: Array<Record<string, unknown>> = [];
    const entradasPlanner: string[] = [];
    const modelo: PortaModeloJson = {
      async gerarJson(req) {
        if (req.systemPrompt === 'planner md') {
          entradasPlanner.push(req.userPrompt);
          return {
            tokensEntrada: 1,
            tokensSaida: 1,
            dados: req.schema.parse({
              analise_pedido: 'Resposta direta.',
              classificacao_assunto: 'fora_de_escopo_pessoal',
              modo_execucao: 'responder_direto',
              orientacao_resposta_direta: 'Responder em uma frase.',
              entrega_text_chat: {
                fatos_autorizados: ['resposta de teste'],
                proibido_afirmar: ['consulta real disponível'],
                perguntas: [],
                valores_para_copiar: [],
                ordem_semantica: ['responder a pergunta atual'],
                acao_se_contexto_mudou: 'replanejar'
              },
              estrategia: 'Sem subagente.',
              exige_confirmacao_humana: false,
              subtarefas: []
            })
          };
        }
        if (req.systemPrompt === PORTA_SAIDA_PROMPT) {
          const baloes = ((JSON.parse(req.userPrompt).baloes_escritos ?? []) as { indice: number }[]);
          return { tokensEntrada: 1, tokensSaida: 1, dados: req.schema.parse({ decisoes: baloes.map(() => 'enviar' as const), motivos: [] }) };
        }
        if (req.systemPrompt === 'text_chat md') {
          const entrada = JSON.parse(req.userPrompt) as Record<string, unknown>;
          entradasTextChat.push(entrada);
          // Simula o contratante mandando mensagem enquanto a resposta era gerada.
          checkpointer.registrarMensagemMemoria('th-stale', 'contratante', 'mudou o assunto');
          return {
            tokensEntrada: 1,
            tokensSaida: 1,
            dados: req.schema.parse({
              baloes_whatsapp: [{ texto: 'resposta obsoleta', papel: 'contexto' }],
              aguardando_confirmacao_hitl: false,
              idempotency_key: 'k-stale'
            })
          };
        }
        throw new Error(`prompt inesperado: ${req.systemPrompt}`);
      }
    };

    const res = await executarHarnessFluxo(
      {
        thread_id: 'th-stale',
        tenant_id: 'clinica-1',
        remetente_whatsapp: '5551993904763',
        mensagens_acumuladas: [{ message_id: 'm1', timestamp: '2026-11-28T15:01:00Z', texto: 'pergunta', tipo: 'texto' }],
        texto_consolidado: 'pergunta'
      },
      {
        modelo,
        checkpointer,
        fontes: criarFontesDominioEmMemoria(),
        prompts: PROMPTS_TESTE,
        canalEvolution: {
          async enviarTexto({ texto }) {
            enviadas.push(texto);
            return { ok: true };
          }
        }
      }
    );

    assert.equal(res.ok, true);
    assert.equal(res.interrompidoPorContexto, true);
    assert.equal(enviadas.length, 0);
    const estado = checkpointer.obterOuCriar('th-stale');
    assert.equal(estado.visual.statusPorNo.text_chat, 'interrupted');
    assert.deepEqual(checkpointer.obterPedidosSemResposta('th-stale').map(p => p.pedido), ['pergunta']);
    // O turno seguinte (da mensagem nova) recebe o pedido descartado no contexto comum.
    const deps2 = { modelo, checkpointer: new CheckpointerHarness(), fontes: criarFontesDominioEmMemoria(), prompts: PROMPTS_TESTE };
    deps2.checkpointer.registrarPedidoSemResposta('th-stale', 'm1', 'pergunta');
    await executarHarnessFluxo({ thread_id: 'th-stale', tenant_id: 'clinica-1', remetente_whatsapp: '5551993904763', mensagens_acumuladas: [{ message_id: 'm2', timestamp: '2026-11-28T15:02:00Z', texto: 'mudou o assunto', tipo: 'texto' }], texto_consolidado: 'mudou o assunto' }, deps2).catch(() => undefined);
    const plano2 = JSON.parse(entradasPlanner.at(-1)!.split('\n')[0]!) as { contexto_comum: { dinamico: { pedidos_sem_resposta: Array<{ pedido: string }> } } };
    assert.deepEqual(plano2.contexto_comum.dinamico.pedidos_sem_resposta.map(p => p.pedido), ['pergunta']);
    const entrada = entradasTextChat[0]!;
    const comum = entrada.contexto_comum as {
      estavel: { usuario_atual: { remetente_whatsapp: string } };
      dinamico: { estado_conta: { whatsapp_web_conectado: boolean } };
      frescura: { versao_contexto: number };
    };
    assert.equal(comum.estavel.usuario_atual.remetente_whatsapp, '5551993904763');
    assert.equal(comum.dinamico.estado_conta.whatsapp_web_conectado, false);
    assert.equal(typeof comum.frescura.versao_contexto, 'number');
    assert.deepEqual((entrada.entrega_text_chat as { proibido_afirmar: string[] }).proibido_afirmar, ['consulta real disponível']);
  });

  it('também não envia quando o contrato pede só descartar a fala obsoleta', async () => {
    const checkpointer = new CheckpointerHarness();
    const enviadas: string[] = [];
    const modelo: PortaModeloJson = {
      async gerarJson(req) {
        if (req.systemPrompt === 'planner md') {
          return {
            tokensEntrada: 1,
            tokensSaida: 1,
            dados: req.schema.parse({
              analise_pedido: 'Resposta direta.',
              classificacao_assunto: 'fora_de_escopo_pessoal',
              modo_execucao: 'responder_direto',
              orientacao_resposta_direta: 'Responder em uma frase.',
              entrega_text_chat: {
                fatos_autorizados: ['resposta de teste'],
                proibido_afirmar: [],
                perguntas: [],
                valores_para_copiar: [],
                ordem_semantica: ['responder a pergunta atual'],
                acao_se_contexto_mudou: 'descartar_fala'
              },
              estrategia: 'Sem subagente.',
              exige_confirmacao_humana: false,
              subtarefas: []
            })
          };
        }
        checkpointer.registrarMensagemMemoria('th-stale-discard', 'contratante', 'só mudou a forma necessária');
        return {
          tokensEntrada: 1,
          tokensSaida: 1,
          dados: req.schema.parse({
            baloes_whatsapp: [{ texto: 'resposta obsoleta', papel: 'contexto' }],
            aguardando_confirmacao_hitl: false,
            idempotency_key: 'k-discard'
          })
        };
      }
    };

    const res = await executarHarnessFluxo(
      {
        thread_id: 'th-stale-discard',
        tenant_id: 'clinica-1',
        remetente_whatsapp: '5551993904763',
        mensagens_acumuladas: [{ message_id: 'm1', timestamp: '2026-11-28T15:01:00Z', texto: 'pergunta', tipo: 'texto' }],
        texto_consolidado: 'pergunta'
      },
      {
        modelo,
        checkpointer,
        fontes: criarFontesDominioEmMemoria(),
        prompts: PROMPTS_TESTE,
        canalEvolution: {
          async enviarTexto({ texto }) {
            enviadas.push(texto);
            return { ok: true };
          }
        }
      }
    );

    assert.equal(res.interrompidoPorContexto, true);
    assert.equal(enviadas.length, 0);
    assert.equal(checkpointer.obterOuCriar('th-stale-discard').visual.statusPorNo.text_chat, 'interrupted');
  });
});
