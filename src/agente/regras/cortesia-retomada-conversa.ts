/**
 * Regras puras de cortesia temporal e retomada de conversa após hiato longo.
 * Calcula saudação pelo fuso de Brasília (Bom dia / Boa tarde / Boa noite),
 * detecta se faz horas que o Noto e o médico não se falam e orienta/formata
 * aberturas humanas ("Boa noite, tudo bem? Desculpa incomodar...").
 */

export type PeriodoDiaBr = 'manha' | 'tarde' | 'noite';

export interface AvaliacaoCortesiaTemporal {
  horarioBr: string;
  periodoDia: PeriodoDiaBr;
  ehMadrugada: boolean;
  saudacao: 'Bom dia' | 'Boa tarde' | 'Boa noite';
  minutosSemFalar: number | null;
  hiatoLongo: boolean;
  orientacaoCortesiaTurno: string;
}

const MINUTOS_HIATO_LONGO = 180; // 3 horas sem interação

function extrairHoraMinutoDiaSp(agora: Date): {
  hora: number;
  minuto: number;
  diaIso: string;
  horarioBr: string;
  ehFimDeSemana: boolean;
} {
  const diaIso = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(agora);
  const diaSemana = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Sao_Paulo', weekday: 'short' }).format(agora);
  const partes = new Intl.DateTimeFormat('pt-BR', {
    timeZone: 'America/Sao_Paulo',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false
  }).formatToParts(agora);
  const hStr = partes.find(p => p.type === 'hour')?.value ?? '12';
  const mStr = partes.find(p => p.type === 'minute')?.value ?? '00';
  const hora = Number(hStr) % 24;
  const minuto = Number(mStr);
  return {
    hora,
    minuto,
    diaIso,
    horarioBr: `${String(hora).padStart(2, '0')}:${String(minuto).padStart(2, '0')}`,
    ehFimDeSemana: diaSemana === 'Sat' || diaSemana === 'Sun'
  };
}

function classificarPeriodoDia(hora: number): {
  periodoDia: PeriodoDiaBr;
  ehMadrugada: boolean;
  saudacao: 'Bom dia' | 'Boa tarde' | 'Boa noite';
} {
  if (hora >= 5 && hora < 12) return { periodoDia: 'manha', ehMadrugada: false, saudacao: 'Bom dia' };
  if (hora >= 12 && hora < 18) return { periodoDia: 'tarde', ehMadrugada: false, saudacao: 'Boa tarde' };
  return { periodoDia: 'noite', ehMadrugada: hora >= 0 && hora < 5, saudacao: 'Boa noite' };
}

function extrairPrimeiroNome(nomeProfissional?: string | null): string | null {
  const limpo = (nomeProfissional ?? '')
    .replace(/^\s*(?:dr\.?(?:a\.?)?|doutor(?:a)?)\s+/i, '')
    .trim();
  if (!limpo || /^m[eé]dic[oa]\b/i.test(limpo)) return null;
  const primeiro = limpo.split(/\s+/)[0] ?? '';
  return primeiro.length >= 2 ? primeiro : null;
}

export function avaliarCortesiaTemporal(entrada: {
  agora?: Date;
  ultimaInteracaoIso?: string | null;
  nomeProfissional?: string | null;
}): AvaliacaoCortesiaTemporal {
  const agora = entrada.agora ?? new Date();
  const { hora, diaIso, horarioBr } = extrairHoraMinutoDiaSp(agora);
  const { periodoDia, ehMadrugada, saudacao } = classificarPeriodoDia(hora);
  const primeiroNome = extrairPrimeiroNome(entrada.nomeProfissional);

  let minutosSemFalar: number | null = null;
  let mudouDeDia = false;

  if (entrada.ultimaInteracaoIso) {
    const msUltima = Date.parse(entrada.ultimaInteracaoIso);
    if (Number.isFinite(msUltima)) {
      minutosSemFalar = Math.max(0, Math.round((agora.getTime() - msUltima) / 60_000));
      const diaUltima = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date(msUltima));
      mudouDeDia = diaUltima !== diaIso;
    }
  }

  const hiatoLongo =
    (minutosSemFalar !== null && minutosSemFalar >= MINUTOS_HIATO_LONGO) ||
    (mudouDeDia && (minutosSemFalar ?? 0) >= 60);

  const periodoLabel = ehMadrugada ? 'madrugada (noite)' : periodoDia === 'manha' ? 'manhã' : periodoDia;
  const dicaNome = primeiroNome ? `; se soar natural, pode usar o primeiro nome (${primeiroNome})` : '';

  if (hiatoLongo) {
    const horas = Math.max(1, Math.round((minutosSemFalar ?? MINUTOS_HIATO_LONGO) / 60));
    return {
      horarioBr,
      periodoDia,
      ehMadrugada,
      saudacao,
      minutosSemFalar,
      hiatoLongo: true,
      orientacaoCortesiaTurno: `Hiato longo (${horas}h desde o último contato; agora são ${horarioBr}, ${periodoLabel}${dicaNome}). Responda com naturalidade adequada ao horário (à noite/madrugada trate como noite) e ao que o usuário trouxe.`
    };
  }

  if (minutosSemFalar === null) {
    return {
      horarioBr,
      periodoDia,
      ehMadrugada,
      saudacao,
      minutosSemFalar: null,
      hiatoLongo: false,
      orientacaoCortesiaTurno: `Primeiro contato deste turno (${horarioBr}, ${periodoLabel}${dicaNome}). Responda de forma natural adequada ao horário (à noite/madrugada trate como noite).`
    };
  }

  return {
    horarioBr,
    periodoDia,
    ehMadrugada,
    saudacao,
    minutosSemFalar,
    hiatoLongo: false,
    orientacaoCortesiaTurno: `Conversa ativa (última fala há ${minutosSemFalar} min; agora são ${horarioBr}, ${periodoLabel}${dicaNome}). Responda diretamente ao que o usuário disse agora.`
  };
}

/**
 * Quando o Noto toma iniciativa de chamar o médico depois de horas de silêncio,
 * adiciona a cortesia humana apropriada ao horário e ao tipo de abordagem.
 */
export function envolverMensagemProativaComCortesia(entrada: {
  texto: string;
  agora?: Date;
  ultimaInteracaoIso?: string | null;
  nomeProfissional?: string | null;
  ehPedidoDeAjudaOuDado?: boolean;
}): string {
  const textoLimpo = entrada.texto.trim();
  if (!textoLimpo) return textoLimpo;

  // Se o texto já abre com saudação explícita, não duplica.
  if (/^(?:ol[áa]|oi|bom\s+dia|boa\s+tarde|boa\s+noite)\b/i.test(textoLimpo)) {
    return textoLimpo;
  }

  const agora = entrada.agora ?? new Date();
  const avaliacao = avaliarCortesiaTemporal({
    agora,
    ultimaInteracaoIso: entrada.ultimaInteracaoIso,
    nomeProfissional: entrada.nomeProfissional
  });

  if (!avaliacao.hiatoLongo) return textoLimpo;

  const { hora, ehFimDeSemana } = extrairHoraMinutoDiaSp(agora);
  const foraHorarioComercial = hora < 8 || hora >= 19 || ehFimDeSemana;
  const primeiroNome = extrairPrimeiroNome(entrada.nomeProfissional);
  const vocativo = primeiroNome ? `, ${primeiroNome}` : '';
  const pedeAjuda = Boolean(entrada.ehPedidoDeAjudaOuDado) || textoLimpo.includes('?');

  if (foraHorarioComercial) {
    const aberturaForaHorario = pedeAjuda
      ? `${avaliacao.saudacao}${vocativo}! Tudo bem? Desculpa te incomodar a essa hora, você consegue me ajudar rapidinho com uma informação?`
      : `${avaliacao.saudacao}${vocativo}! Tudo bem? Desculpa te incomodar a essa hora, só passando para te dar um retorno:`;
    return `${aberturaForaHorario}\n${textoLimpo}`;
  }

  const aberturaComercial = pedeAjuda
    ? `${avaliacao.saudacao}${vocativo}, rapidinho:`
    : `${avaliacao.saudacao}${vocativo}, passando com uma atualização:`;
  return `${aberturaComercial}\n${textoLimpo}`;
}
