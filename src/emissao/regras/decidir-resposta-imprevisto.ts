/**
 * Regra pura das 3 respostas operacionais a imprevistos no Orquestrador:
 * 1) Resolver sozinho (dados + autorização suficientes);
 * 2) Investigar mais (falta fato descobrível ou trava de prova de exaustão);
 * 3) Consultar usuário (exaustão verificada no harness ou falta decisão/autorização).
 * Separada de I/O para validar cada transição determinísticamente em testes.
 */

import type { PreferenciasEmissaoConta } from '../../conta/preferencias-emissao.js';
import type { DossiePesquisaPaciente, FonteConsultadaTrace } from '../../agente/subagentes/contratos-pesquisa.js';
import type { ProntidaoFiscalEmissao } from '../decidir-proximo-passo-emissao.js';

export const MAX_CICLOS_INVESTIGACAO = 3;

export type DecisaoImprevisto =
  | {
      readonly tipo: 'resolver_sozinho';
      readonly subacao: 'enfileirar' | 'aguardar_aprovacao_medico' | 'aguardar_prontidao_fiscal';
      readonly motivo: string;
    }
  | {
      readonly tipo: 'investigar_mais';
      readonly pivoSugerido: string;
      readonly fontesFaltandoVerificar: string[];
    }
  | {
      readonly tipo: 'consultar_usuario';
      readonly destino: 'paciente' | 'contratante';
      readonly motivo:
        | 'VALOR_PAGO_MENOR_QUE_COMBINADO'
        | 'CONSULTA_AMBIGUA_OU_MULTIPLA'
        | 'PAGADOR_TERCEIRO_INDEFINIDO'
        | 'SOLICITAR_CPF_PACIENTE'
        | 'SOLICITAR_CPF_CONTRATANTE'
        | 'DATA_CONSULTA_INDEFINIDA'
        | 'VALOR_INDEFINIDO';
      readonly detalhesParaConfirmar: string;
    };

export interface EntradaDecisaoImprevisto {
  readonly dossie: DossiePesquisaPaciente;
  readonly preferencias: PreferenciasEmissaoConta;
  readonly prontidaoFiscal: ProntidaoFiscalEmissao;
  readonly aprovadoExplicitamente: boolean;
  readonly ciclosInvestigacaoFeitos: number;
  readonly agendaDigitalConectada: boolean;
}

const FONTES_BASICAS_WHATSAPP: ReadonlyArray<FonteConsultadaTrace['fonte']> = [
  'historico_texto_whatsapp',
  'cadastro_pacientes_db',
  'xmls_emitidos_adn'
];

export function avaliarFontesNaoTentadas(
  dossie: DossiePesquisaPaciente,
  agendaDigitalConectada: boolean
): string[] {
  const consultadas = new Set(dossie.provaExaustao.fontesConsultadas.map(f => f.fonte));
  const faltando: string[] = [];
  for (const fonte of FONTES_BASICAS_WHATSAPP) {
    if (!consultadas.has(fonte)) faltando.push(fonte);
  }
  if (!consultadas.has('anexo_pdf_conversa') && !consultadas.has('anexo_xml_conversa')) {
    faltando.push('anexos_conversa_pdf_xml');
  }
  if (agendaDigitalConectada && !consultadas.has('pagadores_secundarios_db') && dossie.tomador.pagadorEhTerceiro) {
    faltando.push('pagadores_secundarios_db');
  }
  return faltando;
}

function sugerirPivo(dossie: DossiePesquisaPaciente, faltando: readonly string[]): string {
  if (faltando.includes('xmls_emitidos_adn') && (dossie.tomador.nomeCompletoCivil || dossie.alvo.nomeContato || dossie.alvo.telefone)) {
    return 'Consultar índice incremental e XMLs emitidos no ADN pelo nome/contato do paciente.';
  }
  if (faltando.includes('anexos_conversa_pdf_xml')) {
    return 'Inspecionar anexos PDF e XML enviados ou recebidos anteriormente na conversa.';
  }
  if (faltando.includes('historico_texto_whatsapp')) {
    return 'Ler histórico cronológico completo da conversa preservando remoteJid.';
  }
  return 'Cruzar dados no cadastro interno, pagadores secundários e contatos da conta.';
}

function decidirAposDadosCompletos(
  preferencias: PreferenciasEmissaoConta,
  prontidao: ProntidaoFiscalEmissao,
  aprovadoExplicitamente: boolean
): DecisaoImprevisto {
  const precisaAprovar = preferencias.pedirAprovacaoAntesDeEmitir !== false;
  if (precisaAprovar && !aprovadoExplicitamente) {
    return { tipo: 'resolver_sozinho', subacao: 'aguardar_aprovacao_medico', motivo: 'DADOS_COMPLETOS_AGUARDANDO_OK' };
  }
  if (!prontidao.certificadoValido || !prontidao.dadosFiscaisProntos) {
    return { tipo: 'resolver_sozinho', subacao: 'aguardar_prontidao_fiscal', motivo: 'DADOS_COMPLETOS_AGUARDANDO_FISCAL' };
  }
  if (prontidao.ambiente === 'producao' && !prontidao.producaoLiberadaNaConta) {
    return { tipo: 'resolver_sozinho', subacao: 'aguardar_prontidao_fiscal', motivo: 'PRODUCAO_NAO_LIBERADA' };
  }
  return { tipo: 'resolver_sozinho', subacao: 'enfileirar', motivo: 'PRONTO_PARA_EMITIR' };
}

export function decidirRespostaImprevisto(entrada: EntradaDecisaoImprevisto): DecisaoImprevisto {
  const { dossie, preferencias } = entrada;

  if (dossie.valores.exigeConsultaContratantePorValorMenor) {
    return {
      tipo: 'consultar_usuario',
      destino: 'contratante',
      motivo: 'VALOR_PAGO_MENOR_QUE_COMBINADO',
      detalhesParaConfirmar: dossie.valores.detalheDivergencia || 'Pagamento veio menor que o valor combinado na conversa.'
    };
  }

  const podeInvestigarMais = entrada.ciclosInvestigacaoFeitos < MAX_CICLOS_INVESTIGACAO;
  const faltandoFontes = avaliarFontesNaoTentadas(dossie, entrada.agendaDigitalConectada);
  const faltaFatoCritico =
    !dossie.tomador.cpfEncontrado
    || !dossie.consulta.dataConsultaIso
    || !dossie.valores.valorReferenciaCentavos;

  if (faltaFatoCritico && podeInvestigarMais && (!dossie.provaExaustao.esgotouTodasFontesAlcancaveis || faltandoFontes.length > 0)) {
    return {
      tipo: 'investigar_mais',
      pivoSugerido: sugerirPivo(dossie, faltandoFontes),
      fontesFaltandoVerificar: faltandoFontes
    };
  }

  if (dossie.tomador.pagadorEhTerceiro && !dossie.tomador.nomeCompletoCivil) {
    return {
      tipo: 'consultar_usuario',
      destino: 'contratante',
      motivo: 'PAGADOR_TERCEIRO_INDEFINIDO',
      detalhesParaConfirmar: `Pagamento de terceiro (${dossie.alvo.pagadorNome || 'pagador não identificado'}) sem vínculo claro com paciente.`
    };
  }

  if (!dossie.consulta.dataConsultaIso) {
    return {
      tipo: 'consultar_usuario',
      destino: 'contratante',
      motivo: dossie.consulta.datasCandidatas.length > 1 ? 'CONSULTA_AMBIGUA_OU_MULTIPLA' : 'DATA_CONSULTA_INDEFINIDA',
      detalhesParaConfirmar: dossie.consulta.hipoteseData
        ? `Confirmar data provável da consulta (${dossie.consulta.hipoteseData}).`
        : 'Confirmar a data da consulta referente ao pagamento.'
    };
  }

  if (!dossie.valores.valorReferenciaCentavos) {
    return {
      tipo: 'consultar_usuario',
      destino: 'contratante',
      motivo: 'VALOR_INDEFINIDO',
      detalhesParaConfirmar: 'Confirmar o valor da consulta para emissão da NFS-e.'
    };
  }

  if (!dossie.tomador.cpfEncontrado) {
    const podePedirPaciente = preferencias.solicitarCpfDiretoPaciente === true
      && Boolean(dossie.alvo.telefone || dossie.alvo.remoteJid);
    return {
      tipo: 'consultar_usuario',
      destino: podePedirPaciente ? 'paciente' : 'contratante',
      motivo: podePedirPaciente ? 'SOLICITAR_CPF_PACIENTE' : 'SOLICITAR_CPF_CONTRATANTE',
      detalhesParaConfirmar: 'Fontes verificadas (conversa, PDFs/XMLs, cadastro e ADN) sem localizar o CPF do tomador.'
    };
  }

  return decidirAposDadosCompletos(preferencias, entrada.prontidaoFiscal, entrada.aprovadoExplicitamente);
}
