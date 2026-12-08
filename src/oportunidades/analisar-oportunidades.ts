import { XMLParser } from 'fast-xml-parser';

export interface ResumoUltimaNota {
  dataEmissao: string | null;
  tomadorNome: string | null;
  valorCentavos: number | null;
  descricao: string | null;
  datasConsultaMencionadas: string[];
}

export interface AtendimentoAgendaResumo {
  idExterno?: string;
  data: string; // YYYY-MM-DD
  hora?: string | null;
  pacienteNome: string;
  status?: string | null;
  valorCentavos?: number | null;
}

export interface NotaEmitidaResumo {
  pacienteNome: string;
  dataConsulta: string | null; // YYYY-MM-DD
  valorCentavos?: number | null;
  status?: string;
}

export interface ResultadoAnaliseOportunidades {
  ultimaNota: (ResumoUltimaNota & { dataAtendimentoLocalizada: string | null }) | null;
  pontoDeCorte: string | null;
  totalSemNota: number;
  atendimentosSemNota: AtendimentoAgendaResumo[];
}

const parser = new XMLParser({ ignoreAttributes: false, parseTagValue: false });

function normalizarNome(nome?: string | null): string {
  return (nome || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

function statusCanceladoOuFalta(status?: string | null): boolean {
  const s = normalizarNome(status);
  return /(cancel|falt|ausent|desmarc|nao comparec)/.test(s);
}

/**
 * Extrai datas de consulta mencionadas na descrição da NFS-e (ex: "02/12/2026", "28/11", "2026-12-02").
 * Útil porque muitos médicos registram as datas das consultas na descrição para reembolso de convênio.
 */
export function extrairDatasDaDescricao(descricao?: string | null, anoReferencia?: number): string[] {
  if (!descricao) return [];
  const anoPadrao = anoReferencia ?? new Date().getFullYear();
  const encontradas = new Set<string>();

  // YYYY-MM-DD
  for (const m of descricao.matchAll(/\b(20\d{2})-(\d{2})-(\d{2})\b/g)) {
    const [, a, mes, dia] = m;
    if (Number(mes) >= 1 && Number(mes) <= 12 && Number(dia) >= 1 && Number(dia) <= 31) {
      encontradas.add(`${a}-${mes}-${dia}`);
    }
  }

  // DD/MM/YYYY, DD/MM/YY ou DD/MM (também com '-')
  for (const m of descricao.matchAll(/\b(\d{1,2})[\/-](\d{1,2})(?:[\/-](\d{2,4}))?\b/g)) {
    const diaNum = Number(m[1]);
    const mesNum = Number(m[2]);
    if (diaNum < 1 || diaNum > 31 || mesNum < 1 || mesNum > 12) continue;
    let anoNum = anoPadrao;
    if (m[3]) {
      anoNum = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3]);
    }
    const dia = String(diaNum).padStart(2, '0');
    const mes = String(mesNum).padStart(2, '0');
    encontradas.add(`${anoNum}-${mes}-${dia}`);
  }

  return Array.from(encontradas).sort();
}

function buscarNoObjeto(obj: unknown, chave: string): unknown {
  if (!obj || typeof obj !== 'object') return undefined;
  if (chave in (obj as Record<string, unknown>)) return (obj as Record<string, unknown>)[chave];
  for (const val of Object.values(obj as Record<string, unknown>)) {
    const achado = buscarNoObjeto(val, chave);
    if (achado !== undefined) return achado;
  }
  return undefined;
}

export function extrairResumoUltimaNota(xmlString: string): ResumoUltimaNota | null {
  if (!xmlString?.trim()) return null;
  try {
    const doc = parser.parse(xmlString);
    const infDps = (buscarNoObjeto(doc, 'infDPS') || buscarNoObjeto(doc, 'InfDps') || doc) as Record<string, any>;
    const dhEmi = infDps?.dhEmi || infDps?.dCompet || buscarNoObjeto(doc, 'dhEmi') || buscarNoObjeto(doc, 'dCompet');
    const dataEmissao = dhEmi ? String(dhEmi).slice(0, 10) : null;
    const anoRef = dataEmissao && /^\d{4}/.test(dataEmissao) ? Number(dataEmissao.slice(0, 4)) : undefined;

    const toma = (infDps?.toma || buscarNoObjeto(doc, 'toma')) as Record<string, any> | undefined;
    const tomadorNome = toma?.xNome ? String(toma.xNome).trim() : null;

    const cServ = (infDps?.serv?.cServ || buscarNoObjeto(doc, 'cServ')) as Record<string, any> | undefined;
    const descricao = cServ?.xDescServ ? String(cServ.xDescServ).trim() : null;

    const vServRaw = infDps?.valores?.vServPrest?.vServ ?? buscarNoObjeto(doc, 'vServ') ?? buscarNoObjeto(doc, 'vLiq');
    const valorNum = vServRaw !== undefined ? Number(String(vServRaw).replace(',', '.')) : NaN;
    const valorCentavos = Number.isFinite(valorNum) ? Math.round(valorNum * 100) : null;

    return {
      dataEmissao,
      tomadorNome,
      valorCentavos,
      descricao,
      datasConsultaMencionadas: extrairDatasDaDescricao(descricao, anoRef)
    };
  } catch {
    return null;
  }
}

export function cruzarOportunidades(entrada: {
  ultimaNota: ResumoUltimaNota | null;
  atendimentosAgenda: AtendimentoAgendaResumo[];
  notasJaEmitidasNoNoto: NotaEmitidaResumo[];
}): ResultadoAnaliseOportunidades {
  const { ultimaNota, atendimentosAgenda, notasJaEmitidasNoNoto } = entrada;

  // 1. Descobrir quando o paciente da última nota foi atendido (prioriza datas na descrição para reembolso)
  let dataAtendimentoLocalizada: string | null = null;
  if (ultimaNota) {
    const nomeUltima = normalizarNome(ultimaNota.tomadorNome);
    const datasDesc = new Set(ultimaNota.datasConsultaMencionadas);

    const atendimentoPorDesc = atendimentosAgenda.find(a =>
      datasDesc.has(a.data) && (!nomeUltima || normalizarNome(a.pacienteNome) === nomeUltima)
    );

    if (atendimentoPorDesc) {
      dataAtendimentoLocalizada = atendimentoPorDesc.data;
    } else if (nomeUltima) {
      const candidatos = atendimentosAgenda
        .filter(a => normalizarNome(a.pacienteNome) === nomeUltima && (!ultimaNota.dataEmissao || a.data <= ultimaNota.dataEmissao))
        .sort((a, b) => b.data.localeCompare(a.data));
      dataAtendimentoLocalizada = candidatos[0]?.data ?? ultimaNota.datasConsultaMencionadas[0] ?? null;
    } else {
      dataAtendimentoLocalizada = ultimaNota.datasConsultaMencionadas[0] ?? null;
    }
  }

  const pontoDeCorte = dataAtendimentoLocalizada ?? ultimaNota?.dataEmissao ?? null;

  // 2. Filtrar atendimentos realizados a partir do ponto de corte que ainda não possuem nota
  const emitidasSet = new Set(
    notasJaEmitidasNoNoto
      .filter(n => n.status !== 'cancelado' && n.status !== 'erro')
      .map(n => `${normalizarNome(n.pacienteNome)}|${n.dataConsulta || ''}`)
  );

  const ultimaDatasSet = new Set(ultimaNota?.datasConsultaMencionadas ?? []);
  const nomeUltima = normalizarNome(ultimaNota?.tomadorNome);

  const atendimentosSemNota = atendimentosAgenda
    .filter(a => {
      if (statusCanceladoOuFalta(a.status)) return false;
      if (pontoDeCorte && a.data < pontoDeCorte) return false;

      const nomeNorm = normalizarNome(a.pacienteNome);
      // Já coberto pela última nota (por data na descrição ou data de atendimento localizada)
      if (nomeUltima && nomeNorm === nomeUltima) {
        if (ultimaDatasSet.has(a.data) || a.data === dataAtendimentoLocalizada) return false;
      }
      // Já coberto por emissão no Noto
      if (emitidasSet.has(`${nomeNorm}|${a.data}`) || emitidasSet.has(`${nomeNorm}|`)) {
        return false;
      }
      return true;
    })
    .sort((a, b) => a.data.localeCompare(b.data));

  return {
    ultimaNota: ultimaNota ? { ...ultimaNota, dataAtendimentoLocalizada } : null,
    pontoDeCorte,
    totalSemNota: atendimentosSemNota.length,
    atendimentosSemNota
  };
}
