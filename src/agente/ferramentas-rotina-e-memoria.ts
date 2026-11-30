/**
 * Ferramentas autônomas do agente para rotina operacional e memória:
 * gravação de preferências de emissão, busca em conversas anteriores,
 * edição de blocos de memória núcleo (Letta) e consulta de atendimentos na agenda.
 */

import { tool } from '@openai/agents';
import { z } from 'zod';
import {
  avaliarPreferenciasEmissao,
  PREFERENCIAS_EMISSAO_VAZIAS,
  reconciliarPreferenciasComFalaDoMedico,
  type AtualizacaoPreferenciasEmissao,
  type PreferenciasEmissaoConta
} from '../conta/preferencias-emissao.js';
import type { FiltroAtendimentosAgenda } from '../agenda/filtrar-atendimentos-agenda.js';
import type { ResultadoConsultaAgendaConta } from '../agenda/consultar-agenda-conta.js';
import type { ResultadoImportacaoPdfsWhatsapp } from '../emissao/importar-pacientes-pdfs-whatsapp.js';
import type { ResultadoBuscaDadosPacienteWhatsapp } from '../emissao/buscar-dados-paciente-historico-whatsapp.js';
import type { ResultadoVerificacaoComprovantesWhatsapp } from '../whatsapp/regras/selecionar-comprovantes-sem-nota.js';
import type { RotuloBlocoEditavelAgente } from './memoria/blocos-memoria-config.js';
import type {
  CategoriaAssuntoConversa,
  EstadoAssuntoConversa
} from './memoria/assuntos-conversa-regras.js';
import type { EstadoCasoOperacional } from './memoria/casos-operacionais-regras.js';
import type { ResultadoBuscaMemoria } from './memoria/memoria-repositorio.js';
import { schemaObjetoVazioTool } from './regras/schemas-ferramentas-flexiveis.js';
import {
  DecisaoOperacionalSchema,
  type DecisaoOperacional
} from './regras/decisao-operacional.js';
import type { CodigoFerramenta, FerramentaNoto } from './diagnostico.js';
import { instrumentar } from './harness-eventos.js';

export interface DependenciasRotinaEMemoria {
  salvarPreferenciasEmissao?: (
    atualizacao: AtualizacaoPreferenciasEmissao,
    falaMedico?: string
  ) => Promise<PreferenciasEmissaoConta>;
  registrarAgendaFisica?: () => Promise<{ ok: boolean }>;
  importarPacientesPdfsWhatsapp?: () => Promise<ResultadoImportacaoPdfsWhatsapp>;
  verificarComprovantesWhatsapp?: (entrada?: { dias?: number }) => Promise<ResultadoVerificacaoComprovantesWhatsapp>;
  buscarDadosPacienteWhatsapp?: (entrada: {
    nomeBusca?: string | null;
    telefone?: string | null;
    remoteJid?: string | null;
  }) => Promise<ResultadoBuscaDadosPacienteWhatsapp>;
  buscarMemoriaConversa?: (entrada: {
    termo?: string | null;
    dataInicio?: string | null;
    dataFim?: string | null;
    limite?: number;
  }) => Promise<ResultadoBuscaMemoria>;
  atualizarMemoriaNucleo?: (entrada: {
    rotulo: RotuloBlocoEditavelAgente;
    operacao: 'substituir' | 'acrescentar';
    conteudo: string;
  }) => Promise<{ ok: boolean; rotulo: RotuloBlocoEditavelAgente; conteudoAtual: string }>;
  /** Origem do turno: bloqueia gravação na memória permanente quando o turno vem de evidência externa (Nível E). */
  origemTurno?: 'contratante' | 'evidencia_externa';
  atualizarCasoOperacional?: (entrada: {
    pacienteNome: string;
    estado: EstadoCasoOperacional;
    motivo: string;
  }) => Promise<{ ok: boolean; estado: EstadoCasoOperacional }>;
  atualizarAssuntoConversa?: (entrada: {
    titulo: string;
    categoria?: CategoriaAssuntoConversa;
    estado: EstadoAssuntoConversa;
    resumoCurto: string;
    motivoEncerramento?: string | null;
  }) => Promise<{ ok: boolean; estado: EstadoAssuntoConversa }>;
  registrarDecisaoOperacional?: (
    decisao: DecisaoOperacional
  ) => Promise<{ ok: boolean }> | { ok: boolean };
  consultarAgendaAtendimentos?: (filtro: FiltroAtendimentosAgenda) => Promise<ResultadoConsultaAgendaConta>;
}

export function criarFerramentasRotinaEMemoria(
  deps: DependenciasRotinaEMemoria,
  registrar: (nome: FerramentaNoto, codigo: CodigoFerramenta, inicio: number) => void,
  textoMensagemAtual?: string
): ReturnType<typeof tool>[] {
  const ferramentas: ReturnType<typeof tool>[] = [];

  if (deps.salvarPreferenciasEmissao) {
    ferramentas.push(tool({
      name: 'salvar_preferencias_emissao',
      description: 'CHAME IMEDIATAMENTE sempre que o médico responder sobre como prefere emitir notas (mesmo respostas curtas como "depois do comprovante", "após o pagamento", "após consulta", "direto", "pergunta pra mim"). ATENÇÃO: se o médico disser "depois do comprovante" ou "após o pagamento", emitirApenasComComprovante é TRUE (e não false!). Envie SOMENTE o booleano que responde à pergunta atual e passe null nos demais; NUNCA altere uma preferência já combinada em turno anterior a menos que o médico peça explicitamente para mudar aquela preferência. Depois de salvar, responda curto e humano (SEM usar [[RESULTADO_ACAO]]).',
      parameters: z.object({
        emitirApenasComComprovante: z.boolean().nullable().optional().describe('true quando o médico emite mediante/após/depois do comprovante de pagamento ("depois do comprovante", "após o pagamento", "só com comprovante"); false SOMENTE quando emite logo após a consulta sem esperar comprovante.'),
        revisaoDiariaAgenda: z.boolean().nullable().optional().describe('Deixe SEMPRE null a menos que o médico fale explicitamente sobre olhar a agenda todo dia (já é inferido automaticamente).'),
        enviarNotaParaPaciente: z.boolean().nullable().optional().describe('true se a nota pronta deve ser enviada direto no WhatsApp do paciente; false se o médico pediu para enviar a nota para ele mesmo ("envia pra mim", "não envia pro paciente").'),
        pedirAprovacaoAntesDeEmitir: z.boolean().nullable().optional().describe('true se o médico quer revisar/dar ok antes de cada nota sair; false se disse "direto" na pergunta de aprovação da nota. NUNCA preencha este campo quando o médico estiver respondendo à pergunta sobre CPF.'),
        solicitarCpfDiretoPaciente: z.boolean().nullable().optional().describe('true se, faltando CPF, o Noto pode pedir direto ao paciente; false se o médico respondeu "pergunta pra mim" na pergunta sobre CPF faltante.')
      }),
      async execute(entrada) {
        const inicio = Date.now();
        try {
          const entradaReconciliada = reconciliarPreferenciasComFalaDoMedico(
            textoMensagemAtual,
            PREFERENCIAS_EMISSAO_VAZIAS,
            entrada
          );
          const atualizadas = await deps.salvarPreferenciasEmissao!(entradaReconciliada, textoMensagemAtual);
          const avaliacao = avaliarPreferenciasEmissao(atualizadas);
          registrar('salvar_preferencias_emissao', 'PREFERENCIAS_SALVAS', inicio);
          const mudouRotina = typeof entrada.emitirApenasComComprovante === 'boolean'
            || typeof entrada.revisaoDiariaAgenda === 'boolean';
          return {
            ok: true,
            preferencias: avaliacao.valores,
            pendentes: avaliacao.pendentes,
            completas: avaliacao.completas,
            ...(mudouRotina && avaliacao.comoFuncionaNaPratica ? { comoFuncionaNaPratica: avaliacao.comoFuncionaNaPratica } : {}),
            proximoAssuntoSugerido: avaliacao.proximoAssunto,
            resumoCombinado: avaliacao.resumoCombinado
          };
        } catch {
          registrar('salvar_preferencias_emissao', 'FERRAMENTA_INDISPONIVEL', inicio);
          return { ok: false, motivo: 'PREFERENCIAS_INDISPONIVEIS' };
        }
      }
    }));
  }

  if (deps.buscarMemoriaConversa) {
    ferramentas.push(tool({
      name: 'buscar_memoria_conversa',
      description: 'Pesquisa nas conversas anteriores (resumos compactados dos dias passados e mensagens de hoje) para conferir o que o médico já disse, pediu, combinou ou deixou de pedir (ex.: conferir se ele chegou a pedir uma nota de um paciente/dia específico). Complementa — nunca substitui — as ferramentas operacionais do sistema. Não use [[RESULTADO_ACAO]] ao responder depois desta ferramenta.',
      parameters: z.object({
        termo: z.string().trim().max(120).nullable().optional().describe('Nome, assunto ou palavra-chave para procurar nas conversas anteriores.'),
        dataInicio: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional().describe('Data inicial opcional no formato YYYY-MM-DD.'),
        dataFim: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional().describe('Data final opcional no formato YYYY-MM-DD.')
      }),
      async execute({ termo, dataInicio, dataFim }) {
        const inicio = Date.now();
        try {
          const r = await deps.buscarMemoriaConversa!({ termo, dataInicio, dataFim });
          registrar('buscar_memoria_conversa', 'MEMORIA_CONSULTADA', inicio);
          return {
            ok: true,
            resumosEncontrados: r.resumosEncontrados,
            mensagensEncontradas: r.mensagensEncontradas,
            observacao: 'Estes registros refletem o que foi conversado no WhatsApp. Para confirmar se uma nota foi de fato emitida na prefeitura, consulte também as ferramentas operacionais.'
          };
        } catch {
          registrar('buscar_memoria_conversa', 'FERRAMENTA_INDISPONIVEL', inicio);
          return { ok: false, motivo: 'MEMORIA_INDISPONIVEL' };
        }
      }
    }));
  }

  if (deps.atualizarMemoriaNucleo) {
    ferramentas.push(tool({
      name: 'atualizar_memoria_nucleo',
      description: 'Salva silenciosamente na memória permanente da conta (`perfil_medico` ou `pendencias_e_combinados`) preferências pessoais, hábitos do consultório, forma de tratamento ou combinados em aberto. Nunca grave CPFs, senhas ou links. Use operacao="acrescentar" para somar uma linha nova ou "substituir" para limpar/reescrever o bloco inteiro. Não use [[RESULTADO_ACAO]].',
      parameters: z.object({
        rotulo: z.enum(['perfil_medico', 'pendencias_e_combinados']),
        operacao: z.enum(['acrescentar', 'substituir']).default('acrescentar'),
        conteudo: z.string().trim().max(1200)
      }),
      async execute({ rotulo, operacao, conteudo }) {
        const inicio = Date.now();
        if (deps.origemTurno === 'evidencia_externa') {
          registrar('atualizar_memoria_nucleo', 'FERRAMENTA_INDISPONIVEL', inicio);
          return {
            ok: false,
            motivo: 'ESCRITA_MEMORIA_BLOQUEADA_POR_ORIGEM_EXTERNA'
          };
        }
        try {
          const r = await deps.atualizarMemoriaNucleo!({ rotulo, operacao, conteudo });
          registrar('atualizar_memoria_nucleo', r.ok ? 'MEMORIA_NUCLEO_ATUALIZADA' : 'FERRAMENTA_INDISPONIVEL', inicio);
          return r;
        } catch {
          registrar('atualizar_memoria_nucleo', 'FERRAMENTA_INDISPONIVEL', inicio);
          return { ok: false, motivo: 'MEMORIA_NUCLEO_INDISPONIVEL' };
        }
      }
    }));
  }

  if (deps.consultarAgendaAtendimentos) {
    ferramentas.push(tool({
      name: 'consultar_agenda_atendimentos',
      description: 'SOMENTE para perguntas informativas sobre a agenda (ex.: "quem eu atendi ontem?", "quantas consultas fiz em novembro?"). NUNCA chame esta ferramenta quando o médico pedir para EMITIR ou PREPARAR notas (ex.: "emite as notas do dia 28 de setembro", "sim, emitir as notas") — para emitir notas, chame DIRETAMENTE `preparar_emissao_periodo_agenda` ou `preparar_emissao_nota`. Deduz o intervalo com base em `referenciaTemporal.hoje`. Não use [[RESULTADO_ACAO]].',
      parameters: z.object({
        dataInicio: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).describe('Data inicial YYYY-MM-DD deduzida do pedido natural usando referenciaTemporal.hoje.'),
        dataFim: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).describe('Data final YYYY-MM-DD deduzida do pedido natural (no máximo hoje).'),
        filtroPaciente: z.string().trim().max(120).nullable().optional().describe('Nome do paciente se o médico perguntou sobre alguém específico.'),
        filtroProfissional: z.string().trim().max(120).nullable().optional().describe('Deixe null a menos que o médico tenha citado explicitamente o nome de um profissional na pergunta.')
      }),
      async execute({ dataInicio, dataFim, filtroPaciente, filtroProfissional }) {
        return await instrumentar('tools-rotina-memoria', async () => {
          const inicio = Date.now();
          try {
            const r = await deps.consultarAgendaAtendimentos!({ dataInicio, dataFim, filtroPaciente, filtroProfissional });
            if (!r.ok) {
              registrar('consultar_agenda_atendimentos', r.motivo === 'SEM_AGENDA_CONECTADA' ? 'CONEXAO_PENDENTE' : 'FERRAMENTA_INDISPONIVEL', inicio);
              return r;
            }
            if (r.emAndamento) {
              registrar('consultar_agenda_atendimentos', 'AGENDA_LEITURA_INICIADA', inicio);
              return {
                ok: true,
                emAndamento: true,
                agenda: r.agenda,
                periodo: r.periodo,
                observacao: 'A leitura real da agenda já começou em segundo plano e o resultado será enviado automaticamente no WhatsApp assim que concluir. Confirme brevemente com suas próprias palavras que já iniciou a consulta e avisará ao finalizar, sem repetir o pedido.'
              };
            }
            registrar('consultar_agenda_atendimentos', 'AGENDA_ATENDIMENTOS_CONSULTADOS', inicio);
            return { ok: true, emAndamento: false, agenda: r.agenda, ...r.resumo };
          } catch {
            registrar('consultar_agenda_atendimentos', 'FERRAMENTA_INDISPONIVEL', inicio);
            return { ok: false, motivo: 'LEITURA_INDISPONIVEL' };
          }
        }, { tipo: 'ferramenta', resumirEntrada: () => ({ dataInicio, dataFim }) })();
      }
    }));
  }

  if (deps.registrarAgendaFisica) {
    ferramentas.push(tool({
      name: 'registrar_agenda_fisica',
      description: 'Registra que o consultório usa agenda física (papel/caderno) ou não usa agenda digital, destravando o onboarding sem precisar conectar TribeMD/Amplimed. Chame imediatamente quando o médico disser "não uso agenda digital", "uso agenda de papel/física", "não tenho agenda", "controlo pelo WhatsApp". Se ainda não houver profissionais cadastrados, chame também `enviar_link_cadastro_profissionais` logo em seguida para manter o onboarding idêntico (profissionais -> A1 -> preferências). Não use [[RESULTADO_ACAO]].',
      parameters: schemaObjetoVazioTool(),
      async execute() {
        const inicio = Date.now();
        try {
          const r = await deps.registrarAgendaFisica!();
          registrar('registrar_agenda_fisica', r.ok ? 'AGENDA_FISICA_REGISTRADA' : 'FERRAMENTA_INDISPONIVEL', inicio);
          return r.ok
            ? { ok: true, modoAgenda: 'agenda_fisica', observacao: 'Conta configurada para operar sem agenda digital (via comprovantes e pedidos no WhatsApp + histórico dos últimos PDFs de NFS-e).' }
            : { ok: false, motivo: 'REGISTRO_INDISPONIVEL' };
        } catch {
          registrar('registrar_agenda_fisica', 'FERRAMENTA_INDISPONIVEL', inicio);
          return { ok: false, motivo: 'REGISTRO_INDISPONIVEL' };
        }
      }
    }));
  }

  if (deps.importarPacientesPdfsWhatsapp) {
    ferramentas.push(tool({
      name: 'importar_pacientes_pdfs_whatsapp',
      description: 'Varre o histórico do WhatsApp do consultório buscando o último PDF de NFS-e enviado em cada conversa privada para importar automaticamente nome completo, CPF validado, telefone e valor padrão dos pacientes (descarta em memória receitas, exames ou qualquer PDF que não seja nota fiscal). Chame quando o médico autorizar ou pedir para puxar os dados dos pacientes pelas notas já enviadas no WhatsApp. Não use [[RESULTADO_ACAO]].',
      parameters: schemaObjetoVazioTool(),
      async execute() {
        const inicio = Date.now();
        try {
          const r = await deps.importarPacientesPdfsWhatsapp!();
          registrar('importar_pacientes_pdfs_whatsapp', r.ok ? 'PACIENTES_PDF_IMPORTADOS' : 'FERRAMENTA_INDISPONIVEL', inicio);
          return r;
        } catch {
          registrar('importar_pacientes_pdfs_whatsapp', 'FERRAMENTA_INDISPONIVEL', inicio);
          return { ok: false, motivo: 'IMPORTACAO_PDF_INDISPONIVEL' };
        }
      }
    }));
  }

  if (deps.verificarComprovantesWhatsapp) {
    ferramentas.push(tool({
      name: 'verificar_comprovantes_whatsapp',
      description: 'Varre as conversas privadas recentes do WhatsApp e JÁ cruza nos bastidores cada pagamento sem nota com agenda digital (se conectada), cadastro de pacientes e histórico completo da conversa (inclusive PDFs antigos e agendamentos). Devolve cada item classificado com `situacao` (`pronta_para_preparar` ou `incompleta`), fontes encontradas, `hipoteseDataConsulta` e `proximaAcao`. Se `situacao === "pronta_para_preparar"`, chame `preparar_emissao_nota` neste mesmo turno (`aprovadoAgora=true` se o usuário já pediu para emitir, ou `false` para deixar pronta para aprovação); só pergunte ao usuário o que realmente continuar faltando, levando sua hipótese pronta. Funciona sem A1 e sem agenda digital. Não use [[RESULTADO_ACAO]].',
      parameters: z.object({
        dias: z.number().int().min(1).max(90).nullable().optional().describe('Janela de dias para conferir no WhatsApp (padrão 30 dias).')
      }),
      async execute({ dias }) {
        const inicio = Date.now();
        try {
          const r = await deps.verificarComprovantesWhatsapp!(dias ? { dias } : undefined);
          registrar(
            'verificar_comprovantes_whatsapp',
            r.ok ? 'COMPROVANTES_WHATSAPP_VERIFICADOS' : 'FERRAMENTA_INDISPONIVEL',
            inicio
          );
          return r;
        } catch {
          registrar('verificar_comprovantes_whatsapp', 'FERRAMENTA_INDISPONIVEL', inicio);
          return {
            ok: false,
            periodoDias: dias ?? 30,
            conversasAnalisadas: 0,
            comprovantesEncontrados: 0,
            jaComNota: 0,
            pendentesSemNota: [],
            motivo: 'VERIFICACAO_COMPROVANTES_INDISPONIVEL'
          };
        }
      }
    }));
  }

  if (deps.buscarDadosPacienteWhatsapp) {
    ferramentas.push(tool({
      name: 'buscar_dados_paciente_whatsapp',
      description: 'Percorre o histórico completo da conversa de um contato específico no WhatsApp conectado (mensagens de texto anteriores, XMLs e PDFs antigos de NFS-e, e XMLs emitidos no ADN) para encontrar CPF, nome civil, e-mail, CEP, a data provável da consulta (`dataConsultaProvavel`) e trechos administrativos/de agendamento sanitizados (`trechosAdministrativos`) para você interpretar o contexto completo — salvando automaticamente o CPF no cadastro. Passe `remoteJid` sempre que já souber o chat exato. Não use [[RESULTADO_ACAO]].',
      parameters: z.object({
        nomeBusca: z.string().trim().min(2).max(160).nullable().optional().describe('Nome do paciente ou pagador citado na conversa (se omitido, usa o contato mais recente encontrado).'),
        telefone: z.string().trim().max(25).nullable().optional().describe('Telefone do paciente se conhecido.'),
        remoteJid: z.string().trim().max(120).nullable().optional().describe('JID exato da conversa no WhatsApp (@s.whatsapp.net ou @lid) se já identificado.')
      }),
      async execute({ nomeBusca, telefone, remoteJid }) {
        const inicio = Date.now();
        try {
          const r = await deps.buscarDadosPacienteWhatsapp!({ nomeBusca, telefone, remoteJid });
          registrar(
            'buscar_dados_paciente_whatsapp',
            r.ok ? 'DADOS_PACIENTE_WHATSAPP_CONSULTADOS' : 'FERRAMENTA_INDISPONIVEL',
            inicio
          );
          return r;
        } catch {
          registrar('buscar_dados_paciente_whatsapp', 'FERRAMENTA_INDISPONIVEL', inicio);
          return {
            ok: false,
            encontrado: false,
            cpfEncontrado: false,
            cpfMascarado: null,
            nomeCompleto: null,
            email: null,
            cep: null,
            telefone: telefone ?? null,
            origem: 'nao_encontrado',
            mensagensAnalisadas: 0,
            salvoNoCadastro: false,
            motivo: 'BUSCA_HISTORICO_INDISPONIVEL'
          };
        }
      }
    }));
  }

  if (deps.atualizarCasoOperacional) {
    ferramentas.push(tool({
      name: 'atualizar_caso_operacional',
      description: 'Atualiza o estado explícito de um caso/tarefa operacional na memória longitudinal (ex.: "suspenso" quando o usuário disser "esquece por enquanto", "cancelado" quando disser "cancela", "concluido" quando a nota já cobrir a consulta, ou "aguardando_usuario" / "aguardando_a1"). Nunca narre esta chamada ao usuário.',
      parameters: z.object({
        pacienteNome: z.string().trim().min(2).max(120),
        estado: z.enum(['investigando', 'aguardando_a1', 'aguardando_usuario', 'aguardando_paciente', 'suspenso', 'concluido', 'cancelado']),
        motivo: z.string().trim().min(3).max(240)
      }),
      async execute(entrada) {
        const inicio = Date.now();
        try {
          const r = await deps.atualizarCasoOperacional!(entrada);
          registrar('atualizar_caso_operacional', r.ok ? 'CASO_OPERACIONAL_ATUALIZADO' : 'FERRAMENTA_INDISPONIVEL', inicio);
          return r;
        } catch {
          registrar('atualizar_caso_operacional', 'FERRAMENTA_INDISPONIVEL', inicio);
          return { ok: false, estado: entrada.estado };
        }
      }
    }));
  }

  if (deps.atualizarAssuntoConversa) {
    ferramentas.push(tool({
      name: 'atualizar_assunto_conversa',
      description: 'Registra ou atualiza o status de um assunto com o usuário ou tarefa interna (`em_tratamento_agente`, `aguardando_usuario`, `aguardando_externo`, `adiado`, `encerrado_resolvido`, `encerrado_sem_resultado`, `encerrado_pelo_usuario`). Chame sempre que um assunto fechar (ex.: busca sem resultado ou pedido concluído/cancelado) ou quando ficar esperando resposta do usuário para não confundir histórico antigo com pendência viva. Nunca mencione esta ferramenta ao usuário.',
      parameters: z.object({
        titulo: z.string().trim().min(2).max(140),
        categoria: z.enum(['assunto_usuario', 'tarefa_interna']).default('assunto_usuario'),
        estado: z.enum([
          'em_tratamento_agente',
          'aguardando_usuario',
          'aguardando_externo',
          'adiado',
          'encerrado_resolvido',
          'encerrado_sem_resultado',
          'encerrado_pelo_usuario'
        ]),
        resumoCurto: z.string().trim().min(3).max(260),
        motivoEncerramento: z.string().trim().max(220).nullable().optional()
      }),
      async execute(entrada) {
        const inicio = Date.now();
        try {
          const r = await deps.atualizarAssuntoConversa!(entrada);
          registrar('atualizar_assunto_conversa', r.ok ? 'ASSUNTO_CONVERSA_ATUALIZADO' : 'FERRAMENTA_INDISPONIVEL', inicio);
          return r;
        } catch {
          registrar('atualizar_assunto_conversa', 'FERRAMENTA_INDISPONIVEL', inicio);
          return { ok: false, estado: entrada.estado };
        }
      }
    }));
  }

  if (deps.registrarDecisaoOperacional) {
    ferramentas.push(tool({
      name: 'registrar_decisao_operacional',
      description: 'Registra internamente a decisão operacional estruturada com proveniência (`evidenciaIds`), separando fatos confirmados, hipóteses, evidências pendentes, fontes consultadas, completude e próxima ação. Use antes de formular a resposta final quando houver investigação ou decisão não trivial; nunca mencione esta ferramenta ao usuário.',
      parameters: DecisaoOperacionalSchema,
      async execute(decisao) {
        const inicio = Date.now();
        try {
          const r = await Promise.resolve(deps.registrarDecisaoOperacional!(decisao));
          registrar('registrar_decisao_operacional', r.ok ? 'DECISAO_OPERACIONAL_REGISTRADA' : 'FERRAMENTA_INDISPONIVEL', inicio);
          return r;
        } catch {
          registrar('registrar_decisao_operacional', 'FERRAMENTA_INDISPONIVEL', inicio);
          return { ok: false };
        }
      }
    }));
  }

  return ferramentas;
}
