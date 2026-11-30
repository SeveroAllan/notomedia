/**
 * Regras puras para selecionar conversas privadas recentes do WhatsApp com
 * imagens ou PDFs recebidos de pacientes e cruzá-las com PDFs enviados pelo
 * consultório depois. Mantido sem I/O para ser testável isoladamente e garantir
 * que grupos, status e arquivos clínicos óbvios sejam descartados antes de
 * qualquer chamada externa.
 */

import { chaveTelefoneCanonica } from '../../agente/filtro-saida-humano.js';

export interface MensagemMidiaWhatsapp {
  readonly id: string;
  readonly remoteJid: string;
  readonly remoteJidAlt?: string;
  readonly fromMe: boolean;
  readonly timestamp: number;
  readonly tipoMidia: 'imagem' | 'documento';
  readonly mimetype?: string;
  readonly fileName?: string;
  readonly caption?: string;
  readonly pushName?: string;
}

export interface ContatoChatWhatsapp {
  readonly remoteJid: string;
  readonly remoteJidAlt?: string;
  readonly pushName?: string;
}

export interface CandidatoMidiaConversa {
  readonly mensagemId: string;
  readonly tipoMidia: 'imagem' | 'documento';
  readonly mimetype: string | null;
  readonly fileName: string | null;
  readonly caption: string | null;
  readonly timestamp: number;
  readonly fromMe: boolean;
}

export interface ConversaComMidiaRecente {
  readonly chaveConversa: string;
  readonly telefoneContato: string | null;
  readonly remoteJid: string;
  readonly contatoNome: string | null;
  readonly comprovantesCandidatos: CandidatoMidiaConversa[];
  readonly notasSaidaApos: CandidatoMidiaConversa[];
}

export interface ComprovanteSemNotaEncontrado {
  readonly contato: string;
  readonly remoteJid?: string | null;
  readonly mensagemId?: string | null;
  readonly pagadorNome: string | null;
  readonly valorCentavos: number | null;
  readonly valorFormatado: string;
  readonly dataComprovante: string;
  readonly dataConsultaProvavel?: string | null;
  readonly dataConsultaFonte?: 'agenda' | 'conversa' | null;
  readonly telefoneParcial: string | null;
  readonly cpfEncontrado?: boolean;
  readonly cpfFonte?: 'comprovante' | 'agenda' | 'cadastro' | 'conversa' | null;
  readonly cpfMascarado?: string | null;
  readonly emailEncontrado?: string | null;
  /** Veredito do levantamento: o que já está pronto e o que realmente falta. */
  readonly situacao?: 'pronta_para_preparar' | 'incompleta';
  readonly faltando?: Array<'cpf' | 'data_consulta' | 'valor'>;
  readonly hipoteseDataConsulta?: string | null;
  readonly proximaAcao?: string;
}

export interface ResultadoVerificacaoComprovantesWhatsapp {
  readonly ok: boolean;
  readonly emAndamento?: boolean;
  readonly periodoDias: number;
  readonly conversasAnalisadas: number;
  readonly comprovantesEncontrados: number;
  readonly jaComNota: number;
  readonly leiturasComFalha?: number;
  readonly incompleta?: boolean;
  readonly pendentesSemNota: ComprovanteSemNotaEncontrado[];
  readonly limiteAtingido?: boolean;
  readonly motivo?: string;
  readonly aviso?: string;
}

const REGEX_CLINICO_OBVIO =
  /(?:^|[\s._-])(?:receita|receitu[aá]rio|prescri[cç][aã]o|exame|exames|laudo|atestado|prontu[aá]rio|encaminhamento|solicita[cç][aã]o[\s._-]*de[\s._-]*exame|pedido[\s._-]*m[eé]dico|declara[cç][aã]o[\s._-]*de[\s._-]*comparecimento|termo[\s._-]*de[\s._-]*consentimento)(?:$|[\s._-])/i;

const REGEX_TEXTO_COMPROVANTE =
  /\b(?:pix|comprovante|transfer[eê]ncia|pagamento|ted|doc|nubank|ita[uú]|bradesco|santander|sicredi|inter|banrisul|pagbank|mercado\s+pago|c6\s+bank|btg|sicoob|caixa\s+econ[oô]mica|banco\s+do\s+brasil|autentica[cç][aã]o|id\s+da\s+transa[cç][aã]o|pagador|favorecido|valor\s+pago|valor\s+transferido|chave\s+pix)\b/i;

const TOLERANCIA_NOTA_APOS_SEGUNDOS = 300;

export function resolverChaveConversaPrivada(
  remoteJid: string,
  remoteJidAlt?: string
): { chaveConversa: string; telefoneContato: string | null } | null {
  const bruto = String(remoteJid || '').trim();
  if (!bruto || bruto.endsWith('@g.us') || bruto === 'status@broadcast') return null;

  const direto = /^(\d{10,15})@s\.whatsapp\.net$/i.exec(bruto);
  if (direto?.[1]) {
    return { chaveConversa: chaveTelefoneCanonica(direto[1]), telefoneContato: direto[1] };
  }

  if (bruto.endsWith('@lid')) {
    const alt = /^(\d{10,15})@s\.whatsapp\.net$/i.exec(String(remoteJidAlt || '').trim());
    if (alt?.[1]) {
      return { chaveConversa: chaveTelefoneCanonica(alt[1]), telefoneContato: alt[1] };
    }
    if (/^\d{8,24}@lid$/i.test(bruto)) {
      return { chaveConversa: `lid:${bruto.toLowerCase()}`, telefoneContato: null };
    }
  }
  return null;
}

export function pareceArquivoClinicoNaoComprovante(fileName?: string | null, caption?: string | null): boolean {
  const texto = `${fileName ?? ''} ${caption ?? ''}`.trim();
  if (!texto) return false;
  return REGEX_CLINICO_OBVIO.test(texto);
}

export function textoPdfSugereComprovante(texto: string): boolean {
  if (!texto.trim()) return false;
  return REGEX_TEXTO_COMPROVANTE.test(texto);
}

function ehMidiaSuportada(msg: MensagemMidiaWhatsapp): boolean {
  if (msg.tipoMidia === 'imagem') return true;
  const mime = String(msg.mimetype || '').toLowerCase();
  const nome = String(msg.fileName || '').toLowerCase();
  return mime.includes('application/pdf') || nome.endsWith('.pdf');
}

function mapearContatos(contatos: readonly ContatoChatWhatsapp[]): Map<string, ContatoChatWhatsapp> {
  const mapa = new Map<string, ContatoChatWhatsapp>();
  for (const c of contatos) {
    const jid = String(c.remoteJid || '').trim().toLowerCase();
    if (jid) mapa.set(jid, c);
  }
  return mapa;
}

export function selecionarConversasComMidiaRecente(
  mensagens: readonly MensagemMidiaWhatsapp[],
  opcoes?: {
    janelaDias?: number;
    maxConversas?: number;
    maxCandidatosPorConversa?: number;
    agoraSec?: number;
    contatosChats?: readonly ContatoChatWhatsapp[];
  }
): ConversaComMidiaRecente[] {
  const janelaDias = Math.min(90, Math.max(1, opcoes?.janelaDias ?? 30));
  const maxConversas = Math.min(25, Math.max(1, opcoes?.maxConversas ?? 15));
  const maxCandidatos = Math.min(3, Math.max(1, opcoes?.maxCandidatosPorConversa ?? 2));
  const agoraSec = opcoes?.agoraSec ?? Math.floor(Date.now() / 1000);
  const corteSec = agoraSec - janelaDias * 86_400;
  const contatos = mapearContatos(opcoes?.contatosChats ?? []);

  const porConversa = new Map<string, {
    telefoneContato: string | null;
    remoteJid: string;
    contatoNome: string | null;
    entradas: CandidatoMidiaConversa[];
    saidasPdf: CandidatoMidiaConversa[];
    idsVistos: Set<string>;
  }>();

  for (const msg of mensagens) {
    if (!msg.id || !ehMidiaSuportada(msg)) continue;
    const contatoInfo = contatos.get(String(msg.remoteJid || '').trim().toLowerCase());
    const resolvido = resolverChaveConversaPrivada(msg.remoteJid, msg.remoteJidAlt ?? contatoInfo?.remoteJidAlt);
    if (!resolvido) continue;

    const ts = Number.isFinite(msg.timestamp) ? msg.timestamp : 0;
    if (ts > 0 && ts < corteSec) continue;

    const grupo = porConversa.get(resolvido.chaveConversa) ?? {
      telefoneContato: resolvido.telefoneContato,
      remoteJid: msg.remoteJid,
      contatoNome: contatoInfo?.pushName?.trim() || null,
      entradas: [],
      saidasPdf: [],
      idsVistos: new Set<string>()
    };
    if (!grupo.telefoneContato && resolvido.telefoneContato) grupo.telefoneContato = resolvido.telefoneContato;
    if (!grupo.contatoNome && !msg.fromMe && msg.pushName?.trim()) grupo.contatoNome = msg.pushName.trim();
    if (grupo.idsVistos.has(msg.id)) {
      porConversa.set(resolvido.chaveConversa, grupo);
      continue;
    }
    grupo.idsVistos.add(msg.id);

    const candidato: CandidatoMidiaConversa = {
      mensagemId: msg.id,
      tipoMidia: msg.tipoMidia,
      mimetype: msg.mimetype?.trim() || null,
      fileName: msg.fileName?.trim() || null,
      caption: msg.caption?.trim() || null,
      timestamp: ts,
      fromMe: msg.fromMe
    };

    if (!msg.fromMe) {
      if (!pareceArquivoClinicoNaoComprovante(candidato.fileName, candidato.caption)) {
        grupo.entradas.push(candidato);
      }
    } else if (msg.tipoMidia === 'documento') {
      grupo.saidasPdf.push(candidato);
    }

    porConversa.set(resolvido.chaveConversa, grupo);
  }

  const selecionadas: ConversaComMidiaRecente[] = [];
  for (const [chaveConversa, g] of porConversa.entries()) {
    if (!g.entradas.length) continue;
    g.entradas.sort((a, b) => b.timestamp - a.timestamp);
    const recentes = g.entradas.slice(0, maxCandidatos);
    const maisRecente = recentes[0]!.timestamp;

    // Compara notas enviadas após o pagamento MAIS RECENTE para não esconder um
    // comprovante novo só porque houve outra nota antiga na mesma conversa.
    const notasSaidaApos = g.saidasPdf
      .filter(s => s.timestamp >= maisRecente - TOLERANCIA_NOTA_APOS_SEGUNDOS)
      .sort((a, b) => b.timestamp - a.timestamp)
      .slice(0, 3);

    selecionadas.push({
      chaveConversa,
      telefoneContato: g.telefoneContato,
      remoteJid: g.remoteJid,
      contatoNome: g.contatoNome,
      comprovantesCandidatos: recentes,
      notasSaidaApos
    });
  }

  return selecionadas
    .sort((a, b) => (b.comprovantesCandidatos[0]?.timestamp ?? 0) - (a.comprovantesCandidatos[0]?.timestamp ?? 0))
    .slice(0, maxConversas);
}

export function formatarDataTimestampSp(timestampSec: number): string {
  if (!timestampSec || !Number.isFinite(timestampSec)) {
    return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date());
  }
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date(timestampSec * 1000));
}
