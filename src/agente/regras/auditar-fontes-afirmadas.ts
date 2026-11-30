/**
 * Auditoria determinística de afirmações sobre consulta ou ausência de dados em
 * fontes externas (`whatsapp`, `agenda`, `notas`). Impede que o modelo afirme
 * ter verificado ou não encontrado registros em uma fonte cuja ferramenta não
 * foi executada no turno — inclusive evasões genéricas ("as fontes não
 * retornaram") com zero ferramentas chamadas e afirmações curtas de ausência
 * de nota ("sem nota fiscal") sem consultar emissões.
 */

import type { EventoFerramenta } from '../diagnostico.js';
import { instrumentar } from '../harness-eventos.js';

export type FonteAuditavel = 'whatsapp' | 'agenda' | 'notas';

export interface EntradaAuditoriaFontes {
  readonly resposta: string;
  readonly eventos: readonly EventoFerramenta[];
  readonly dossieWhatsappRecebido?: boolean;
  readonly comprovanteRecebido?: boolean;
  readonly exigeConsultaPendenciasTurno?: boolean;
  readonly pesquisaWhatsappDisponivel?: boolean;
}

export interface ResultadoAuditoriaFontes {
  readonly ok: boolean;
  readonly fontesAfirmadas: readonly FonteAuditavel[];
  readonly fontesConsultadas: readonly FonteAuditavel[];
  readonly fontesNaoConsultadas: readonly FonteAuditavel[];
  readonly mensagemCorrecaoInterna: string | null;
  readonly fallbackSeguro: string | null;
}

const FERRAMENTAS_WHATSAPP = new Set([
  'pesquisar_contexto_whatsapp',
  'verificar_comprovantes_whatsapp',
  'buscar_dados_paciente_whatsapp',
  'importar_pacientes_pdfs_whatsapp'
]);

const FERRAMENTAS_AGENDA = new Set([
  'pesquisar_contexto_agenda',
  'consultar_agenda_atendimentos',
  'conferir_atendimentos_e_notas',
  'preparar_emissao_periodo_agenda'
]);

const FERRAMENTAS_NOTAS = new Set([
  'consultar_emissoes_conta',
  'conferir_atendimentos_e_notas',
  'consultar_panorama_operacional',
  'reconsultar_dados_fiscais_certificado',
  'preparar_emissao_nota',
  'preparar_emissao_periodo_agenda'
]);

const REGEX_INTENCAO_OU_NEGACAO_CONSULTA =
  /\b(?:preciso|posso|vou|quero|quer\s+que\s+eu|devo|falta|ainda\s+nao\s+(?:consultei|verifiquei|olhei|chequei|conferi)|se\s+quiser\s+posso|para\s+(?:ver|conferir|verificar)\s+se)\b/;

const REGEX_INCERTEZA_SOBRE_AUSENCIA =
  /\b(?:nao\s+consegui\s+(?:confirmar|verificar|saber)|nao\s+(?:posso|consigo)\s+(?:afirmar|confirmar|garantir)|nao\s+(?:foi|e)\s+possivel\s+confirmar|nao\s+sei\s+se|quem\s+esta\s+sem\s+nota|se\s+(?:ha|tem|teve|existe)\b)\b/;

const REGEX_CONSTATACAO_OU_AUSENCIA =
  /\b(?:verifiquei|olhei|conferi|consultei|chequei|procurei|busquei|revisei|tentei\s+(?:consultar|verificar|olhar|checar|buscar|acessar|abrir|ler)|nao\s+consegui\s+(?:consultar|verificar|abrir|carregar|acessar|ler)|nao\s+(?:encontrei|achei|localizei|vi|houve|ha|existe[mn]?|tem)|nenhum\s+registro|sem\s+registro|nao\s+foi\s+encontrad[oa]|nao\s+foram\s+encontrad[oa]s)\b/;

const REGEX_EVASAO_GENERICA_FONTES =
  /\b(?:(?:as\s+)?fontes\s+(?:de\s+consulta|ativas|disponiveis|externas)?\s*(?:nao\s+(?:retornaram|responderam|trouxeram|mostraram)|falharam|estao\s+indisponiveis)|nao\s+(?:encontrei|achei|localizei)\s+(?:nada|nenhum\s+registro)\s+(?:nos\s+sistemas|nas\s+fontes|por\s+aqui))\b/;

const REGEX_AUSENCIA_CURTA_NOTA =
  /\b(?:sem\s+nota(?:\s+fiscal)?(?:\s+emitida)?|ainda\s+nao\s+(?:tem|possui|ha)\s+nota(?:\s+fiscal)?|nao\s+(?:tem|ha|existe)\s+nota(?:\s+fiscal)?(?:\s+emitida)?)\b/;

const REGEX_FONTE_WHATSAPP =
  /\b(?:whatsapp|wpp|historico\s+do\s+whatsapp|conversas?\s+(?:do\s+whatsapp|dela|dele|do\s+paciente|da\s+paciente)|nem\s+conversa)\b/;

const REGEX_FONTE_AGENDA =
  /\b(?:agenda|tribemd|amplimed)\b/;

const REGEX_CONEXAO_AGENDA =
  /\b(?:conectar|conexao|conectad[ao]|desconectad[ao]|configurad[ao]|integracao|link\s+da\s+agenda|pagina\s+segura)\b/;

const REGEX_FONTE_NOTAS =
  /\b(?:notas?\s+(?:fiscal|fiscais)\s+emitid[ao]s?|nota\s+emitida|notas\s+emitidas|registro\s+de\s+(?:emissao|nota\s+fiscal)|emissoes?\s+(?:da\s+conta|anteriores|recentes)|nfs-?e\s+emitid[ao]|adn)\b/;

const ROTULO_FONTE: Record<FonteAuditavel, { nome: string; ferramenta: string }> = {
  whatsapp: { nome: 'WhatsApp', ferramenta: 'pesquisar_contexto_whatsapp' },
  agenda: { nome: 'agenda', ferramenta: 'pesquisar_contexto_agenda' },
  notas: { nome: 'notas emitidas', ferramenta: 'consultar_emissoes_conta' }
};

function normalizarTexto(texto: string): string {
  return texto.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
}

function coletarFontesConsultadas(entrada: EntradaAuditoriaFontes): FonteAuditavel[] {
  const consultadas = new Set<FonteAuditavel>();
  if (entrada.dossieWhatsappRecebido) {
    consultadas.add('whatsapp');
    // O dossiê entregue pelo job de segundo plano já cruzou conversas e XMLs/notas da conta.
    consultadas.add('notas');
  }
  if (entrada.comprovanteRecebido) {
    consultadas.add('whatsapp');
  }
  for (const ev of entrada.eventos) {
    if (FERRAMENTAS_WHATSAPP.has(ev.nome)) consultadas.add('whatsapp');
    if (FERRAMENTAS_AGENDA.has(ev.nome)) consultadas.add('agenda');
    if (FERRAMENTAS_NOTAS.has(ev.nome)) consultadas.add('notas');
  }
  return Array.from(consultadas);
}

function detectarFontesNaOracao(
  oracao: string,
  consultadasVazia: boolean,
  afirmadas: Set<FonteAuditavel>
): void {
  if (REGEX_INTENCAO_OU_NEGACAO_CONSULTA.test(oracao)) return;

  if (consultadasVazia && REGEX_EVASAO_GENERICA_FONTES.test(oracao)) {
    afirmadas.add('whatsapp');
    afirmadas.add('agenda');
    afirmadas.add('notas');
    return;
  }

  // Expressões curtas declarativas de ausência de nota ("mas sem nota fiscal")
  // exigem consulta prévia às emissões, exceto se a frase for pergunta ou incerteza explícita.
  if (!oracao.endsWith('?') && !REGEX_INCERTEZA_SOBRE_AUSENCIA.test(oracao) && REGEX_AUSENCIA_CURTA_NOTA.test(oracao)) {
    afirmadas.add('notas');
  }

  if (!REGEX_CONSTATACAO_OU_AUSENCIA.test(oracao)) return;

  if (REGEX_FONTE_WHATSAPP.test(oracao)) {
    afirmadas.add('whatsapp');
  }
  if (REGEX_FONTE_AGENDA.test(oracao) && !REGEX_CONEXAO_AGENDA.test(oracao)) {
    afirmadas.add('agenda');
  }
  if (REGEX_FONTE_NOTAS.test(oracao)) {
    afirmadas.add('notas');
  }
}

const auditarFontesAfirmadasImpl = instrumentar(
  'auditoria-fontes',
  function auditarFontesBase(entrada: EntradaAuditoriaFontes): ResultadoAuditoriaFontes {
  const consultadas = coletarFontesConsultadas(entrada);
  const conjuntoConsultadas = new Set<FonteAuditavel>(consultadas);
  const afirmadas = new Set<FonteAuditavel>();

  const respNorm = normalizarTexto(entrada.resposta);
  const oracoes = respNorm
    .split(/[.!;\n]+/)
    .map(s => s.trim())
    .filter(Boolean);

  for (const oracao of oracoes) {
    detectarFontesNaOracao(oracao, consultadas.length === 0, afirmadas);
  }

const REGEX_AFIRMA_SEM_PENDENCIA =
  /\b(?:conferi|verifiquei|olhei|chequei|tudo\s+(?:certo|zerado)|nenhum[ao]?\s+(?:caso\s+|comprovante\s+)?pendente|nao\s+(?:ha|tem|existe[mn]?)\s+(?:nenhum[ao]?\s+)?(?:casos?\s+|comprovantes?\s+)?pendentes?|sem\s+pendencias?|fila\s+vazia|todo\s+atendimento[^\n.]*ja\s+foi\s+emitid[ao])\b/;

  // Pergunta operacional sobre pendências/notas exige consulta real às fontes aplicáveis antes de afirmar que está tudo zerado.
  const afirmaSemPendencia = REGEX_AFIRMA_SEM_PENDENCIA.test(respNorm);
  const afirmouSemPendenciaSemConsultar = Boolean(
    entrada.exigeConsultaPendenciasTurno
    && !conjuntoConsultadas.has('notas')
    && !conjuntoConsultadas.has('whatsapp')
    && afirmaSemPendencia
  );
  if (afirmouSemPendenciaSemConsultar) {
    afirmadas.add('notas');
  }
  if (
    entrada.exigeConsultaPendenciasTurno
    && entrada.pesquisaWhatsappDisponivel
    && !conjuntoConsultadas.has('whatsapp')
    && !conjuntoConsultadas.has('agenda')
    && afirmaSemPendencia
  ) {
    afirmadas.add('whatsapp');
  }

  const listaAfirmadas = Array.from(afirmadas);
  const naoConsultadas = listaAfirmadas.filter(f => !conjuntoConsultadas.has(f));

  if (naoConsultadas.length === 0) {
    return {
      ok: true,
      fontesAfirmadas: listaAfirmadas,
      fontesConsultadas: consultadas,
      fontesNaoConsultadas: [],
      mensagemCorrecaoInterna: null,
      fallbackSeguro: null
    };
  }

  const nomes = naoConsultadas.map(f => ROTULO_FONTE[f].nome).join(', ');
  const ferramentas = naoConsultadas.map(f => `\`${ROTULO_FONTE[f].ferramenta}\``).join(', ');
  const notaFilaInterna = conjuntoConsultadas.has('notas') && naoConsultadas.includes('whatsapp')
    ? ' Lembrete: a fila interna de emissões do Noto NÃO lê conversas nem comprovantes no WhatsApp. Nunca cite nomes internos de ferramentas para o usuário.'
    : '';

    return {
      ok: false,
      fontesAfirmadas: listaAfirmadas,
      fontesConsultadas: consultadas,
      fontesNaoConsultadas: naoConsultadas,
      mensagemCorrecaoInterna:
        `[AUDITORIA INTERNA]: Sua resposta anterior afirmou ter verificado ou não encontrado registros em (${nomes}), mas você NÃO chamou ${ferramentas} neste turno.${notaFilaInterna} Chame agora a(s) ferramenta(s) faltante(s) para obter evidências reais antes de responder, ou reformule sem afirmar nada sobre fontes não consultadas.`,
      fallbackSeguro:
        `Ainda estou conferindo ${nomes} por aqui e te trago o resultado assim que fechar.`
    };
  },
  {
    tipo: 'decisao',
    resumirEntrada: e => ({ chars: e.resposta.length, eventos: e.eventos.length }),
    resumirSaida: r => ({ ok: r.ok, naoConsultadas: r.fontesNaoConsultadas })
  }
);

export function auditarFontesAfirmadas(entrada: EntradaAuditoriaFontes): ResultadoAuditoriaFontes {
  return auditarFontesAfirmadasImpl(entrada);
}
