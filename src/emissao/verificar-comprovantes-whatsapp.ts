/**
 * Caso de uso para conferir nas conversas privadas recentes do WhatsApp
 * conectado quem enviou comprovante de pagamento (imagem ou PDF) e ainda não
 * recebeu PDF de NFS-e depois. Não depende de Certificado A1 nem de agenda
 * digital, e descarta em memória qualquer mídia clínica que não seja recibo.
 */

import type { AtendimentoAgendaResumo } from '../agenda/filtrar-atendimentos-agenda.js';
import { extrairDadosNfsePdf } from '../fiscal/regras/extrair-dados-nfse-pdf.js';
import {
  decodificarBase64Midia,
  type DadosComprovanteExtraido,
  type PortaLerComprovante
} from '../midia/midia-tipos.js';
import { chaveAtendimentoSemNota } from './cruzar-comprovante-agenda.js';
import {
  levantarDossieComprovante,
  type DadosCadastroBasicoPaciente
} from './levantar-dossie-comprovante.js';
import {
  formatarDataTimestampSp,
  selecionarConversasComMidiaRecente,
  textoPdfSugereComprovante,
  type CandidatoMidiaConversa,
  type ComprovanteSemNotaEncontrado,
  type ContatoChatWhatsapp,
  type MensagemMidiaWhatsapp,
  type ResultadoVerificacaoComprovantesWhatsapp
} from '../whatsapp/regras/selecionar-comprovantes-sem-nota.js';

export interface VerificarComprovantesWhatsappDeps {
  readonly listarMensagensMidia: (
    instancia: string,
    opcoes?: { limite?: number; pagina?: number }
  ) => Promise<MensagemMidiaWhatsapp[]>;
  readonly listarContatosChats?: (instancia: string) => Promise<ContatoChatWhatsapp[]>;
  readonly baixarMidia: (
    instancia: string,
    mensagemId: string
  ) => Promise<{ base64?: string; mimetype?: string } | null>;
  readonly extrairTextoPdf: (buffer: Buffer) => Promise<string>;
  readonly lerComprovante: PortaLerComprovante['ler'];
  readonly buscarAtendimentosAgenda?: (dias: number) => Promise<readonly AtendimentoAgendaResumo[]>;
  readonly buscarCadastroPaciente?: (entrada: {
    nome?: string | null;
    telefone?: string | null;
  }) => Promise<DadosCadastroBasicoPaciente | null>;
  readonly buscarNomePacientePorTelefone?: (telefone: string) => Promise<string | null>;
  readonly buscarDadosHistoricoContato?: (entrada: {
    remoteJid: string;
    telefone: string | null;
    nomeReferencia: string;
  }) => Promise<{
    cpfEncontrado: boolean;
    cpfMascarado: string | null;
    nomeCompleto: string | null;
    email: string | null;
    dataConsultaProvavel?: string | null;
  } | null>;
  readonly aoIdentificarContato?: (entrada: {
    nome: string;
    remoteJid: string;
    telefone: string | null;
  }) => void;
  readonly listarChavesEmitidas?: () => Promise<ReadonlySet<string>>;
  readonly agoraSec?: () => number;
}

function mascararTelefoneFinal(telefone: string | null): string | null {
  const digitos = String(telefone || '').replace(/\D/g, '');
  return digitos.length >= 4 ? `final ${digitos.slice(-4)}` : null;
}

async function verificarSePdfEhNfse(
  deps: Pick<VerificarComprovantesWhatsappDeps, 'baixarMidia' | 'extrairTextoPdf'>,
  instancia: string,
  candidato: CandidatoMidiaConversa
): Promise<boolean> {
  const bruto = await deps.baixarMidia(instancia, candidato.mensagemId).catch(() => null);
  const dec = decodificarBase64Midia(bruto?.base64, bruto?.mimetype || candidato.mimetype || 'application/pdf');
  if (!dec.ok || dec.tipo !== 'pdf') return false;
  const texto = await deps.extrairTextoPdf(dec.midia.buffer).catch(() => '');
  return extrairDadosNfsePdf(texto).ehNfse;
}

async function inspecionarCandidatoEntrada(
  deps: Pick<VerificarComprovantesWhatsappDeps, 'baixarMidia' | 'extrairTextoPdf' | 'lerComprovante'>,
  instancia: string,
  candidato: CandidatoMidiaConversa
): Promise<{ usouIa: boolean; erroLeitura: boolean; dados: DadosComprovanteExtraido | null }> {
  const bruto = await deps.baixarMidia(instancia, candidato.mensagemId).catch(() => null);
  const fallbackMime = candidato.tipoMidia === 'imagem' ? 'image/jpeg' : 'application/pdf';
  const dec = decodificarBase64Midia(bruto?.base64, bruto?.mimetype || candidato.mimetype || fallbackMime);
  if (!dec.ok || (dec.tipo !== 'imagem' && dec.tipo !== 'pdf')) {
    return { usouIa: false, erroLeitura: !bruto?.base64, dados: null };
  }
  if (candidato.fileName) dec.midia.nomeArquivo = candidato.fileName;

  if (dec.tipo === 'pdf') {
    const texto = await deps.extrairTextoPdf(dec.midia.buffer).catch(() => '');
    if (extrairDadosNfsePdf(texto).ehNfse) return { usouIa: false, erroLeitura: false, dados: null };
    if (texto.trim().length >= 40 && !textoPdfSugereComprovante(texto)) {
      return { usouIa: false, erroLeitura: false, dados: null };
    }
  }

  const leitura = await deps.lerComprovante(dec.midia).catch(() => ({ ok: false as const, motivo: 'LEITURA_COMPROVANTE_INDISPONIVEL' }));
  if (!leitura.ok) {
    const erroTecnico = leitura.motivo !== 'TIPO_NAO_COMPROVANTE';
    return { usouIa: true, erroLeitura: erroTecnico, dados: null };
  }
  if (!leitura.dados.ehComprovante) {
    return { usouIa: true, erroLeitura: false, dados: null };
  }
  return { usouIa: true, erroLeitura: false, dados: leitura.dados };
}

interface ResultadoAnaliseConversa {
  readonly usouIa: number;
  readonly encontrados: number;
  readonly jaComNota: number;
  readonly falhasLeitura: number;
  readonly pendente: ComprovanteSemNotaEncontrado | null;
  readonly limiteAtingido: boolean;
}

async function montarItemPendente(entrada: {
  instancia: string;
  conversa: ReturnType<typeof selecionarConversasComMidiaRecente>[number];
  dados: DadosComprovanteExtraido;
  mensagemId: string;
  timestampCand: number;
  chavesEmitidas: ReadonlySet<string>;
  atendimentosAgenda: readonly AtendimentoAgendaResumo[];
  deps: VerificarComprovantesWhatsappDeps;
}): Promise<{ jaComNota: boolean; pendente: ComprovanteSemNotaEncontrado | null }> {
  const { conversa, dados, deps } = entrada;
  const nomeConhecido = conversa.telefoneContato && deps.buscarNomePacientePorTelefone
    ? await deps.buscarNomePacientePorTelefone(conversa.telefoneContato).catch(() => null)
    : null;
  const pagador = dados.nomePagador?.trim() || null;
  const contato = nomeConhecido || conversa.contatoNome || pagador || 'Paciente no WhatsApp';
  const dataComprovante = dados.dataPagamento || formatarDataTimestampSp(entrada.timestampCand);

  if (entrada.chavesEmitidas.has(chaveAtendimentoSemNota(pagador || contato, dataComprovante))) {
    return { jaComNota: true, pendente: null };
  }
  deps.aoIdentificarContato?.({ nome: pagador || contato, remoteJid: conversa.remoteJid, telefone: conversa.telefoneContato });

  const { telefoneResolvido, ...dossie } = await levantarDossieComprovante({
    contatoInicial: contato,
    pagadorNome: pagador,
    remoteJid: conversa.remoteJid,
    telefoneContato: conversa.telefoneContato,
    cpfRecibo: dados.cpfPagador ?? null,
    valorCentavos: dados.valorCentavos ?? null,
    dataComprovante,
    atendimentosAgenda: entrada.atendimentosAgenda,
    buscarCadastroPaciente: deps.buscarCadastroPaciente,
    buscarDadosHistoricoContato: deps.buscarDadosHistoricoContato
  });

  if (entrada.chavesEmitidas.has(chaveAtendimentoSemNota(dossie.contato, dossie.dataConsultaProvavel ?? dataComprovante))) {
    return { jaComNota: true, pendente: null };
  }
  return {
    jaComNota: false,
    pendente: {
      ...dossie,
      remoteJid: conversa.remoteJid,
      mensagemId: entrada.mensagemId,
      telefoneParcial: mascararTelefoneFinal(telefoneResolvido ?? conversa.telefoneContato)
    }
  };
}

async function analisarConversaSemNota(entrada: {
  instancia: string;
  conversa: ReturnType<typeof selecionarConversasComMidiaRecente>[number];
  limiteIaRestante: number;
  chavesEmitidas: ReadonlySet<string>;
  atendimentosAgenda: readonly AtendimentoAgendaResumo[];
  deps: VerificarComprovantesWhatsappDeps;
}): Promise<ResultadoAnaliseConversa> {
  for (const pdfSaida of entrada.conversa.notasSaidaApos) {
    if (await verificarSePdfEhNfse(entrada.deps, entrada.instancia, pdfSaida)) {
      return { usouIa: 0, encontrados: 0, jaComNota: 1, falhasLeitura: 0, pendente: null, limiteAtingido: false };
    }
  }
  let usouIa = 0;
  let falhasLeitura = 0;
  for (const cand of entrada.conversa.comprovantesCandidatos) {
    if (usouIa >= entrada.limiteIaRestante) {
      return { usouIa, encontrados: 0, jaComNota: 0, falhasLeitura, pendente: null, limiteAtingido: true };
    }
    const inspecao = await inspecionarCandidatoEntrada(entrada.deps, entrada.instancia, cand);
    if (inspecao.usouIa) usouIa++;
    if (inspecao.erroLeitura) falhasLeitura++;
    if (!inspecao.dados) continue;

    const item = await montarItemPendente({
      instancia: entrada.instancia,
      conversa: entrada.conversa,
      dados: inspecao.dados,
      mensagemId: cand.mensagemId,
      timestampCand: cand.timestamp,
      chavesEmitidas: entrada.chavesEmitidas,
      atendimentosAgenda: entrada.atendimentosAgenda,
      deps: entrada.deps
    });
    return {
      usouIa,
      encontrados: 1,
      jaComNota: item.jaComNota ? 1 : 0,
      falhasLeitura,
      pendente: item.pendente,
      limiteAtingido: false
    };
  }
  return { usouIa, encontrados: 0, jaComNota: 0, falhasLeitura, pendente: null, limiteAtingido: false };
}

export async function verificarComprovantesSemNotaWhatsapp(
  entrada: {
    instancia: string;
    dias?: number;
    maxConversas?: number;
    maxVerificacoesIa?: number;
  },
  deps: VerificarComprovantesWhatsappDeps
): Promise<ResultadoVerificacaoComprovantesWhatsapp> {
  const periodoDias = Math.min(90, Math.max(1, Math.round(entrada.dias ?? 30)));
  if (!entrada.instancia) {
    return {
      ok: false,
      periodoDias,
      conversasAnalisadas: 0,
      comprovantesEncontrados: 0,
      jaComNota: 0,
      pendentesSemNota: [],
      motivo: 'WHATSAPP_NAO_CONECTADO'
    };
  }

  const [midiasP1, contatosChats, chavesEmitidas, atendimentosAgenda] = await Promise.all([
    deps.listarMensagensMidia(entrada.instancia, { limite: 100, pagina: 1 }).catch(() => []),
    deps.listarContatosChats ? deps.listarContatosChats(entrada.instancia).catch(() => []) : Promise.resolve([]),
    deps.listarChavesEmitidas ? deps.listarChavesEmitidas().catch(() => new Set<string>()) : Promise.resolve(new Set<string>()),
    deps.buscarAtendimentosAgenda
      ? deps.buscarAtendimentosAgenda(Math.min(Math.max(periodoDias + 15, 30), 60)).catch(() => [])
      : Promise.resolve([])
  ]);
  const midiasP2 = midiasP1.length >= 100
    ? await deps.listarMensagensMidia(entrada.instancia, { limite: 100, pagina: 2 }).catch(() => [])
    : [];
  const midias = [...midiasP1, ...midiasP2];

  const conversas = selecionarConversasComMidiaRecente(midias, {
    janelaDias: periodoDias,
    maxConversas: entrada.maxConversas ?? 25,
    maxCandidatosPorConversa: 2,
    agoraSec: deps.agoraSec?.(),
    contatosChats
  });

  const maxIa = Math.min(25, Math.max(1, entrada.maxVerificacoesIa ?? 20));
  let chamadasIa = 0;
  let comprovantesEncontrados = 0;
  let jaComNota = 0;
  let leiturasComFalha = 0;
  let limiteAtingido = false;
  const pendentesSemNota: ComprovanteSemNotaEncontrado[] = [];

  for (let i = 0; i < conversas.length;) {
    const restante = maxIa - chamadasIa;
    if (restante <= 0) {
      limiteAtingido = true;
      break;
    }
    const tamLote = restante >= 6 ? 3 : 1;
    const lote = conversas.slice(i, i + tamLote);
    const resultados = await Promise.all(
      lote.map(conversa => analisarConversaSemNota({
        instancia: entrada.instancia,
        conversa,
        limiteIaRestante: tamLote === 1 ? restante : 2,
        chavesEmitidas,
        atendimentosAgenda,
        deps
      }))
    );
    for (const r of resultados) {
      chamadasIa += r.usouIa;
      comprovantesEncontrados += r.encontrados;
      jaComNota += r.jaComNota;
      leiturasComFalha += r.falhasLeitura;
      if (r.pendente) pendentesSemNota.push(r.pendente);
      if (r.limiteAtingido) limiteAtingido = true;
    }
    if (limiteAtingido) break;
    i += lote.length;
  }

  const incompleta = limiteAtingido || leiturasComFalha > 0;
  const aviso = leiturasComFalha > 0
    ? `Não foi possível ler ${leiturasComFalha} anexo(s) recebido(s) por falha no leitor de comprovantes; não conclua que está tudo sem pendências.`
    : limiteAtingido
      ? 'A varredura atingiu o limite de leituras por rodada e pode haver conversas mais antigas não inspecionadas.'
      : undefined;

  return {
    ok: true,
    periodoDias,
    conversasAnalisadas: conversas.length,
    comprovantesEncontrados,
    jaComNota,
    ...(leiturasComFalha > 0 ? { leiturasComFalha } : {}),
    ...(incompleta ? { incompleta: true } : {}),
    pendentesSemNota,
    ...(limiteAtingido ? { limiteAtingido: true } : {}),
    ...(aviso ? { aviso } : {})
  };
}
