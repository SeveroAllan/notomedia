/**
 * Levanta o dossiê completo de cada comprovante sem nota antes de responder ao
 * usuário: cruza dados do recibo, atendimentos da agenda digital, cadastro de
 * pacientes e histórico completo do WhatsApp, devolvendo já a classificação de
 * prontidão (`pronta_para_preparar` ou `incompleta` com hipótese). Separado do
 * scanner de mídias e de bancos para manter as regras pequenas e testáveis.
 */

import { validarCpf } from '../paciente/validar-cpf.js';
import { chaveTelefoneCanonica } from '../agente/filtro-saida-humano.js';
import { formatarValorReais } from './extrair-cpf-mensagem.js';
import { normalizarNomeParaBusca } from './cruzar-comprovante-agenda.js';
import { mascararCpfSeguro } from '../whatsapp/regras/extrair-dados-pessoais-conversa.js';
import type { AtendimentoAgendaResumo } from '../agenda/filtrar-atendimentos-agenda.js';
import type { ComprovanteSemNotaEncontrado } from '../whatsapp/regras/selecionar-comprovantes-sem-nota.js';
import {
  classificarPendenciaEmissao,
  type FonteDataConsulta
} from './regras/classificar-pendencia-emissao.js';

export type FonteCpfDossie = 'comprovante' | 'agenda' | 'cadastro' | 'conversa' | null;

export interface DadosCadastroBasicoPaciente {
  readonly nome?: string | null;
  readonly cpf?: string | null;
  readonly telefone?: string | null;
}

export interface ResultadoHistoricoContatoDossie {
  readonly cpfEncontrado: boolean;
  readonly cpfMascarado: string | null;
  readonly nomeCompleto: string | null;
  readonly email: string | null;
  readonly dataConsultaProvavel?: string | null;
}

export interface EntradaLevantarDossieComprovante {
  readonly contatoInicial: string;
  readonly pagadorNome: string | null;
  readonly remoteJid: string;
  readonly telefoneContato: string | null;
  readonly cpfRecibo: string | null;
  readonly valorCentavos: number | null;
  readonly dataComprovante: string;
  readonly atendimentosAgenda?: readonly AtendimentoAgendaResumo[];
  readonly buscarCadastroPaciente?: (entrada: {
    nome?: string | null;
    telefone?: string | null;
  }) => Promise<DadosCadastroBasicoPaciente | null>;
  readonly buscarDadosHistoricoContato?: (entrada: {
    remoteJid: string;
    telefone: string | null;
    nomeReferencia: string;
  }) => Promise<ResultadoHistoricoContatoDossie | null>;
}

export interface ResultadoDossieComprovante extends Omit<ComprovanteSemNotaEncontrado, 'telefoneParcial'> {
  readonly telefoneResolvido: string | null;
}

interface EstadoDossieMutable {
  cpfEncontrado: boolean;
  cpfFonte: FonteCpfDossie;
  cpfMascarado: string | null;
  dataConsulta: string | null;
  dataConsultaFonte: FonteDataConsulta;
  emailEncontrado: string | null;
  telefoneResolvido: string | null;
  nomeResolvido: string;
  datasCandidatas: string[];
  valorAgenda: number | null;
  nomeAgenda: string | null;
}

function deslocarDiasIso(iso: string, deltaDias: number): string {
  const ms = Date.parse(`${iso.slice(0, 10)}T12:00:00Z`);
  if (!Number.isFinite(ms)) return iso.slice(0, 10);
  return new Date(ms + deltaDias * 86_400_000).toISOString().slice(0, 10);
}

function nomesCompativeisAgenda(a: string, b: string): boolean {
  const na = normalizarNomeParaBusca(a);
  const nb = normalizarNomeParaBusca(b);
  if (!na || !nb) return false;
  if (na === nb || na.includes(nb) || nb.includes(a)) return true;
  const ta = na.split(' ').filter(t => t.length >= 3);
  const tb = nb.split(' ').filter(t => t.length >= 3);
  if (ta.length < 2 || tb.length < 2) return false;
  return ta.filter(t => tb.includes(t)).length >= 2 && ta[0] === tb[0];
}

function atendimentoCorrespondeContato(
  item: AtendimentoAgendaResumo,
  nomes: readonly string[],
  chaveTel: string
): boolean {
  if (item.situacao && /cancel|falt|ausent/i.test(item.situacao)) return false;
  const telItem = item.telefone ? chaveTelefoneCanonica(item.telefone) : '';
  if (chaveTel && telItem && telItem === chaveTel) return true;
  return nomes.some(nome => nomesCompativeisAgenda(item.paciente, nome));
}

function escolherMatchAgenda(
  base: readonly AtendimentoAgendaResumo[],
  valorCentavos: number | null
): { certo: AtendimentoAgendaResumo | null; datasCandidatas: string[] } {
  const datasUnicas = Array.from(new Set(base.map(a => a.data.slice(0, 10))));
  if (datasUnicas.length === 1) {
    const porValor = valorCentavos ? base.find(a => a.valorCentavos === valorCentavos) : undefined;
    return { certo: porValor ?? base[0]!, datasCandidatas: [] };
  }
  const porValorUnico = valorCentavos ? base.filter(a => a.valorCentavos === valorCentavos) : [];
  if (porValorUnico.length === 1) return { certo: porValorUnico[0]!, datasCandidatas: [] };
  return { certo: null, datasCandidatas: datasUnicas.slice(0, 3) };
}

function extrairCpfValido(raw?: string | null): string | null {
  if (!raw) return null;
  const digitos = raw.replace(/\D/g, '');
  return validarCpf(digitos) ? digitos : null;
}

function aplicarAgendaAoEstado(estado: EstadoDossieMutable, entrada: EntradaLevantarDossieComprovante): void {
  const lista = entrada.atendimentosAgenda;
  if (!lista?.length) return;
  const nomes = [entrada.pagadorNome, entrada.contatoInicial].filter((v): v is string => Boolean(v?.trim()));
  const chaveTel = estado.telefoneResolvido ? chaveTelefoneCanonica(estado.telefoneResolvido) : '';
  const ini = deslocarDiasIso(entrada.dataComprovante, -45);
  const fim = deslocarDiasIso(entrada.dataComprovante, 2);
  const doPaciente = lista
    .filter(a => atendimentoCorrespondeContato(a, nomes, chaveTel))
    .filter(a => a.data.slice(0, 10) >= ini && a.data.slice(0, 10) <= fim)
    .sort((a, b) => b.data.localeCompare(a.data));
  if (!doPaciente.length) return;

  const anteriores = doPaciente.filter(a => a.data.slice(0, 10) <= entrada.dataComprovante);
  const base = anteriores.length ? anteriores : doPaciente;
  const { certo, datasCandidatas } = escolherMatchAgenda(base, entrada.valorCentavos);
  const ref = certo ?? base[0]!;
  estado.nomeAgenda = ref.paciente;
  estado.datasCandidatas = datasCandidatas;
  if (certo) {
    estado.dataConsulta = certo.data.slice(0, 10);
    estado.dataConsultaFonte = 'agenda';
    estado.valorAgenda = certo.valorCentavos ?? null;
  }
  if (!estado.telefoneResolvido && ref.telefone) estado.telefoneResolvido = ref.telefone;
  const cpfAgenda = !estado.cpfEncontrado ? extrairCpfValido(ref.cpf) : null;
  if (cpfAgenda) {
    estado.cpfEncontrado = true;
    estado.cpfFonte = 'agenda';
    estado.cpfMascarado = mascararCpfSeguro(cpfAgenda);
  }
}

async function aplicarCadastroAoEstado(
  estado: EstadoDossieMutable,
  entrada: EntradaLevantarDossieComprovante
): Promise<void> {
  if (!entrada.buscarCadastroPaciente || (estado.cpfEncontrado && estado.telefoneResolvido)) return;
  const cadastro = await entrada.buscarCadastroPaciente({
    nome: estado.nomeAgenda || entrada.pagadorNome || entrada.contatoInicial,
    telefone: estado.telefoneResolvido
  }).catch(() => null);
  if (!cadastro) return;
  if (!estado.telefoneResolvido && cadastro.telefone) estado.telefoneResolvido = cadastro.telefone;
  const cpfCad = !estado.cpfEncontrado ? extrairCpfValido(cadastro.cpf) : null;
  if (cpfCad) {
    estado.cpfEncontrado = true;
    estado.cpfFonte = 'cadastro';
    estado.cpfMascarado = mascararCpfSeguro(cpfCad);
  }
}

async function aplicarHistoricoAoEstado(
  estado: EstadoDossieMutable,
  entrada: EntradaLevantarDossieComprovante
): Promise<void> {
  if (!entrada.buscarDadosHistoricoContato) return;
  if (estado.cpfEncontrado && estado.dataConsulta && estado.emailEncontrado) return;
  const hist = await entrada.buscarDadosHistoricoContato({
    remoteJid: entrada.remoteJid,
    telefone: estado.telefoneResolvido,
    nomeReferencia: estado.nomeAgenda || entrada.pagadorNome || entrada.contatoInicial
  }).catch(() => null);
  if (!hist) return;
  if (!estado.cpfEncontrado && hist.cpfEncontrado) {
    estado.cpfEncontrado = true;
    estado.cpfFonte = 'conversa';
    estado.cpfMascarado = hist.cpfMascarado;
  }
  if (!estado.dataConsulta && hist.dataConsultaProvavel && !estado.datasCandidatas.length) {
    estado.dataConsulta = hist.dataConsultaProvavel;
    estado.dataConsultaFonte = 'conversa';
  }
  estado.emailEncontrado = hist.email;
  if (hist.nomeCompleto && !entrada.pagadorNome) estado.nomeResolvido = hist.nomeCompleto;
}

export async function levantarDossieComprovante(
  entrada: EntradaLevantarDossieComprovante
): Promise<ResultadoDossieComprovante> {
  const cpfRecibo = extrairCpfValido(entrada.cpfRecibo);
  const estado: EstadoDossieMutable = {
    cpfEncontrado: Boolean(cpfRecibo),
    cpfFonte: cpfRecibo ? 'comprovante' : null,
    cpfMascarado: mascararCpfSeguro(cpfRecibo),
    dataConsulta: null,
    dataConsultaFonte: null,
    emailEncontrado: null,
    telefoneResolvido: entrada.telefoneContato,
    nomeResolvido: entrada.contatoInicial,
    datasCandidatas: [],
    valorAgenda: null,
    nomeAgenda: null
  };

  aplicarAgendaAoEstado(estado, entrada);
  await aplicarCadastroAoEstado(estado, entrada);
  await aplicarHistoricoAoEstado(estado, entrada);

  const valorCentavos = entrada.valorCentavos ?? estado.valorAgenda ?? null;
  const classificacao = classificarPendenciaEmissao({
    cpfEncontrado: estado.cpfEncontrado,
    dataConsulta: estado.dataConsulta,
    valorCentavos,
    dataComprovante: entrada.dataComprovante,
    datasCandidatas: estado.datasCandidatas
  });

  return {
    contato: estado.nomeAgenda || estado.nomeResolvido,
    pagadorNome: entrada.pagadorNome,
    valorCentavos,
    valorFormatado: formatarValorReais(valorCentavos),
    dataComprovante: entrada.dataComprovante,
    dataConsultaProvavel: estado.dataConsulta,
    dataConsultaFonte: estado.dataConsultaFonte,
    telefoneResolvido: estado.telefoneResolvido,
    cpfEncontrado: estado.cpfEncontrado,
    cpfFonte: estado.cpfFonte,
    cpfMascarado: estado.cpfMascarado,
    emailEncontrado: estado.emailEncontrado,
    situacao: classificacao.situacao,
    faltando: classificacao.faltando,
    hipoteseDataConsulta: classificacao.hipoteseDataConsulta,
    proximaAcao: classificacao.proximaAcao
  };
}
