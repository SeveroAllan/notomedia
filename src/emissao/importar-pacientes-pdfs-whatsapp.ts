/**
 * Caso de uso para importar dados de pacientes (nome civil, CPF validado,
 * telefone WhatsApp, e-mail, CEP e valor padrão da consulta) a partir do último
 * PDF de NFS-e enviado em cada conversa privada do WhatsApp do consultório.
 * Depende apenas de portas injetadas para permanecer 100% testável em memória,
 * descartando em RAM qualquer PDF que não seja NFS-e (receitas, exames, laudos).
 */

import {
  extrairDadosNfsePdf,
  type DadosNfseExtraidosPdf
} from '../fiscal/regras/extrair-dados-nfse-pdf.js';
import {
  selecionarUltimoPdfPorConversa,
  type MensagemDocumentoEvolution
} from '../whatsapp/regras/selecionar-ultimo-pdf-por-conversa.js';

export interface PacienteExtraidoDePdf {
  contaId: string;
  medicoId: string;
  telefone: string;
  nome: string;
  cpf: string;
  email: string | null;
  cep: string | null;
  valorPadraoCentavos: number | null;
  ultimaEmissaoPdfEm: string | null;
}

export interface ResultadoImportacaoPdfsWhatsapp {
  ok: boolean;
  conversasAnalisadas: number;
  pdfsInspecionados: number;
  nfsesEncontradas: number;
  pacientesImportados: number;
  pacientesAtualizados: number;
  ignoradosNaoNfse: number;
  erros: number;
  motivo?: string;
}

export interface ImportarPacientesPdfsDeps {
  listarMensagensDocumentos: (
    instancia: string,
    opcoes?: { limite?: number; pagina?: number }
  ) => Promise<MensagemDocumentoEvolution[]>;
  baixarMidia: (
    instancia: string,
    mensagemId: string
  ) => Promise<{ base64?: string; mimetype?: string } | null>;
  extrairTextoPdf: (buffer: Buffer) => Promise<string>;
  salvarPaciente: (paciente: PacienteExtraidoDePdf) => Promise<'criado' | 'atualizado'>;
  extrairNfseFallbackIa?: (entrada: {
    textoPdf: string;
    base64?: string;
  }) => Promise<DadosNfseExtraidosPdf | null>;
}

function decodificarBase64Pdf(bruto?: string): Buffer | null {
  if (!bruto?.trim()) return null;
  const limpo = bruto.includes('base64,') ? bruto.slice(bruto.indexOf('base64,') + 7) : bruto;
  const buf = Buffer.from(limpo.trim(), 'base64');
  return buf.length >= 16 ? buf : null;
}

async function coletarDocumentosInstancia(
  deps: ImportarPacientesPdfsDeps,
  instancia: string,
  maxPaginas: number
): Promise<MensagemDocumentoEvolution[]> {
  const todos: MensagemDocumentoEvolution[] = [];
  for (let pagina = 1; pagina <= maxPaginas; pagina++) {
    const lote = await deps.listarMensagensDocumentos(instancia, { limite: 100, pagina });
    if (!lote.length) break;
    todos.push(...lote);
    if (lote.length < 100) break;
  }
  return todos;
}

async function tentarExtrairNfseDeCandidato(
  deps: ImportarPacientesPdfsDeps,
  instancia: string,
  mensagemId: string
): Promise<DadosNfseExtraidosPdf | null> {
  const midia = await deps.baixarMidia(instancia, mensagemId);
  const buffer = decodificarBase64Pdf(midia?.base64);
  if (!buffer) return null;

  const texto = await deps.extrairTextoPdf(buffer);
  const extraido = extrairDadosNfsePdf(texto);
  if (extraido.ehNfse && extraido.tomadorNome && extraido.tomadorCpf) {
    return extraido;
  }
  if (deps.extrairNfseFallbackIa && (extraido.ehNfse || texto.length < 40)) {
    return deps.extrairNfseFallbackIa({ textoPdf: texto, base64: midia?.base64 });
  }
  return extraido;
}

export async function importarPacientesDosPdfsWhatsapp(
  entrada: {
    contaId: string;
    medicoId: string;
    instancia: string;
    maxConversas?: number;
    maxPaginas?: number;
    incluirRecebidos?: boolean;
  },
  deps: ImportarPacientesPdfsDeps
): Promise<ResultadoImportacaoPdfsWhatsapp> {
  if (!entrada.instancia || !entrada.medicoId) {
    return {
      ok: false,
      conversasAnalisadas: 0,
      pdfsInspecionados: 0,
      nfsesEncontradas: 0,
      pacientesImportados: 0,
      pacientesAtualizados: 0,
      ignoradosNaoNfse: 0,
      erros: 0,
      motivo: 'INSTANCIA_OU_PROFISSIONAL_AUSENTE'
    };
  }

  const documentos = await coletarDocumentosInstancia(deps, entrada.instancia, entrada.maxPaginas ?? 3);
  const conversas = selecionarUltimoPdfPorConversa(documentos, {
    maxConversas: entrada.maxConversas ?? 80,
    maxCandidatosPorConversa: 3,
    incluirRecebidos: entrada.incluirRecebidos
  });

  let pdfsInspecionados = 0;
  let nfsesEncontradas = 0;
  let pacientesImportados = 0;
  let pacientesAtualizados = 0;
  let ignoradosNaoNfse = 0;
  let erros = 0;

  for (const conversa of conversas) {
    for (const candidato of conversa.candidatos) {
      pdfsInspecionados++;
      try {
        const dados = await tentarExtrairNfseDeCandidato(deps, entrada.instancia, candidato.mensagemId);
        if (!dados || !dados.ehNfse) {
          ignoradosNaoNfse++;
          continue;
        }
        nfsesEncontradas++;
        if (!dados.tomadorNome || !dados.tomadorCpf) {
          continue;
        }
        const acao = await deps.salvarPaciente({
          contaId: entrada.contaId,
          medicoId: entrada.medicoId,
          telefone: conversa.telefoneContato,
          nome: dados.tomadorNome,
          cpf: dados.tomadorCpf,
          email: dados.tomadorEmail,
          cep: dados.tomadorCep,
          valorPadraoCentavos: dados.valorCentavos,
          ultimaEmissaoPdfEm: dados.dataEmissaoIso
        });
        if (acao === 'criado') pacientesImportados++;
        else pacientesAtualizados++;
        // Já encontrou e gravou o último PDF de NFS-e desta conversa: avança para a próxima conversa.
        break;
      } catch {
        erros++;
      }
    }
  }

  return {
    ok: true,
    conversasAnalisadas: conversas.length,
    pdfsInspecionados,
    nfsesEncontradas,
    pacientesImportados,
    pacientesAtualizados,
    ignoradosNaoNfse,
    erros
  };
}
