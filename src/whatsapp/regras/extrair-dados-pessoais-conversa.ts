/**
 * Regras puras para extrair apenas dados fiscais/cadastrais (CPF validado,
 * nome civil, e-mail e CEP) do histórico completo de texto de uma conversa
 * privada no WhatsApp. Nunca persiste nem devolve conteúdo clínico; evita
 * confundir números de telefone com CPFs.
 */

import { validarCpf } from '../../paciente/validar-cpf.js';
import type { MensagemTextoConversa } from './extrair-data-consulta-conversa.js';

export interface DadosPessoaisExtraidosConversa {
  readonly cpf: string | null;
  readonly nomeCompleto: string | null;
  readonly email: string | null;
  readonly cep: string | null;
  readonly encontrado: boolean;
}

const REGEX_CPF_FORMATADO = /\b(\d{3}\.\d{3}\.\d{3}-\d{2})\b/g;
const REGEX_CPF_ROTULADO = /\bcpf\b[^\d]{0,18}(\d{3}\.?\d{3}\.?\d{3}-?\d{2})\b/gi;
const REGEX_ONZE_DIGITOS = /(?<!\d)(\d{11})(?!\d)/g;
const REGEX_EMAIL = /\b([a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,})\b/i;
const REGEX_CEP_ROTULADO = /\bcep\b[^\d]{0,12}(\d{5}-?\d{3})\b/i;
const REGEX_CEP_FORMATADO = /\b(\d{5}-\d{3})\b/;
const REGEX_NOME_ROTULADO =
  /(?:^|\n|\r)\s*(?:nome(?:\s+completo)?|paciente|titular)\s*[:=-]\s*([A-Za-zÀ-ÖØ-öø-ÿ][A-Za-zÀ-ÖØ-öø-ÿ\s'.-]{3,80})/i;
const REGEX_CONTEXTO_TELEFONE = /\b(?:tel(?:efone)?|cel(?:ular)?|fone|whats(?:app)?|contato|pix\s+(?:celular|telefone))\b[^\n]{0,16}$/i;
const REGEX_TERMO_CLINICO = /\b(?:exame|receita|mg|ml|comprimid|dose|diagn[oó]stico|cirurgia|alergia|sintoma|prontu[aá]rio)\b/i;

function normalizarTextoComparacao(valor: string): string {
  return valor
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function mascararCpfSeguro(cpf: string | null): string | null {
  const digitos = String(cpf || '').replace(/\D/g, '');
  if (digitos.length !== 11) return null;
  return `***.${digitos.slice(3, 6)}.${digitos.slice(6, 9)}-**`;
}

const PREPOSICOES_NOME = new Set(['da', 'de', 'do', 'das', 'dos', 'e']);

export function correspondeNomeContato(nomeBusca: string, candidato: string): boolean {
  const extrairTokens = (s: string) =>
    normalizarTextoComparacao(s).split(' ').filter(t => t.length >= 2 && !PREPOSICOES_NOME.has(t));
  const tokensBusca = extrairTokens(nomeBusca);
  const normCand = normalizarTextoComparacao(candidato);
  if (!tokensBusca.length || !normCand) return false;
  if (normCand.includes(tokensBusca.join(' '))) return true;
  const tokensCand = new Set(extrairTokens(candidato));
  const coincidencias = tokensBusca.filter(t => tokensCand.has(t));
  if (tokensBusca.length === 1) return coincidencias.length === 1;
  return coincidencias.length >= 2 || (coincidencias.length === 1 && tokensBusca[0] === coincidencias[0] && tokensCand.size === 1);
}

function extrairCpfDeTexto(texto: string): string | null {
  for (const m of texto.matchAll(REGEX_CPF_ROTULADO)) {
    const digitos = (m[1] ?? '').replace(/\D/g, '');
    if (validarCpf(digitos)) return digitos;
  }
  for (const m of texto.matchAll(REGEX_CPF_FORMATADO)) {
    const digitos = (m[1] ?? '').replace(/\D/g, '');
    if (validarCpf(digitos)) return digitos;
  }
  const limpoSoDigitos = texto.trim().replace(/[.\-\s]/g, '');
  if (/^\d{11}$/.test(limpoSoDigitos) && validarCpf(limpoSoDigitos)) {
    return limpoSoDigitos;
  }
  for (const m of texto.matchAll(REGEX_ONZE_DIGITOS)) {
    const digitos = m[1] ?? '';
    const idx = m.index ?? 0;
    const prefixo = texto.slice(Math.max(0, idx - 32), idx);
    if (REGEX_CONTEXTO_TELEFONE.test(prefixo)) continue;
    // Evita confundir celular brasileiro 11 dígitos (DDD + 9 + 8 dígitos) sem contexto de CPF.
    const pareceCelularBr = /^[1-9]{2}9\d{8}$/.test(digitos);
    const temPistaCadastro = /\b(?:cpf|nota|nfse|recibo|dados|cadastro|nome)\b/i.test(texto);
    if (pareceCelularBr && !temPistaCadastro) continue;
    if (validarCpf(digitos)) return digitos;
  }
  return null;
}

function limparNomeExtraido(bruto: string): string | null {
  const primeiraLinha = bruto.split(/[\n\r,;|]/)[0] ?? '';
  const semRotulos = primeiraLinha
    .replace(/\b(?:cpf|rg|data|nasc(?:imento)?|end(?:ere[cç]o)?|cep|e-?mail|tel(?:efone)?)\b.*$/i, '')
    .replace(/\s+/g, ' ')
    .trim();
  const palavras = semRotulos.split(' ').filter(Boolean);
  if (palavras.length < 2 || semRotulos.length > 80) return null;
  if (/\d/.test(semRotulos) || REGEX_TERMO_CLINICO.test(semRotulos)) return null;
  return semRotulos;
}

function extrairNomeDaMensagemCadastro(texto: string): string | null {
  const rotulado = REGEX_NOME_ROTULADO.exec(texto);
  if (rotulado?.[1]) {
    const limpo = limparNomeExtraido(rotulado[1]);
    if (limpo) return limpo;
  }
  // Em blocos tipo "Elisa Arrienti Ferreira\n123.456.789-00\nelisa@mail.com"
  const linhas = texto.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
  if (linhas.length >= 2 && linhas.length <= 8) {
    const primeira = limparNomeExtraido(linhas[0]!);
    if (primeira && !/^(?:oi|ol[aá]|bom\s+dia|boa\s+tarde|boa\s+noite|segue|dados|meu\s+cpf)/i.test(primeira)) {
      return primeira;
    }
  }
  return null;
}

const REGEX_PISTA_AGENDAMENTO_OU_FATURAMENTO =
  /\b(?:consulta|atendimento|agenda(?:d[oa]|mento)?|hor[aá]rio|marc(?:ad[oa]|amos|ou)|confirmad[oa]|sess[aã]o|retorno|segunda|ter[cç]a|quarta|quinta|sexta|s[aá]bado|ontem|hoje|amanh[aã]|pix|comprovante|pagamento|paga|nota|nfse|recibo|cpf|e-?mail|cadastro|cep|valor|reajuste|combinad[oa]|r\$)\b/i;
const REGEX_PISTA_VALOR_FINANCEIRO = /\b(?:valor|reajuste|combinad[oa]|r\$|paga)\b|\b\d{2,4}[.,]\d{2}\b/i;

function sanitizarTrechoMensagem(msg: MensagemTextoConversa): string {
  const texto = String(msg.texto || '').replace(/\s+/g, ' ').trim();
  const semCpf = texto
    .replace(/\b\d{3}\.\d{3}\.\d{3}-\d{2}\b/g, '[CPF]')
    .replace(/(?<!\d)\d{11}(?!\d)/g, m => (validarCpf(m) ? '[CPF]' : m));
  const dataMsg = msg.timestamp > 0
    ? new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date(msg.timestamp * 1000))
    : '';
  const autor = msg.fromMe ? 'Consultório' : 'Contato';
  return `${dataMsg ? `[${dataMsg}] ` : ''}${autor}: ${semCpf.slice(0, 260)}`;
}

/**
 * Seleciona trechos curtos e estritamente sanitizados (sem CPF bruto e sem
 * conteúdo clínico) relacionados a agendamento/faturamento, preservando tanto
 * os combinados mais recentes quanto regras históricas de valor da consulta.
 */
export function selecionarTrechosAdministrativosSanitizados(
  mensagens: readonly MensagemTextoConversa[],
  limite = 6
): string[] {
  const elegiveis = [...mensagens]
    .filter(msg => {
      const texto = String(msg.texto || '').replace(/\s+/g, ' ').trim();
      return texto.length > 0 && texto.length <= 700
        && REGEX_PISTA_AGENDAMENTO_OU_FATURAMENTO.test(texto)
        && !REGEX_TERMO_CLINICO.test(texto);
    })
    .sort((a, b) => b.timestamp - a.timestamp);

  const selecionados: MensagemTextoConversa[] = elegiveis.slice(0, limite);
  const vistos = new Set(selecionados.map(m => `${m.timestamp}:${m.texto.slice(0, 40)}`));
  // Garante visibilidade de mensagens mais antigas definindo valor/reajuste da consulta.
  for (const msg of elegiveis.slice(limite)) {
    if (selecionados.length >= limite + 4) break;
    if (!REGEX_PISTA_VALOR_FINANCEIRO.test(msg.texto)) continue;
    const chave = `${msg.timestamp}:${msg.texto.slice(0, 40)}`;
    if (vistos.has(chave)) continue;
    vistos.add(chave);
    selecionados.push(msg);
  }

  return selecionados.sort((a, b) => b.timestamp - a.timestamp).map(sanitizarTrechoMensagem);
}

export function extrairDadosPessoaisConversa(
  mensagens: readonly MensagemTextoConversa[]
): DadosPessoaisExtraidosConversa {
  const ordenadas = [...mensagens].sort((a, b) => {
    // Prioriza mensagens enviadas pelo próprio paciente; dentro disso, mais recentes primeiro.
    if (a.fromMe !== b.fromMe) return a.fromMe ? 1 : -1;
    return b.timestamp - a.timestamp;
  });

  let cpf: string | null = null;
  let nomeCompleto: string | null = null;
  let email: string | null = null;
  let cep: string | null = null;

  for (const msg of ordenadas) {
    const texto = String(msg.texto || '').trim();
    if (!texto || texto.length > 2500) continue;

    const cpfMsg = extrairCpfDeTexto(texto);
    if (!cpf && cpfMsg) {
      cpf = cpfMsg;
      if (!nomeCompleto) nomeCompleto = extrairNomeDaMensagemCadastro(texto);
      if (!email) {
        const em = REGEX_EMAIL.exec(texto);
        if (em?.[1]) email = em[1].toLowerCase();
      }
      if (!cep) {
        const c = REGEX_CEP_ROTULADO.exec(texto) ?? REGEX_CEP_FORMATADO.exec(texto);
        if (c?.[1]) cep = c[1].replace(/\D/g, '');
      }
      continue;
    }

    const ehMensagemCadastro = /\b(?:cpf|nota|dados|cadastro|e-?mail|cep|nome\s+completo)\b/i.test(texto);
    if (!ehMensagemCadastro) continue;

    if (!nomeCompleto) nomeCompleto = extrairNomeDaMensagemCadastro(texto);
    if (!email) {
      const em = REGEX_EMAIL.exec(texto);
      if (em?.[1]) email = em[1].toLowerCase();
    }
    if (!cep) {
      const c = REGEX_CEP_ROTULADO.exec(texto);
      if (c?.[1]) cep = c[1].replace(/\D/g, '');
    }
  }

  return {
    cpf,
    nomeCompleto,
    email,
    cep,
    encontrado: Boolean(cpf || email || nomeCompleto)
  };
}
