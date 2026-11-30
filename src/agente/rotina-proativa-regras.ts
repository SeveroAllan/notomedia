/**
 * Regras puras do motor de proatividade do Noto:
 * 1) Mapeamento matinal dos horários da agenda e verificação automática 10 min
 *    após cada consulta para checar se foi marcada como finalizada;
 * 2) Reagendamento gentil caso o médico atrase;
 * 3) Follow-up proativo de casos aguardando CPF do paciente há mais de 24h;
 * 4) Redação natural em PT-BR (sem cara de relatório) para avisos espontâneos.
 */

import { chaveAtendimentoSemNota } from '../emissao/cruzar-comprovante-agenda.js';
import { formatarValorReais } from '../emissao/extrair-cpf-mensagem.js';
import type { CasoEmissaoRegistro } from '../emissao/caso-emissao-repositorio.js';

export const HORA_INICIO_MAPEAMENTO_MANHA_SP = 7;
export const HORA_LIMITE_MAPEAMENTO_SP = 21;
export const HORA_INICIO_ACOMPANHAMENTO_SEM_AGENDA_SP = 8;
export const HORA_FIM_ACOMPANHAMENTO_SEM_AGENDA_SP = 20;
export const INTERVALO_ACOMPANHAMENTO_SEM_AGENDA_MS = 45 * 60_000;
export const HORA_VARREDURA_SEM_AGENDA_SP = 17;
export const MINUTO_LIMITE_VARREDURA_SEM_AGENDA_SP = 55;
export const ATRASO_POS_CONSULTA_MIN = 10;
export const REENTATIVAS_ATRASO_MIN = [20, 45] as const;
export const JANELA_AGRUPAMENTO_SLOTS_MS = 5 * 60_000;
export const HORAS_FOLLOWUP_CPF_PACIENTE = 24;
export const HORAS_SILENCIO_LEMBRETE_PENDENCIA = 24;
export const HORAS_COOLDOWN_LEMBRETE_PENDENCIA = 48;

export interface PendenciaOnboardingLembrete {
  readonly contaId: string;
  readonly telefone: string;
  readonly profissionalSemCertificado: string | null;
  readonly preferenciasIncompletas: boolean;
  readonly ultimaInteracaoIso: string | null;
}

export interface HorarioConsultaAgenda {
  atendimentoId?: string | null;
  paciente: string;
  /** Data/hora ISO com offset ou YYYY-MM-DDTHH:mm:ss no fuso SP. */
  inicioIso: string;
  /** Fim estimado ISO; se ausente, assume início + 30 min. */
  fimIso?: string | null;
  finalizado: boolean;
}

export interface SlotConsultaMonitorado {
  chave: string;
  atendimentoId: string | null;
  paciente: string;
  diaIso: string;
  fimMs: number;
  proximaVerificacaoMs: number;
  tentativas: number;
  concluido: boolean;
}

export interface ResumoItemProativo {
  paciente: string;
  valorCentavos: number | null;
  acao: 'enfileirada' | 'aguardar_aprovacao_medico' | 'solicitar_cpf_paciente' | 'solicitar_cpf_medico' | 'esclarecer_com_medico' | 'aguardar_prontidao_fiscal';
  ambiente?: 'homologacao' | 'producao';
  valorSugeridoFormatado?: string;
}

export function obterRelogioSp(agora: Date = new Date()): { diaIso: string; hora: number; minuto: number } {
  const partes = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Sao_Paulo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false
  }).formatToParts(agora);
  const ler = (t: string) => partes.find(p => p.type === t)?.value ?? '00';
  return {
    diaIso: `${ler('year')}-${ler('month')}-${ler('day')}`,
    hora: Number(ler('hour')) % 24,
    minuto: Number(ler('minute'))
  };
}

/** Janela diária consolidada (17h00 às 17h55 SP) para revisão mais ampla (14 dias) em contas sem agenda digital. */
export function dentroJanelaVarreduraSemAgenda(relogio: { hora: number; minuto: number }): boolean {
  return relogio.hora === HORA_VARREDURA_SEM_AGENDA_SP
    && relogio.minuto >= 0
    && relogio.minuto <= MINUTO_LIMITE_VARREDURA_SEM_AGENDA_SP;
}

/**
 * Acompanhamento frequente (a cada 45 min entre 08h e 20h SP) em contas sem agenda digital,
 * usando janela curta (3 dias) nos ciclos rápidos e janela ampla (14 dias) às 17h.
 */
export function decidirAcompanhamentoSemAgenda(entrada: {
  relogio: { hora: number; minuto: number };
  agoraMs: number;
  ultimaExecucaoMs: number | null;
  intervaloMs?: number;
}): { disparar: boolean; diasJanela: number } {
  const { relogio, agoraMs, ultimaExecucaoMs } = entrada;
  if (
    relogio.hora < HORA_INICIO_ACOMPANHAMENTO_SEM_AGENDA_SP ||
    relogio.hora > HORA_FIM_ACOMPANHAMENTO_SEM_AGENDA_SP
  ) {
    return { disparar: false, diasJanela: 0 };
  }
  const intervalo = entrada.intervaloMs ?? INTERVALO_ACOMPANHAMENTO_SEM_AGENDA_MS;
  if (ultimaExecucaoMs !== null && agoraMs - ultimaExecucaoMs < intervalo) {
    return { disparar: false, diasJanela: 0 };
  }
  return {
    disparar: true,
    diasJanela: dentroJanelaVarreduraSemAgenda(relogio) ? 14 : 3
  };
}

export function parsearDataHoraSpMs(iso: string): number | null {
  const limpo = iso.trim().replace(' ', 'T');
  if (!limpo) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(limpo)) {
    const ms = Date.parse(`${limpo}T18:00:00-03:00`);
    return Number.isFinite(ms) ? ms : null;
  }
  const comFuso = /(?:Z|[+-]\d{2}:?\d{2})$/i.test(limpo) ? limpo : `${limpo}-03:00`;
  const ms = Date.parse(comFuso);
  return Number.isFinite(ms) ? ms : null;
}

export function planejarHorariosDoDia(entrada: {
  horariosHoje: readonly HorarioConsultaAgenda[];
  chavesJaEmitidas: ReadonlySet<string>;
  diaIso: string;
  agoraMs: number;
}): SlotConsultaMonitorado[] {
  const slots: SlotConsultaMonitorado[] = [];
  const chavesVistas = new Set<string>();

  for (const h of entrada.horariosHoje) {
    const nome = h.paciente.trim();
    if (!nome) continue;
    const inicioMs = parsearDataHoraSpMs(h.inicioIso);
    if (!inicioMs) continue;
    const fimMs = (h.fimIso ? parsearDataHoraSpMs(h.fimIso) : null) ?? (inicioMs + 30 * 60_000);
    const chaveNomeDia = chaveAtendimentoSemNota(nome, entrada.diaIso);
    const chave = h.atendimentoId ? String(h.atendimentoId) : chaveNomeDia;

    if (chavesVistas.has(chave) || entrada.chavesJaEmitidas.has(chave) || entrada.chavesJaEmitidas.has(chaveNomeDia)) {
      continue;
    }
    chavesVistas.add(chave);

    const alvoVerificacao = h.finalizado
      ? entrada.agoraMs
      : fimMs + ATRASO_POS_CONSULTA_MIN * 60_000;

    slots.push({
      chave,
      atendimentoId: h.atendimentoId ? String(h.atendimentoId) : null,
      paciente: nome,
      diaIso: entrada.diaIso,
      fimMs,
      proximaVerificacaoMs: alvoVerificacao,
      tentativas: 0,
      concluido: false
    });
  }

  return slots.sort((a, b) => a.proximaVerificacaoMs - b.proximaVerificacaoMs);
}

/**
 * Seleciona os slots já vencidos (10 min pós-atendimento) e agrupa slots
 * irmãos que venceriam nos próximos 5 min para fazer uma única leitura.
 */
export function selecionarSlotsParaVerificarAgora(
  slots: readonly SlotConsultaMonitorado[],
  agoraMs: number
): SlotConsultaMonitorado[] {
  const vencidos = slots.filter(s => !s.concluido && s.proximaVerificacaoMs <= agoraMs);
  if (!vencidos.length) return [];
  const janela = agoraMs + JANELA_AGRUPAMENTO_SLOTS_MS;
  return slots.filter(s => !s.concluido && s.proximaVerificacaoMs <= janela);
}

export function reagendarSlotNaoFinalizado(
  slot: SlotConsultaMonitorado,
  agoraMs: number
): SlotConsultaMonitorado {
  const atrasoMin = REENTATIVAS_ATRASO_MIN[slot.tentativas];
  if (atrasoMin === undefined) {
    return { ...slot, concluido: true };
  }
  return {
    ...slot,
    tentativas: slot.tentativas + 1,
    proximaVerificacaoMs: agoraMs + atrasoMin * 60_000
  };
}

export function identificarCasosCpfTravados(entrada: {
  casos: readonly CasoEmissaoRegistro[];
  agoraMs: number;
  jaAvisados: ReadonlySet<string>;
  horasLimite?: number;
}): CasoEmissaoRegistro[] {
  return identificarCasosTravados({
    ...entrada,
    estadosAlvo: ['aguardando_cpf_paciente']
  });
}

export const ESTADOS_CASO_FOLLOWUP_TRAVADO = [
  'aguardando_cpf_paciente',
  'aguardando_cpf_medico',
  'aguardando_aprovacao_medico',
  'aguardando_esclarecimento',
  'aguardando_prontidao_fiscal'
] as const;

export function identificarCasosTravados(entrada: {
  casos: readonly CasoEmissaoRegistro[];
  agoraMs: number;
  jaAvisados: ReadonlySet<string>;
  horasLimite?: number;
  estadosAlvo?: readonly CasoEmissaoRegistro['estado'][];
}): CasoEmissaoRegistro[] {
  const limiteMs = (entrada.horasLimite ?? HORAS_FOLLOWUP_CPF_PACIENTE) * 3_600_000;
  const permitidos = new Set<string>(entrada.estadosAlvo ?? ESTADOS_CASO_FOLLOWUP_TRAVADO);
  return entrada.casos.filter(c => {
    if (!permitidos.has(c.estado)) return false;
    if (entrada.jaAvisados.has(c.id)) return false;
    const atualizado = Date.parse(c.atualizadoEm);
    return Number.isFinite(atualizado) && entrada.agoraMs - atualizado >= limiteMs;
  });
}

export function formatarAvisoProativoConsultas(itens: readonly ResumoItemProativo[]): string | null {
  if (!itens.length) return null;

  if (itens.length === 1) {
    const it = itens[0]!;
    const valor = it.valorCentavos ? ` (${formatarValorReais(it.valorCentavos)})` : '';
    if (it.acao === 'enfileirada') {
      const modo = it.ambiente === 'homologacao' ? ' de teste' : '';
      return `Vi que a consulta de ${it.paciente}${valor} acabou agora e já coloquei a nota na fila${modo}. Assim que sair o PDF eu te mando.`;
    }
    if (it.acao === 'aguardar_aprovacao_medico') {
      return `Vi que a consulta de ${it.paciente}${valor} acabou agora e já deixei a nota pronta aqui. Posso emitir?`;
    }
    if (it.acao === 'solicitar_cpf_paciente') {
      return `Vi que a consulta de ${it.paciente}${valor} finalizou. Como estava sem CPF na agenda, já pedi direto no WhatsApp do paciente e assim que responder eu sigo com a nota.`;
    }
    if (it.acao === 'solicitar_cpf_medico') {
      return `Vi que a consulta de ${it.paciente}${valor} finalizou, mas não achei o CPF na agenda nem no histórico. Pode me mandar o CPF aqui para eu seguir com a nota?`;
    }
    if (it.acao === 'esclarecer_com_medico' && it.valorSugeridoFormatado) {
      return `Vi que a consulta de ${it.paciente} finalizou, mas ficou sem valor na agenda. Foi ${it.valorSugeridoFormatado} como na última consulta ou outro valor?`;
    }
    if (it.acao === 'esclarecer_com_medico') {
      return `Vi que a consulta de ${it.paciente} finalizou, mas ficou sem valor na agenda. Qual valor eu coloco na nota?`;
    }
    return `Vi que a consulta de ${it.paciente}${valor} finalizou e deixei a nota preparada aqui esperando só finalizar o Certificado A1/fiscal.`;
  }

  const enfileiradas = itens.filter(i => i.acao === 'enfileirada');
  const aprovacao = itens.filter(i => i.acao === 'aguardar_aprovacao_medico');
  const pendentes = itens.filter(i => i.acao !== 'enfileirada' && i.acao !== 'aguardar_aprovacao_medico');
  const partes: string[] = [];

  if (enfileiradas.length) {
    const nomes = enfileiradas.map(i => i.paciente).join(', ');
    partes.push(`Vi que finalizaram na agenda e já coloquei na fila de emissão: ${nomes}`);
  }
  if (aprovacao.length) {
    const nomes = aprovacao.map(i => `${i.paciente}${i.valorCentavos ? ` (${formatarValorReais(i.valorCentavos)})` : ''}`).join(', ');
    partes.push(`Deixei prontas esperando seu OK: ${nomes}`);
  }
  if (pendentes.length) {
    const nomes = pendentes.map(i => i.paciente).join(', ');
    partes.push(`Ficaram pendentes de algum dado (CPF ou valor): ${nomes}`);
  }
  return `${partes.join('. ')}.`;
}

export function formatarFollowupCpfTravado(caso: CasoEmissaoRegistro): string {
  return formatarFollowupCasoTravado(caso);
}

export function formatarFollowupCasoTravado(caso: CasoEmissaoRegistro): string {
  const nome = caso.pacienteNome || 'o paciente';
  const valor = caso.valorCentavos ? ` (${formatarValorReais(caso.valorCentavos)})` : '';
  if (caso.estado === 'aguardando_cpf_paciente') {
    return `Oi! Pedi o CPF de ${nome}${valor} ontem para emitir a nota, mas ainda não tive retorno. Quer me passar o CPF por aqui ou prefere que eu dê mais um toque?`;
  }
  if (caso.estado === 'aguardando_cpf_medico') {
    return `Oi! A nota de ${nome}${valor} ainda está parada esperando o CPF do tomador para eu conseguir emitir. Conseguiu verificar o CPF?`;
  }
  if (caso.estado === 'aguardando_aprovacao_medico') {
    return `Oi! Deixei a nota de ${nome}${valor} pronta esperando seu OK desde ontem. Posso colocar na fila de emissão agora?`;
  }
  if (caso.estado === 'aguardando_prontidao_fiscal') {
    return `Oi! A nota de ${nome}${valor} já está preparada e continua esperando só concluir o Certificado A1 e os dados fiscais para ir para a fila.`;
  }
  return `Oi! Ficou faltando confirmar um detalhe da nota de ${nome}${valor} para eu não emitir errado. Consegue me confirmar hoje?`;
}

/**
 * Retoma com calma pendências adiadas no onboarding (como Certificado A1 ou
 * preferências incompletas) somente em horário comercial e após >= 24h de
 * silêncio, respeitando cooldown de 48h por conta.
 */
export function decidirLembretePendenciaOnboarding(entrada: {
  pendencia: PendenciaOnboardingLembrete;
  horaSp: number;
  agoraMs: number;
  ultimoLembreteMs: number | null;
}): string | null {
  if (entrada.horaSp < 9 || entrada.horaSp > 18) return null;
  if (!entrada.pendencia.ultimaInteracaoIso) return null;
  const ultimaMs = Date.parse(entrada.pendencia.ultimaInteracaoIso);
  if (!Number.isFinite(ultimaMs)) return null;
  if (entrada.agoraMs - ultimaMs < HORAS_SILENCIO_LEMBRETE_PENDENCIA * 3_600_000) return null;
  if (
    entrada.ultimoLembreteMs !== null &&
    entrada.agoraMs - entrada.ultimoLembreteMs < HORAS_COOLDOWN_LEMBRETE_PENDENCIA * 3_600_000
  ) {
    return null;
  }

  const saudacao = entrada.horaSp < 12 ? 'Bom dia' : 'Boa tarde';
  if (entrada.pendencia.profissionalSemCertificado) {
    return `${saudacao}. Quando puder, conseguiu o Certificado A1 de ${entrada.pendencia.profissionalSemCertificado}? Posso mandar um link novo aqui para salvar.`;
  }
  if (entrada.pendencia.preferenciasIncompletas) {
    return `${saudacao}. Quando tiver um minutinho, podemos terminar de combinar como você prefere que eu cuide das notas do consultório.`;
  }
  return null;
}
