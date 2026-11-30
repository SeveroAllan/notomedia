/**
 * Regras puras para reconhecer PDFs de NFS-e / DANFSe brasileiras (Padrão
 * Nacional v1/v2 e prefeituras ABRASF) e extrair os dados do tomador (nome
 * civil, CPF validado, e-mail, CEP), valor do serviço e data da emissão.
 * Descarta imediatamente PDFs que não sejam NFS-e (receitas, exames, laudos)
 * para preservar sigilo clínico e LGPD.
 */

import { validarCpf } from '../../paciente/validar-cpf.js';
import { ehNomeCivilValido } from '../../paciente/regras/validar-nome-civil.js';

export interface DadosNfseExtraidosPdf {
  ehNfse: boolean;
  tomadorNome: string | null;
  tomadorCpf: string | null;
  tomadorTipo: 'PF' | 'PJ' | 'desconhecido';
  tomadorEmail: string | null;
  tomadorCep: string | null;
  valorCentavos: number | null;
  dataEmissaoIso: string | null;
  numeroNota: string | null;
}

const MARCADORES_NFSE: readonly RegExp[] = [
  /\bDANFSe\b/i,
  /\bNFS-?e\b/i,
  /Nota\s+Fiscal\s+de\s+Servi[çc]os?\s+Eletr[ôo]nica/i,
  /Documento\s+Auxiliar\s+da\s+NFS-?e/i,
  /TOMADOR\s*(?:\/|\s+DE\s+SERVI[ÇC]OS|\s+DO\s+SERVI[ÇC]O)/i,
  /CHAVE\s+DE\s+ACESSO\s+DA\s+NFS-?e/i,
  /C[óo]digo\s+de\s+Tributa[çc][ãa]o\s+Nacional/i,
  /\bISSQN\b/i
];

const MARCADORES_NAO_NFSE = /\b(?:receitu[áa]rio|prescri[çc][ãa]o\s+m[ée]dica|atestado\s+m[ée]dico|pedido\s+de\s+exame|laudo\s+m[ée]dico|comprovante\s+de\s+(?:pix|transfer[êe]ncia|pagamento))\b/i;

function pareceTextoDeNfse(texto: string): boolean {
  let acertos = 0;
  for (const regex of MARCADORES_NFSE) {
    if (regex.test(texto)) acertos++;
  }
  if (acertos >= 2) return true;
  if (acertos === 1 && !MARCADORES_NAO_NFSE.test(texto) && /tomador/i.test(texto)) return true;
  return false;
}

function isolarBlocoTomador(texto: string): string {
  const inicio = texto.search(/TOMADOR\s*(?:\/\s*ADQUIRENTE|DE\s+SERVI[ÇC]OS?|DO\s+SERVI[ÇC]O)?/i);
  if (inicio < 0) return '';
  const trecho = texto.slice(inicio, inicio + 1400);
  const fim = trecho.search(
    /\b(?:DESTINAT[ÁA]RIO\s+DA\s+OPERA[ÇC][ÃA]O|INTERMEDI[ÁA]RIO|SERVI[ÇC]O\s+PRESTADO|DISCRIMINA[ÇC][ÃA]O\s+DOS?\s+SERVI[ÇC]OS?|TRIBUTA[ÇC][ÃA]O\s+MUNICIPAL|VALOR\s+TOTAL\s+DA\s+NFS)/i
  );
  return fim > 20 ? trecho.slice(0, fim) : trecho;
}

function extrairCpfTomador(blocoTomador: string): { cpf: string | null; tipo: 'PF' | 'PJ' | 'desconhecido' } {
  const cnpj = blocoTomador.match(/\b\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2}\b/);
  const cpfsFormatados = blocoTomador.match(/\b\d{3}\.\d{3}\.\d{3}-\d{2}\b/g) ?? [];
  for (const candidato of cpfsFormatados) {
    if (validarCpf(candidato)) return { cpf: candidato.replace(/\D/g, ''), tipo: 'PF' };
  }
  const rotulado = blocoTomador.match(/CPF(?:\s*\/\s*CNPJ(?:\s*\/\s*NIF)?)?\s*:?\s*(\d{11})\b/i);
  if (rotulado?.[1] && validarCpf(rotulado[1])) return { cpf: rotulado[1], tipo: 'PF' };
  if (cnpj) return { cpf: null, tipo: 'PJ' };
  return { cpf: null, tipo: 'desconhecido' };
}

function limparNomeCandidato(bruto: string): string {
  const limpo = bruto
    .replace(/\b(?:Munic[íi]pio|Sigla\s+UF|Endere[çc]o|C[óo]digo\s+IBGE|CEP|Telefone|E-?mail|Inscri[çc][ãa]o|CPF|CNPJ|NIF)\b[\s\S]*$/i, '')
    .replace(/^[:\s\-–—]+|[:\s\-–—]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return limpo;
}

function extrairNomeTomador(blocoTomador: string): string | null {
  const padroes = [
    /Nome\s*\/\s*Nome\s+Empresarial\s*:?\s*([A-ZÁÉÍÓÚÂÊÔÃÕÇ][A-Za-zÁÉÍÓÚÂÊÔÃÕÇáéíóúâêôãõç\s.'-]{4,90})/i,
    /Nome\s*\/\s*Raz[ãa]o\s+Social\s*:?\s*([A-ZÁÉÍÓÚÂÊÔÃÕÇ][A-Za-zÁÉÍÓÚÂÊÔÃÕÇáéíóúâêôãõç\s.'-]{4,90})/i,
    /Raz[ãa]o\s+Social\s*\/\s*Nome\s*:?\s*([A-ZÁÉÍÓÚÂÊÔÃÕÇ][A-Za-zÁÉÍÓÚÂÊÔÃÕÇáéíóúâêôãõç\s.'-]{4,90})/i,
    /\bNome\s*:?\s*([A-ZÁÉÍÓÚÂÊÔÃÕÇ][A-Za-zÁÉÍÓÚÂÊÔÃÕÇáéíóúâêôãõç\s.'-]{4,90})/i
  ];
  for (const padrao of padroes) {
    const m = padrao.exec(blocoTomador);
    if (!m?.[1]) continue;
    const nome = limparNomeCandidato(m[1]);
    if (ehNomeCivilValido(nome)) return nome;
  }
  return null;
}

function parseValorCentavosBr(str: string): number | null {
  const limpo = str.replace(/\./g, '').replace(',', '.');
  const num = Number(limpo);
  if (!Number.isFinite(num) || num <= 0 || num > 1_000_000) return null;
  return Math.round(num * 100);
}

function extrairValorCentavos(texto: string): number | null {
  const padroes = [
    /VALOR\s+DA\s+OPERA[ÇC][ÃA]O\s*\/\s*SERVI[ÇC]O\s*:?\s*R?\$?\s*(\d{1,3}(?:\.\d{3})*,\d{2}|\d+,\d{2})/i,
    /VALOR\s+DO\s+SERVI[ÇC]O\s*:?\s*R?\$?\s*(\d{1,3}(?:\.\d{3})*,\d{2}|\d+,\d{2})/i,
    /VALOR\s+TOTAL\s+DOS?\s+SERVI[ÇC]OS?\s*:?\s*R?\$?\s*(\d{1,3}(?:\.\d{3})*,\d{2}|\d+,\d{2})/i,
    /VALOR\s+L[ÍI]QUIDO\s+DA\s+NFS-?e\s*:?\s*R?\$?\s*(\d{1,3}(?:\.\d{3})*,\d{2}|\d+,\d{2})/i
  ];
  for (const padrao of padroes) {
    const m = padrao.exec(texto);
    if (m?.[1]) {
      const centavos = parseValorCentavosBr(m[1]);
      if (centavos) return centavos;
    }
  }
  return null;
}

function extrairDataEmissaoIso(texto: string): string | null {
  const padroes = [
    /DATA\s+E\s+HORA\s+DA\s+EMISS[ÃA]O(?:\s+DA\s+NFS-?e)?\s*:?\s*(\d{2})\/(\d{2})\/(\d{4})/i,
    /DATA\s+DE\s+EMISS[ÃA]O\s*:?\s*(\d{2})\/(\d{2})\/(\d{4})/i,
    /COMPET[ÊE]NCIA(?:\s+DA\s+NFS-?e)?\s*:?\s*(\d{2})\/(\d{2})\/(\d{4})/i
  ];
  for (const padrao of padroes) {
    const m = padrao.exec(texto);
    if (m?.[1] && m[2] && m[3]) return `${m[3]}-${m[2]}-${m[1]}`;
  }
  return null;
}

function extrairNumeroNota(texto: string): string | null {
  const m = /N[ÚU]MERO\s+DA\s+NFS-?e\s*:?\s*(\d{1,15})/i.exec(texto)
    ?? /N[°º]\s*(?:DA\s+)?NFS-?e\s*:?\s*(\d{1,15})/i.exec(texto);
  return m?.[1] ?? null;
}

export function extrairDadosNfsePdf(textoPdf: string): DadosNfseExtraidosPdf {
  const normalizado = String(textoPdf || '').replace(/\s+/g, ' ').trim();
  const vazio: DadosNfseExtraidosPdf = {
    ehNfse: false,
    tomadorNome: null,
    tomadorCpf: null,
    tomadorTipo: 'desconhecido',
    tomadorEmail: null,
    tomadorCep: null,
    valorCentavos: null,
    dataEmissaoIso: null,
    numeroNota: null
  };
  if (normalizado.length < 40 || !pareceTextoDeNfse(normalizado)) return vazio;

  const blocoTomador = isolarBlocoTomador(normalizado);
  const { cpf, tipo } = extrairCpfTomador(blocoTomador);
  const nome = extrairNomeTomador(blocoTomador);
  const emailMatch = blocoTomador.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i);
  const cepMatch = blocoTomador.match(/\b(\d{5})-?(\d{3})\b/);

  return {
    ehNfse: true,
    tomadorNome: nome,
    tomadorCpf: cpf,
    tomadorTipo: tipo,
    tomadorEmail: emailMatch?.[0]?.toLowerCase() ?? null,
    tomadorCep: cepMatch ? `${cepMatch[1]}${cepMatch[2]}` : null,
    valorCentavos: extrairValorCentavos(normalizado),
    dataEmissaoIso: extrairDataEmissaoIso(normalizado),
    numeroNota: extrairNumeroNota(normalizado)
  };
}
