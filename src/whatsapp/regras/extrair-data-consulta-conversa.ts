/**
 * Regras puras para inferir a data real da consulta a partir do histórico de
 * mensagens de texto da conversa privada com um paciente no WhatsApp (para
 * consultórios sem agenda digital). Mantido sem I/O e com trava LGPD: nunca
 * devolve texto clínico das mensagens, apenas datas ISO e nível de confiança.
 */

export interface MensagemTextoConversa {
  id: string;
  fromMe: boolean;
  timestamp: number;
  texto: string;
}

export interface ResultadoDataConsultaConversa {
  encontrada: boolean;
  dataConsultaIso: string | null;
  confianca: 'alta' | 'media' | 'nenhuma';
  datasCandidatas: string[];
  motivo: string;
}

const MESES_PT: Record<string, number> = {
  jan: 1, janeiro: 1, fev: 2, fevereiro: 2, mar: 3, marco: 3,
  abr: 4, abril: 4, mai: 5, maio: 5, jun: 6, junho: 6,
  jul: 7, julho: 7, ago: 8, agosto: 8, set: 9, setembro: 9,
  out: 10, outubro: 10, nov: 11, novembro: 11, dez: 12, dezembro: 12
};

const DIAS_SEMANA_PT: Record<string, number> = {
  domingo: 0, segunda: 1, terca: 2, quarta: 3, quinta: 4, sexta: 5, sabado: 6
};

const CONTEXTO_CONSULTA = /\b(?:consulta|sessao|sessoes|atendimento|retorno|terapia|horario|agendad[oa]|marcad[oa]|remarcad[oa]|remarcar|confirmad[oa]|te\s+espero|nos\s+vemos|estarei\s+la|atender|comprovante|pix|paguei|pagamento)\b|\b(?:as|a\s+partir\s+das)\s+\d{1,2}(?:h|:\d{2})\b/i;
const CONTEXTO_CANCELAMENTO = /\b(?:cancelar|cancelei|cancelad[oa]|desmarcar|desmarquei|desmarcad[oa]|nao\s+vou\s+conseguir|nao\s+poderei\s+ir)\b/i;
const CONTEXTO_CONFIRMACAO = /\b(?:confirmad[oa]|agendad[oa]|marcad[oa]|remarcad[oa]|combinado|te\s+espero|nos\s+vemos|fechado|consulta\s+de\s+hoje|consulta\s+de\s+ontem|sessao\s+de\s+hoje|paguei|comprovante|pix)\b/i;

function normalizar(texto: string): string {
  return texto.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
}

function timestampParaDiaSp(timestamp: number): string | null {
  if (!Number.isFinite(timestamp) || timestamp <= 0) return null;
  const ms = timestamp < 1e12 ? timestamp * 1000 : timestamp;
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date(ms));
}

function deslocarDias(iso: string, delta: number): string {
  const ms = Date.parse(`${iso.slice(0, 10)}T12:00:00Z`);
  return Number.isFinite(ms) ? new Date(ms + delta * 86_400_000).toISOString().slice(0, 10) : iso;
}

function diferencaDias(aIso: string, bIso: string): number {
  const a = Date.parse(`${aIso.slice(0, 10)}T12:00:00Z`);
  const b = Date.parse(`${bIso.slice(0, 10)}T12:00:00Z`);
  return Math.round((a - b) / 86_400_000);
}

function montarDataValida(ano: number, mes: number, dia: number): string | null {
  if (mes < 1 || mes > 12 || dia < 1 || dia > 31) return null;
  const iso = `${ano}-${String(mes).padStart(2, '0')}-${String(dia).padStart(2, '0')}`;
  const d = new Date(`${iso}T12:00:00Z`);
  return Number.isFinite(d.getTime()) && d.toISOString().slice(0, 10) === iso ? iso : null;
}

function inferirAnoParaDiaMes(dia: number, mes: number, diaMsgIso: string): string | null {
  const anoBase = Number(diaMsgIso.slice(0, 4));
  const candidatos = [anoBase - 1, anoBase, anoBase + 1]
    .map(ano => montarDataValida(ano, mes, dia))
    .filter((v): v is string => Boolean(v));
  if (!candidatos.length) return null;
  return candidatos.sort((a, b) => Math.abs(diferencaDias(a, diaMsgIso)) - Math.abs(diferencaDias(b, diaMsgIso)))[0]!;
}

function extrairDatasExplicitas(textoNorm: string, diaMsgIso: string): string[] {
  const achadas: string[] = [];
  for (const m of textoNorm.matchAll(/\b(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?\b/g)) {
    const dia = Number(m[1]);
    const mes = Number(m[2]);
    if (m[3]) {
      const ano = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3]);
      const iso = montarDataValida(ano, mes, dia);
      if (iso) achadas.push(iso);
    } else {
      const iso = inferirAnoParaDiaMes(dia, mes, diaMsgIso);
      if (iso) achadas.push(iso);
    }
  }
  const regexMes = /\b(?:dia\s+)?(\d{1,2})\s+de\s+(janeiro|jan|fevereiro|fev|marco|mar|abril|abr|maio|mai|junho|jun|julho|jul|agosto|ago|setembro|set|outubro|out|novembro|nov|dezembro|dez)\b/g;
  for (const m of textoNorm.matchAll(regexMes)) {
    const mes = MESES_PT[m[2]!];
    if (!mes) continue;
    const iso = inferirAnoParaDiaMes(Number(m[1]), mes, diaMsgIso);
    if (iso) achadas.push(iso);
  }
  return achadas;
}

function extrairDatasRelativas(textoNorm: string, diaMsgIso: string): string[] {
  const achadas: string[] = [];
  if (/\bdepois\s+de\s+amanha\b/.test(textoNorm)) achadas.push(deslocarDias(diaMsgIso, 2));
  else if (/\bamanha\b/.test(textoNorm)) achadas.push(deslocarDias(diaMsgIso, 1));
  if (/\banteontem\b/.test(textoNorm)) achadas.push(deslocarDias(diaMsgIso, -2));
  else if (/\bontem\b/.test(textoNorm)) achadas.push(deslocarDias(diaMsgIso, -1));
  if (/\bhoje\b/.test(textoNorm) && /\b(?:consulta|sessao|atendimento|retorno|horario|te\s+espero|nos\s+vemos|as\s+\d{1,2})\b/.test(textoNorm)) {
    achadas.push(diaMsgIso);
  }
  if (!achadas.length && (CONTEXTO_CONFIRMACAO.test(textoNorm) || /\bas\s+\d{1,2}(?:h|:\d{2})\b/.test(textoNorm))) {
    const mDia = /\b(segunda|terca|quarta|quinta|sexta|sabado|domingo)(?:-feira)?\b/.exec(textoNorm);
    if (mDia?.[1]) {
      const alvo = DIAS_SEMANA_PT[mDia[1]]!;
      const dowMsg = new Date(`${diaMsgIso}T12:00:00Z`).getUTCDay();
      const delta = (alvo - dowMsg + 7) % 7;
      achadas.push(deslocarDias(diaMsgIso, delta === 0 ? 0 : delta));
    }
  }
  return achadas;
}

export function extrairDataConsultaConversa(entrada: {
  mensagens: readonly MensagemTextoConversa[];
  dataReferenciaIso: string;
  janelaDias?: number;
}): ResultadoDataConsultaConversa {
  const janela = entrada.janelaDias ?? 35;
  const inicioJanela = deslocarDias(entrada.dataReferenciaIso, -janela);
  const fimJanela = deslocarDias(entrada.dataReferenciaIso, 1);

  const ordenadas = [...entrada.mensagens]
    .filter(m => Boolean(m.texto?.trim()))
    .sort((a, b) => a.timestamp - b.timestamp);

  const ativas = new Map<string, { confirmada: boolean; ultimoTs: number }>();

  for (const msg of ordenadas) {
    const diaMsg = timestampParaDiaSp(msg.timestamp);
    if (!diaMsg || diaMsg < inicioJanela || diaMsg > fimJanela) continue;

    const norm = normalizar(msg.texto);
    if (!CONTEXTO_CONSULTA.test(norm) && !CONTEXTO_CANCELAMENTO.test(norm)) continue;

    const explicitas = extrairDatasExplicitas(norm, diaMsg);
    const relativas = explicitas.length ? [] : extrairDatasRelativas(norm, diaMsg);
    const datasMsg = [...new Set([...explicitas, ...relativas])];
    if (!datasMsg.length) continue;

    // Remarcação explícita ("de 15/11 para 18/11"): cancela a origem e ativa o destino.
    if (/\bremarc/.test(norm) && datasMsg.length >= 2) {
      ativas.delete(datasMsg[0]!);
      ativas.set(datasMsg[datasMsg.length - 1]!, { confirmada: true, ultimoTs: msg.timestamp });
      continue;
    }

    if (CONTEXTO_CANCELAMENTO.test(norm)) {
      for (const d of datasMsg) ativas.delete(d);
      continue;
    }

    const confirmada = CONTEXTO_CONFIRMACAO.test(norm) || msg.fromMe;
    for (const d of datasMsg) {
      const prev = ativas.get(d);
      ativas.set(d, { confirmada: Boolean(prev?.confirmada || confirmada), ultimoTs: msg.timestamp });
    }
  }

  const candidatas = [...ativas.entries()]
    .filter(([iso]) => iso >= inicioJanela && iso <= entrada.dataReferenciaIso)
    .sort((a, b) => b[0].localeCompare(a[0]));

  if (!candidatas.length) {
    return { encontrada: false, dataConsultaIso: null, confianca: 'nenhuma', datasCandidatas: [], motivo: 'SEM_DATA_NA_CONVERSA' };
  }

  const listaDatas = candidatas.map(([iso]) => iso);
  const maisRecente = candidatas[0]!;
  if (candidatas.length === 1) {
    return {
      encontrada: true,
      dataConsultaIso: maisRecente[0],
      confianca: maisRecente[1].confirmada ? 'alta' : 'media',
      datasCandidatas: listaDatas,
      motivo: 'DATA_UNICA_CONVERSA'
    };
  }

  const distanciaRecente = diferencaDias(entrada.dataReferenciaIso, maisRecente[0]);
  const distanciaSegunda = diferencaDias(entrada.dataReferenciaIso, candidatas[1]![0]);
  if (distanciaRecente <= 3 && distanciaSegunda >= 5) {
    return {
      encontrada: true,
      dataConsultaIso: maisRecente[0],
      confianca: 'alta',
      datasCandidatas: listaDatas,
      motivo: 'DATA_RECENTE_DOMINANTE'
    };
  }

  return {
    encontrada: true,
    dataConsultaIso: maisRecente[0],
    confianca: 'media',
    datasCandidatas: listaDatas,
    motivo: 'MULTIPLAS_DATAS_CONVERSA'
  };
}
