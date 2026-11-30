/**
 * Regras puras para extrair dados do tomador (CPF validado, nome civil, e-mail,
 * CEP e telefone) e metadados fiscais de XMLs de NFS-e (Padrão Nacional v1/v2 e
 * variações ABRASF) anexados no WhatsApp ou baixados do ADN. Isolado de I/O e
 * protegido contra XML externo (XXE/ENTITY).
 */

import { XMLParser, XMLValidator } from 'fast-xml-parser';
import { validarCpf } from '../../paciente/validar-cpf.js';

export interface DadosTomadorXmlNfse {
  readonly ehNfse: boolean;
  readonly chaveAcesso: string | null;
  readonly numeroNota: string | null;
  readonly dataEmissaoIso: string | null;
  readonly dataCompetenciaIso: string | null;
  readonly valorCentavos: number | null;
  readonly descricaoServico: string | null;
  readonly informacoesAdicionais: string | null;
  readonly prestadorDocumento: string | null;
  readonly tomadorNome: string | null;
  readonly tomadorCpf: string | null;
  readonly tomadorEmail: string | null;
  readonly tomadorCep: string | null;
  readonly tomadorTelefone: string | null;
}

const PARSER_XML_SEGURO = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  removeNSPrefix: true,
  parseTagValue: false,
  trimValues: true
});

function digitos(valor: unknown): string {
  return String(valor ?? '').replace(/\D/g, '');
}

function textoLimpo(valor: unknown): string | null {
  const s = String(valor ?? '').trim();
  return s ? s : null;
}

function parseValorCentavosXml(valor: unknown): number | null {
  const s = textoLimpo(valor);
  if (!s) return null;
  const num = Number(s.replace(',', '.'));
  if (!Number.isFinite(num) || num <= 0 || num > 10_000_000) return null;
  return Math.round(num * 100);
}

function extrairDataIsoXml(raw: unknown): string | null {
  const s = textoLimpo(raw);
  if (!s) return null;
  const m = /^(\d{4}-\d{2}-\d{2})/.exec(s);
  return m?.[1] ?? null;
}

function textoLimitado(valor: unknown, max: number): string | null {
  const limpo = textoLimpo(valor);
  if (!limpo) return null;
  const compacto = limpo.replace(/\s+/g, ' ').trim();
  return compacto.length > max ? compacto.slice(0, max) : compacto;
}

function extrairBlocoTomadorNacional(xmlObj: any): Record<string, any> | null {
  const nfse = xmlObj?.NFSe?.infNFSe ?? xmlObj?.compNFSe?.infNFSe ?? xmlObj?.infNFSe;
  const dps = nfse?.DPS?.infDPS ?? xmlObj?.DPS?.infDPS ?? xmlObj?.infDPS;
  const toma = dps?.toma ?? nfse?.toma;
  if (!toma || typeof toma !== 'object') return null;

  const cpfRaw = digitos(toma.CPF);
  const endNac = toma.end?.endNac ?? toma.end;
  const serv = dps?.serv;
  return {
    chaveAcesso: textoLimpo(nfse?.['@_Id'])?.replace(/^NFS/i, '') ?? textoLimpo(nfse?.chNFSe),
    numeroNota: textoLimpo(nfse?.nNFSe ?? nfse?.nDFSe),
    dataEmissaoIso: extrairDataIsoXml(nfse?.dhProc ?? dps?.dhEmi ?? dps?.dCompet),
    dataCompetenciaIso: extrairDataIsoXml(dps?.dCompet),
    valorCentavos: parseValorCentavosXml(dps?.valores?.vServPrest?.vServ ?? nfse?.valores?.vLiq),
    descricaoServico: textoLimitado(serv?.cServ?.xDescServ ?? nfse?.xDescServ, 600),
    informacoesAdicionais: textoLimitado(serv?.infoCompl?.xInfComp ?? nfse?.xOutInf ?? dps?.infAdic, 400),
    prestadorDocumento: digitos(nfse?.emit?.CNPJ ?? nfse?.emit?.CPF ?? dps?.prest?.CNPJ ?? dps?.prest?.CPF) || null,
    tomadorNome: textoLimpo(toma.xNome),
    tomadorCpf: validarCpf(cpfRaw) ? cpfRaw : null,
    tomadorEmail: textoLimpo(toma.email),
    tomadorCep: digitos(endNac?.CEP) || null,
    tomadorTelefone: digitos(toma.fone) || null
  };
}

function extrairBlocoTomadorAbrasf(xmlObj: any): Record<string, any> | null {
  const inf =
    xmlObj?.CompNfse?.Nfse?.InfNfse
    ?? xmlObj?.ConsultarNfseResposta?.ListaNfse?.CompNfse?.Nfse?.InfNfse
    ?? xmlObj?.Nfse?.InfNfse
    ?? xmlObj?.InfNfse;
  const decl = inf?.DeclaracaoPrestacaoServico?.InfDeclaracaoPrestacaoServico;
  const toma = inf?.Tomador ?? inf?.TomadorServico ?? decl?.Tomador;
  if (!toma || typeof toma !== 'object') return null;

  const idToma = toma.IdentificacaoTomador?.CpfCnpj;
  const cpfRaw = digitos(idToma?.Cpf ?? toma.Cpf);
  const end = toma.Endereco;
  const contato = toma.Contato;
  const serv = inf?.Servico ?? decl?.Servico;
  return {
    chaveAcesso: textoLimpo(inf?.CodigoVerificacao),
    numeroNota: textoLimpo(inf?.Numero),
    dataEmissaoIso: extrairDataIsoXml(inf?.DataEmissao),
    dataCompetenciaIso: extrairDataIsoXml(decl?.Competencia ?? inf?.Competencia),
    valorCentavos: parseValorCentavosXml(serv?.Valores?.ValorServicos ?? inf?.ValoresNfse?.ValorLiquidoNfse),
    descricaoServico: textoLimitado(serv?.Discriminacao, 600),
    informacoesAdicionais: textoLimitado(inf?.OutrasInformacoes ?? decl?.OutrasInformacoes, 400),
    prestadorDocumento: digitos(inf?.PrestadorServico?.IdentificacaoPrestador?.CpfCnpj?.Cnpj ?? inf?.Prestador?.CpfCnpj?.Cnpj) || null,
    tomadorNome: textoLimpo(toma.RazaoSocial ?? toma.Nome),
    tomadorCpf: validarCpf(cpfRaw) ? cpfRaw : null,
    tomadorEmail: textoLimpo(contato?.Email),
    tomadorCep: digitos(end?.Cep) || null,
    tomadorTelefone: digitos(contato?.Telefone) || null
  };
}

export function decodificarXmlBase64(base64Bruto?: string | null): string | null {
  if (!base64Bruto?.trim()) return null;
  const idx = base64Bruto.indexOf('base64,');
  const limpo = (idx >= 0 ? base64Bruto.slice(idx + 7) : base64Bruto).trim();
  const buf = Buffer.from(limpo, 'base64');
  if (!buf.length || buf.length > 2 * 1024 * 1024) return null;
  const texto = buf.toString('utf-8').replace(/^\uFEFF/, '').trim();
  return texto.startsWith('<') ? texto : null;
}

export function extrairTomadorXmlNfse(xmlString: string): DadosTomadorXmlNfse {
  const vazio: DadosTomadorXmlNfse = {
    ehNfse: false,
    chaveAcesso: null,
    numeroNota: null,
    dataEmissaoIso: null,
    dataCompetenciaIso: null,
    valorCentavos: null,
    descricaoServico: null,
    informacoesAdicionais: null,
    prestadorDocumento: null,
    tomadorNome: null,
    tomadorCpf: null,
    tomadorEmail: null,
    tomadorCep: null,
    tomadorTelefone: null
  };
  if (!xmlString?.trim() || /<!DOCTYPE|<!ENTITY/i.test(xmlString)) return vazio;
  if (XMLValidator.validate(xmlString) !== true) return vazio;

  let parsed: any;
  try {
    parsed = PARSER_XML_SEGURO.parse(xmlString);
  } catch {
    return vazio;
  }

  const dados = extrairBlocoTomadorNacional(parsed) ?? extrairBlocoTomadorAbrasf(parsed);
  if (!dados || (!dados.tomadorCpf && !dados.tomadorNome && !dados.numeroNota)) {
    return vazio;
  }

  return {
    ehNfse: true,
    chaveAcesso: dados.chaveAcesso,
    numeroNota: dados.numeroNota,
    dataEmissaoIso: dados.dataEmissaoIso,
    dataCompetenciaIso: dados.dataCompetenciaIso,
    valorCentavos: dados.valorCentavos,
    descricaoServico: dados.descricaoServico,
    informacoesAdicionais: dados.informacoesAdicionais,
    prestadorDocumento: dados.prestadorDocumento,
    tomadorNome: dados.tomadorNome,
    tomadorCpf: dados.tomadorCpf,
    tomadorEmail: dados.tomadorEmail,
    tomadorCep: dados.tomadorCep,
    tomadorTelefone: dados.tomadorTelefone
  };
}
