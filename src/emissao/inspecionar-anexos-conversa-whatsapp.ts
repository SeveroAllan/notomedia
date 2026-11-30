/**
 * Inspeciona anexos XML e PDF de uma conversa no WhatsApp. Isola download/leitura
 * de mídia e registra também anexos cuja mídia já expirou no WhatsApp, para o
 * pesquisador comprovar que notas antigas existem mesmo sem Certificado A1.
 */
import { extrairDadosNfsePdf } from '../fiscal/regras/extrair-dados-nfse-pdf.js';
import { decodificarBase64Midia } from '../midia/midia-tipos.js';
import { validarCpf } from '../paciente/validar-cpf.js';
import {
  decodificarXmlBase64,
  extrairTomadorXmlNfse
} from '../whatsapp/regras/extrair-tomador-xml-nfse.js';
import type { MensagemDocumentoEvolution } from '../whatsapp/regras/selecionar-ultimo-pdf-por-conversa.js';

export interface NotaAnteriorDetectada {
  readonly nomeArquivo: string;
  readonly dataIso: string;
  readonly tipo: 'pdf' | 'xml';
  readonly midiaExpirada: boolean;
  readonly chaveAcesso?: string;
}

export interface ResultadoInspecaoAnexosConversa {
  readonly encontrado: boolean;
  readonly origem?: 'xml_nfse_anterior' | 'pdf_nfse_anterior';
  readonly cpf?: string;
  readonly nome?: string | null;
  readonly email?: string | null;
  readonly cep?: string | null;
  readonly nomeArquivoOrigem?: string;
  readonly nomeSugeridoPorArquivo?: string;
  readonly notasAnterioresDetectadas: readonly NotaAnteriorDetectada[];
  readonly fontesVerificadas: readonly string[];
}

export interface InspecionarAnexosDeps {
  readonly baixarMidia: (
    instancia: string,
    mensagemId: string
  ) => Promise<{ base64?: string; mimetype?: string } | null>;
  readonly extrairTextoPdf: (buffer: Buffer) => Promise<string>;
}

const MAX_CONSECUTIVOS_EXPIRADOS = 3;
const MAX_DOWNLOADS_POR_TIPO = 5;
const TERMOS_ARQUIVO_GENERICOS = new Set([
  'comprovante', 'recibo', 'pix', 'ted', 'doc', 'nota', 'nf', 'nfse',
  'danfse', 'fatura', 'boleto', 'pagamento', 'document', 'documento', 'arquivo'
]);

export function extrairChaveAcessoDeNomeArquivo(nomeArquivo?: string | null): string | undefined {
  if (!nomeArquivo) return undefined;
  return nomeArquivo.match(/\b(\d{50})\b/)?.[1];
}

export function extrairNomePacienteDeNomeArquivo(nomeArquivo?: string | null): string | undefined {
  if (!nomeArquivo) return undefined;
  const semExt = nomeArquivo.replace(/\.[a-z0-9]{2,5}$/i, '').replace(/\(\d+\)$/, '');
  const limpo = semExt.replace(/^[\s\-_]+|[\s\-_]+$/g, '').replace(/\s+/g, ' ');
  if (!limpo || /\d{5,}/.test(limpo)) return undefined;
  const palavras = limpo.split(' ').filter(p => /^[a-zA-ZÀ-ÿ]{2,}$/.test(p));
  if (palavras.length < 2) return undefined;
  if (palavras.some(p => TERMOS_ARQUIVO_GENERICOS.has(p.toLowerCase()))) return undefined;
  return palavras.join(' ');
}

function ordenarDocumentosMaisRecentes(
  docs: readonly MensagemDocumentoEvolution[]
): MensagemDocumentoEvolution[] {
  return [...docs].sort((a, b) => {
    if (a.fromMe !== b.fromMe) return a.fromMe ? -1 : 1;
    return b.timestamp - a.timestamp;
  });
}

function formatarDataIso(timestampSegundos?: number): string {
  if (!timestampSegundos || !Number.isFinite(timestampSegundos)) return 'desconhecida';
  return new Date(timestampSegundos * 1000).toISOString().slice(0, 10);
}

function resumoFonteTipo(
  tipo: 'pdf' | 'xml',
  notas: readonly NotaAnteriorDetectada[],
  baixados: number
): string {
  const doTipo = notas.filter(n => n.tipo === tipo);
  if (!doTipo.length) return `${tipo}_nfse_anterior:nenhum`;
  const expirados = doTipo.filter(n => n.midiaExpirada).length;
  const recente = doTipo[0];
  return `${tipo}_nfse_anterior:encontrados=${doTipo.length},baixados=${baixados},midia_expirada=${expirados},mais_recente=${recente.dataIso}(${recente.nomeArquivo})`;
}

async function inspecionarXmls(
  deps: InspecionarAnexosDeps,
  instancia: string,
  docs: readonly MensagemDocumentoEvolution[],
  notas: NotaAnteriorDetectada[]
): Promise<{ achado?: ResultadoInspecaoAnexosConversa; baixados: number }> {
  let baixados = 0;
  let expiradosConsecutivos = 0;
  for (const [i, doc] of ordenarDocumentosMaisRecentes(docs).entries()) {
    const base = {
      nomeArquivo: doc.fileName || 'nfse.xml',
      dataIso: formatarDataIso(doc.timestamp),
      tipo: 'xml' as const,
      chaveAcesso: extrairChaveAcessoDeNomeArquivo(doc.fileName)
    };
    if (i >= MAX_DOWNLOADS_POR_TIPO || expiradosConsecutivos >= MAX_CONSECUTIVOS_EXPIRADOS) {
      notas.push({ ...base, midiaExpirada: true });
      continue;
    }
    const bruto = await deps.baixarMidia(instancia, doc.id).catch(() => null);
    const xmlStr = decodificarXmlBase64(bruto?.base64);
    if (!xmlStr) {
      expiradosConsecutivos++;
      notas.push({ ...base, midiaExpirada: true });
      continue;
    }
    baixados++;
    expiradosConsecutivos = 0;
    notas.push({ ...base, midiaExpirada: false });
    const tom = extrairTomadorXmlNfse(xmlStr);
    if (tom.ehNfse && tom.tomadorCpf && validarCpf(tom.tomadorCpf)) {
      return {
        baixados,
        achado: {
          encontrado: true,
          origem: 'xml_nfse_anterior',
          cpf: tom.tomadorCpf,
          nome: tom.tomadorNome,
          email: tom.tomadorEmail,
          cep: tom.tomadorCep,
          nomeArquivoOrigem: base.nomeArquivo,
          notasAnterioresDetectadas: notas,
          fontesVerificadas: [resumoFonteTipo('xml', notas, baixados)]
        }
      };
    }
  }
  return { baixados };
}

async function inspecionarPdfs(
  deps: InspecionarAnexosDeps,
  instancia: string,
  docs: readonly MensagemDocumentoEvolution[],
  notas: NotaAnteriorDetectada[]
): Promise<{ achado?: ResultadoInspecaoAnexosConversa; baixados: number }> {
  let baixados = 0;
  let expiradosConsecutivos = 0;
  for (const [i, doc] of ordenarDocumentosMaisRecentes(docs).entries()) {
    const base = {
      nomeArquivo: doc.fileName || 'nfse.pdf',
      dataIso: formatarDataIso(doc.timestamp),
      tipo: 'pdf' as const,
      chaveAcesso: extrairChaveAcessoDeNomeArquivo(doc.fileName)
    };
    if (i >= MAX_DOWNLOADS_POR_TIPO || expiradosConsecutivos >= MAX_CONSECUTIVOS_EXPIRADOS) {
      notas.push({ ...base, midiaExpirada: true });
      continue;
    }
    const bruto = await deps.baixarMidia(instancia, doc.id).catch(() => null);
    const dec = decodificarBase64Midia(bruto?.base64, bruto?.mimetype || doc.mimetype || 'application/pdf');
    if (!dec.ok || dec.tipo !== 'pdf') {
      expiradosConsecutivos++;
      notas.push({ ...base, midiaExpirada: true });
      continue;
    }
    baixados++;
    expiradosConsecutivos = 0;
    notas.push({ ...base, midiaExpirada: false });
    const texto = await deps.extrairTextoPdf(dec.midia.buffer).catch(() => '');
    const nfse = extrairDadosNfsePdf(texto);
    if (nfse.ehNfse && nfse.tomadorCpf && validarCpf(nfse.tomadorCpf)) {
      return {
        baixados,
        achado: {
          encontrado: true,
          origem: 'pdf_nfse_anterior',
          cpf: nfse.tomadorCpf.replace(/\D/g, ''),
          nome: nfse.tomadorNome,
          email: nfse.tomadorEmail,
          cep: nfse.tomadorCep,
          nomeArquivoOrigem: base.nomeArquivo,
          notasAnterioresDetectadas: notas,
          fontesVerificadas: [resumoFonteTipo('pdf', notas, baixados)]
        }
      };
    }
  }
  return { baixados };
}

export async function inspecionarAnexosConversaWhatsapp(
  deps: InspecionarAnexosDeps,
  entrada: {
    readonly instancia: string;
    readonly documentosXml?: readonly MensagemDocumentoEvolution[];
    readonly documentosPdf: readonly MensagemDocumentoEvolution[];
  }
): Promise<ResultadoInspecaoAnexosConversa> {
  const notas: NotaAnteriorDetectada[] = [];
  const xmlRes = await inspecionarXmls(deps, entrada.instancia, entrada.documentosXml ?? [], notas);
  if (xmlRes.achado) return xmlRes.achado;

  const pdfRes = await inspecionarPdfs(deps, entrada.instancia, entrada.documentosPdf, notas);
  if (pdfRes.achado) return pdfRes.achado;

  const nomeSugerido = ordenarDocumentosMaisRecentes(entrada.documentosPdf)
    .map(d => extrairNomePacienteDeNomeArquivo(d.fileName))
    .find(Boolean);

  return {
    encontrado: false,
    ...(nomeSugerido ? { nomeSugeridoPorArquivo: nomeSugerido } : {}),
    notasAnterioresDetectadas: notas.slice(0, 6),
    fontesVerificadas: [
      resumoFonteTipo('xml', notas, xmlRes.baixados),
      resumoFonteTipo('pdf', notas, pdfRes.baixados)
    ]
  };
}
