import type pg from 'pg';
import { createHmac } from 'node:crypto';
import { instrumentar } from './harness-eventos.js';

export type FerramentaNoto = 'continuar_onboarding' | 'registrar_periodo_conferencia' | 'consultar_contexto_conta' | 'consultar_status_agendas' | 'orientar_conexao_agenda' | 'descobrir_profissionais_agenda' | 'solicitar_link_seguro_agenda' | 'consultar_status_entrega_link_agenda' | 'consultar_prontidao_onboarding' | 'orientar_certificado_seguro' | 'confirmar_profissionais_descobertos' | 'confirmar_dados_profissionais' | 'revisar_registro_profissional' | 'solicitar_link_seguro_registro' | 'consultar_panorama_operacional' | 'conferir_atendimentos_e_notas' | 'consultar_estado_onboarding_conta' | 'preparar_link_agenda_inteligente' | 'enviar_link_cadastro_profissionais' | 'enviar_link_certificado_profissional' | 'reconsultar_dados_fiscais_certificado' | 'salvar_preferencias_emissao' | 'buscar_memoria_conversa' | 'atualizar_memoria_nucleo' | 'atualizar_caso_operacional' | 'atualizar_assunto_conversa' | 'registrar_decisao_operacional' | 'consultar_agenda_atendimentos' | 'preparar_emissao_nota' | 'preparar_emissao_periodo_agenda' | 'confirmar_ou_cancelar_emissao' | 'vincular_pagador_secundario' | 'consultar_emissoes_conta' | 'registrar_agenda_fisica' | 'importar_pacientes_pdfs_whatsapp' | 'verificar_comprovantes_whatsapp' | 'buscar_dados_paciente_whatsapp' | 'pesquisar_contexto_whatsapp' | 'pesquisar_contexto_agenda' | 'agendar_retorno_ou_verificacao' | 'listar_ou_cancelar_agendamentos' | 'carregar_capacidade' | 'enviar_print_para_usuario';
export type CodigoFerramenta =
  | 'CONTINUIDADE_SEM_ACAO' | 'CONTINUIDADE_PROCESSADA' | 'PERIODO_REGISTRADO' | 'CONTA_AUTORIZADA' | 'CONTA_NAO_ENCONTRADA'
  | 'STATUS_CONECTADO' | 'STATUS_NAO_CONECTADO' | 'STATUS_PARCIAL'
  | 'STATUS_INDISPONIVEL' | 'INTEGRACAO_NAO_CONFIGURADA' | 'PROFISSIONAL_AMBIGUO'
  | 'PROFISSIONAL_NAO_ENCONTRADO' | 'PROFISSIONAIS_NAO_IDENTIFICADOS' | 'DEPENDENCIA_CONTA'
  | 'DEPENDENCIA_PROFISSIONAL' | 'CONEXAO_EXISTENTE'
  | 'CONEXAO_PENDENTE' | 'FERRAMENTA_INDISPONIVEL' | 'PROFISSIONAIS_ENCONTRADOS'
  | 'SEM_DESCOBERTA' | 'OUTRA_AGENDA' | 'ALVO_AMBIGUO' | 'NOME_NAO_COMPROVADO'
  | 'NAO_AUTORIZOU' | 'ESCLARECIMENTO' | 'LINK_ACEITO_PARA_ENVIO' | 'ENTREGA_CONSULTADA' | 'LINK_ENTREGUE' | 'LINK_LIDO' | 'PRONTIDAO_VERIFICADA' | 'CERTIFICADO_EXISTENTE' | 'CERTIFICADO_PENDENTE' | 'PROFISSIONAIS_CONFIRMADOS' | 'AGENDA_RECUSADA' | 'AGENDA_FORA_DO_FOCO' | 'DEPENDENCIA_CONFIRMACAO' | 'DADOS_PROFISSIONAIS_SALVOS' | 'PANORAMA_FISCAL_CONSULTADO' | 'PANORAMA_FISCAL_INDISPONIVEL' | 'CONFERENCIA_REALIZADA' | 'CONFERENCIA_PENDENTE' | 'TRABALHO_REGISTRADO' | 'TRABALHO_INDISPONIVEL'
  | 'ONBOARDING_CONSULTADO' | 'URL_AGENDA_NAO_ENCONTRADA' | 'PREFERENCIAS_SALVAS' | 'MEMORIA_CONSULTADA' | 'MEMORIA_NUCLEO_ATUALIZADA' | 'AGENDA_ATENDIMENTOS_CONSULTADOS' | 'AGENDA_LEITURA_INICIADA'
  | 'EMISSAO_PREPARADA' | 'EMISSAO_ENFILEIRADA' | 'EMISSAO_PENDENTE_DADOS' | 'EMISSAO_PENDENTE_A1' | 'EMISSAO_CANCELADA' | 'EMISSOES_CONSULTADAS' | 'PAGADOR_SECUNDARIO_SALVO'
  | 'FISCAL_IMPORTADO_ADN' | 'FISCAL_ADN_NAO_ENCONTRADO'
  | 'AGENDA_FISICA_REGISTRADA' | 'PACIENTES_PDF_IMPORTADOS' | 'COMPROVANTES_WHATSAPP_VERIFICADOS' | 'DADOS_PACIENTE_WHATSAPP_CONSULTADOS' | 'PESQUISA_WHATSAPP_CONCLUIDA' | 'PESQUISA_AGENDA_CONCLUIDA'
  | 'ACAO_AGENDADA_REGISTRADA' | 'AGENDAMENTOS_CONSULTADOS' | 'ACAO_AGENDADA_CANCELADA' | 'CAPACIDADE_CARREGADA' | 'PRINT_ENVIADO_USUARIO' | 'CASO_OPERACIONAL_ATUALIZADO' | 'ASSUNTO_CONVERSA_ATUALIZADO' | 'DECISAO_OPERACIONAL_REGISTRADA';
export type CodigoExecucao = 'FALA_FORA_CONTRATO' | 'PERIODO_SEM_FERRAMENTA' | 'RESPOSTA_POR_ESTADO' | 'RESPOSTA' | 'CREDENCIAL_BLOQUEADA'
  | 'SEM_MODELO' | 'LIMITE_PROFISSIONAIS' | 'FALLBACK_MODELO' | 'SEM_RESPOSTA' | 'ENTRADA_VAZIA' | 'RESPOSTA_BLOQUEADA' | 'CONFIRMACAO_SEM_FERRAMENTA';

export interface EventoFerramenta {
  nome: FerramentaNoto;
  codigo: CodigoFerramenta;
  duracaoMs: number;
}
export interface DiagnosticoAgente {
  codigo: CodigoExecucao;
  ferramentas: EventoFerramenta[];
  uso: {
    requisicoes: number | null;
    tokensEntrada: number | null;
    tokensSaida: number | null;
    tokensTotal: number | null;
  };
  duracaoMs: number;
  rejeicaoPeriodo?: {
    motivo: 'INTERVALO_OU_MULTIPLAS_DATAS'|'DATA_NAO_IDENTIFICADA'|'DATA_INVALIDA'|'DATA_FUTURA'|'ANO_NECESSARIO_PARA_SUBSTITUIR'|
      'MULTIPLOS_ANOS'|'DATA_NEGADA'|'DATA_SEM_ESCOPO_CLARO'|'ANO_DIVERGENTE';
  };
  contratoFala?:'VALIDO'|'INVALIDO';
  rejeicaoFala?:'JSON_INVALIDO'|'FORMATO_INVALIDO'|'FATOS_DIVERGENTES'|'ACOES_DIVERGENTES'|'FATOS_E_ACOES_DIVERGENTES'|'RUNNER_INTERROMPIDO'|'AFIRMACAO_SEM_EVIDENCIA';
  continuidade?:{
    intencoes:string[];
    camposConfirmados:('crm'|'rqe')[];
    alvoValido:boolean;
    comparacaoCrm:'NAO_INFORMADO'|'NAO_AVALIADO'|'COINCIDE'|'DIVERGE';
    comparacaoRqe:'NAO_INFORMADO'|'NAO_AVALIADO'|'COINCIDE'|'DIVERGE';
    revisao:'NAO_SOLICITADA'|'ALVO_INVALIDO'|'INTENCOES_CONFLITANTES'|'CRM_NAO_AUTORIZADO'|'REGISTRO_DIVERGENTE'|'JA_CONFIRMADO'|'EXECUTADA_SUCESSO'|'EXECUTADA_FALHA';
    certificado:'NAO_SOLICITADO'|'ALVO_INVALIDO'|'PREPARADO'|'VALIDO'|'RECUSADO';
    acoesConcluidas:string[];
  };
  falha?: { natureza: 'ABORT_SIGNAL'|'MAX_TURNS'|'FALHA_RUNNER' };
  /** Snapshot de entrada usado pelo agente, sem nomes, datas, IDs ou conteúdo livre. */
  estadoOnboarding?:{
    vinculoConfirmadoNaConta:boolean;
    perguntaPendente:'AUSENTE'|'agenda'|'profissional'|'confirmar_profissional'|'periodo'|null;
    periodoRegistrado:boolean;
    crmAdiado:boolean;
    ferramentaPeriodoObrigatoria:boolean;
    ferramentaContinuidadeObrigatoria:boolean;
  };
  /** Apenas forma verificada da pendência: sem nomes, telefone ou IDs. */
  estadoVinculo?: {
    fase:'AUSENTE'|'DESCOBERTA_PENDENTE'|'CONFIRMACAO_PENDENTE'|'VINCULO_CONFIRMADO';
    fonte:'AUSENTE'|'tribemd'|'amplimed';
    quantidadeNomes:number;
    ferramentaObrigatoria:boolean;
  };
}
export interface DiagnosticoMensagem {
  tipo: 'noto_agent_execucao';
  versao: 1;
  mensagemRef: string;
  respostaRef: string;
  linkCertificado?:{produzidos:number;nosBaloes:number;aceitosApi:number};
  conta: 'CADASTRADA' | 'SEM_CADASTRO';
  envio: 'ENVIADO' | 'FALHOU';
  agente: DiagnosticoAgente;
}

/** Somente correlação pseudônima com HMAC. Não armazenar telefone, ID bruto,
 * entrada, resposta, nomes, argumentos de ferramentas ou payload da IA. */
export function referenciaDiagnostica(segredo: string, tipo: 'mensagem' | 'resposta', partes: readonly string[]): string {
  const h = createHmac('sha256', segredo);
  h.update(JSON.stringify([tipo, ...partes]));
  return h.digest('hex').slice(0, 24);
}

export function semUso(): DiagnosticoAgente['uso'] {
  return { requisicoes: null, tokensEntrada: null, tokensSaida: null, tokensTotal: null };
}

const registrarDiagnosticoAuditoriaImpl = instrumentar(
  'observabilidade-diagnostico',
  async function registrarDiagnosticoBase(
    pool: Pick<pg.Pool,'query'>, contaId:string, registro:DiagnosticoMensagem, revisao:string
  ):Promise<void>{
    const {codigo,ferramentas,uso,contratoFala,rejeicaoFala}=registro.agente;
    const {requisicoes,tokensEntrada,tokensSaida,tokensTotal}=uso;
    await pool.query(`insert into public.auditoria (conta_id,evento,dados)
      values ($1,'noto_agent_execucao',$2::jsonb)`,[contaId,JSON.stringify({
      codigo,ferramentas:ferramentas.map(({nome,codigo,duracaoMs})=>({nome,codigo,duracaoMs})),
      uso:{requisicoes,tokensEntrada,tokensSaida,tokensTotal},contratoFala,rejeicaoFala,
      mensagemRef:registro.mensagemRef,respostaRef:registro.respostaRef,
      revisao:/^[a-f0-9]{7,64}$/i.test(revisao)?revisao:'desconhecido'
    })]);
  },
  { resumirEntrada: (_p, contaId, r) => ({ contaId: contaId.slice(0, 8), codigo: r.agente.codigo }) }
);

export async function registrarDiagnosticoAuditoria(
  pool: Pick<pg.Pool,'query'>, contaId:string, registro:DiagnosticoMensagem, revisao:string
):Promise<void>{
  return registrarDiagnosticoAuditoriaImpl(pool, contaId, registro, revisao);
}
