/**
 * Caso de uso para buscar dados fiscais/cadastrais de um paciente (CPF validado,
 * nome civil, e-mail e CEP) percorrendo o histórico completo da conversa daquele
 * contato no WhatsApp conectado (mensagens de texto e PDFs de NFS-e antigos),
 * salvando automaticamente no cadastro de pacientes quando encontrar o CPF.
 */

import { validarCpf } from '../paciente/validar-cpf.js';
import { gerarVariantesTelefoneBrasileiro } from '../whatsapp/variantes-telefone-brasileiro.js';
import {
  extrairDataConsultaConversa,
  type MensagemTextoConversa
} from '../whatsapp/regras/extrair-data-consulta-conversa.js';
import {
  correspondeNomeContato,
  extrairDadosPessoaisConversa,
  mascararCpfSeguro,
  selecionarTrechosAdministrativosSanitizados
} from '../whatsapp/regras/extrair-dados-pessoais-conversa.js';
import type { ContatoChatWhatsapp } from '../whatsapp/regras/selecionar-comprovantes-sem-nota.js';
import type { MensagemDocumentoEvolution } from '../whatsapp/regras/selecionar-ultimo-pdf-por-conversa.js';
import type { PacienteExtraidoDePdf } from './importar-pacientes-pdfs-whatsapp.js';
import {
  inspecionarAnexosConversaWhatsapp,
  type NotaAnteriorDetectada
} from './inspecionar-anexos-conversa-whatsapp.js';

export interface HistoricoCompletoConversaWhatsapp {
  readonly mensagensTexto: MensagemTextoConversa[];
  readonly documentosPdf: MensagemDocumentoEvolution[];
  readonly documentosXml?: MensagemDocumentoEvolution[];
}

export interface ResultadoTomadorXmlEmitido {
  readonly disponivel: boolean;
  readonly tomador: {
    readonly cpf?: string | null;
    readonly cpfMascarado: string | null;
    readonly nomeCompleto: string | null;
    readonly email: string | null;
    readonly cep: string | null;
    readonly telefone: string | null;
    readonly chaveAcesso?: string | null;
  } | null;
  readonly motivoIndisponibilidade?: string;
}

export interface BuscarDadosPacienteHistoricoDeps {
  readonly listarHistoricoCompletoConversa: (
    instancia: string,
    remoteJid: string,
    opcoes?: { maxPaginas?: number; porPagina?: number }
  ) => Promise<HistoricoCompletoConversaWhatsapp>;
  readonly listarContatosChats?: (instancia: string) => Promise<ContatoChatWhatsapp[]>;
  readonly baixarMidia: (
    instancia: string,
    mensagemId: string
  ) => Promise<{ base64?: string; mimetype?: string } | null>;
  readonly extrairTextoPdf: (buffer: Buffer) => Promise<string>;
  readonly salvarPaciente?: (paciente: PacienteExtraidoDePdf) => Promise<'criado' | 'atualizado'>;
  readonly buscarTomadorXmlsEmitidos?: (entrada: {
    nomeBusca?: string | null;
    telefone?: string | null;
  }) => Promise<ResultadoTomadorXmlEmitido>;
}

export interface ResultadoBuscaDadosPacienteWhatsapp {
  readonly ok: boolean;
  readonly encontrado: boolean;
  readonly cpfEncontrado: boolean;
  /** Somente para uso interno do orquestrador/gravação — nunca expor em logs nem memória. */
  readonly cpf?: string | null;
  readonly cpfMascarado: string | null;
  readonly nomeCompleto: string | null;
  readonly email: string | null;
  readonly cep: string | null;
  readonly telefone: string | null;
  readonly remoteJid?: string | null;
  readonly dataConsultaProvavel?: string | null;
  readonly confiancaDataConsulta?: 'alta' | 'media' | 'nenhuma';
  readonly trechosAdministrativos?: string[];
  readonly fontesVerificadas?: string[];
  readonly notasAnterioresDetectadas?: readonly NotaAnteriorDetectada[];
  readonly origem: 'mensagem_conversa' | 'pdf_nfse_anterior' | 'xml_nfse_anterior' | 'xml_adn' | 'nao_encontrado';
  readonly mensagensAnalisadas: number;
  readonly salvoNoCadastro: boolean;
  readonly motivo?: string;
}

function extrairTelefoneDeJid(jid?: string | null): string | null {
  const m = /^(\d{10,15})@s\.whatsapp\.net$/i.exec(String(jid || '').trim());
  return m?.[1] ?? null;
}

async function resolverAlvosConversa(
  entrada: {
    instancia: string;
    remoteJid?: string | null;
    telefone?: string | null;
    nomeBusca?: string | null;
  },
  deps: Pick<BuscarDadosPacienteHistoricoDeps, 'listarContatosChats'>
): Promise<Array<{ remoteJid: string; telefone: string | null; nomeContato: string | null }>> {
  const alvos: Array<{ remoteJid: string; telefone: string | null; nomeContato: string | null }> = [];
  const vistos = new Set<string>();
  const adicionar = (remoteJid: string, telefone: string | null, nomeContato: string | null) => {
    const limpo = remoteJid.trim();
    if (!limpo || limpo.endsWith('@g.us') || limpo === 'status@broadcast') return;
    const chave = limpo.toLowerCase();
    if (vistos.has(chave)) return;
    vistos.add(chave);
    alvos.push({ remoteJid: limpo, telefone: telefone ?? extrairTelefoneDeJid(limpo), nomeContato });
  };

  if (entrada.remoteJid) {
    adicionar(entrada.remoteJid, entrada.telefone ?? null, null);
  }
  if (entrada.telefone) {
    const variantes = gerarVariantesTelefoneBrasileiro(entrada.telefone)
      .filter(v => v.startsWith('55') && v.length >= 12);
    for (const v of variantes.slice(0, 2)) {
      adicionar(`${v}@s.whatsapp.net`, v, null);
    }
  }

  if (deps.listarContatosChats && !entrada.remoteJid && (entrada.nomeBusca || entrada.telefone)) {
    const chats = await deps.listarContatosChats(entrada.instancia).catch(() => []);
    const variantesTel = entrada.telefone ? gerarVariantesTelefoneBrasileiro(entrada.telefone) : [];
    for (const c of chats) {
      const telAlt = extrairTelefoneDeJid(c.remoteJidAlt) ?? extrairTelefoneDeJid(c.remoteJid);
      const bateTel = Boolean(telAlt && variantesTel.includes(telAlt));
      const bateNome = Boolean(entrada.nomeBusca && c.pushName && correspondeNomeContato(entrada.nomeBusca, c.pushName));
      if (bateTel || bateNome) {
        adicionar(c.remoteJid, telAlt, c.pushName?.trim() || null);
      }
    }
  }

  return alvos.slice(0, 4);
}

interface EstadoColetaHistorico {
  totalMensagens: number;
  melhorNome: string | null;
  melhorEmail: string | null;
  melhorCep: string | null;
  melhorTelefone: string | null;
  melhorJid: string | null;
  melhorDataConsulta: string | null;
  melhorConfiancaData: 'alta' | 'media' | 'nenhuma';
  trechosAdministrativos: string[];
  fontesVerificadas: string[];
  notasAnterioresDetectadas: NotaAnteriorDetectada[];
}

async function persistirCpfDescoberto(
  deps: Pick<BuscarDadosPacienteHistoricoDeps, 'salvarPaciente'>,
  entrada: { contaId: string; medicoId?: string | null; nome: string; cpf: string; telefone: string; email: string | null; cep: string | null }
): Promise<boolean> {
  if (!deps.salvarPaciente || !entrada.medicoId) return false;
  return deps.salvarPaciente({
    contaId: entrada.contaId,
    medicoId: entrada.medicoId,
    telefone: entrada.telefone,
    nome: entrada.nome,
    cpf: entrada.cpf,
    email: entrada.email,
    cep: entrada.cep,
    valorPadraoCentavos: null,
    ultimaEmissaoPdfEm: null
  }).then(() => true).catch(() => false);
}

async function resolverPorAdnFallback(
  deps: Pick<BuscarDadosPacienteHistoricoDeps, 'buscarTomadorXmlsEmitidos' | 'salvarPaciente'>,
  entrada: { contaId: string; medicoId?: string | null; nomeBusca?: string | null; telefone?: string | null },
  estado: EstadoColetaHistorico
): Promise<ResultadoBuscaDadosPacienteWhatsapp | null> {
  if (!deps.buscarTomadorXmlsEmitidos) return null;
  const nome = estado.melhorNome ?? entrada.nomeBusca;
  const tel = estado.melhorTelefone ?? entrada.telefone;
  if (!nome && !tel) return null;
  const adn = await deps.buscarTomadorXmlsEmitidos({ nomeBusca: nome, telefone: tel }).catch(() => null);
  estado.fontesVerificadas.push(adn?.tomador ? 'xml_adn:encontrado' : `xml_adn:${adn?.motivoIndisponibilidade || 'nao_encontrado'}`);
  const cpf = adn?.tomador?.cpf;
  if (!cpf || !validarCpf(cpf)) return null;

  const nomeFinal = adn.tomador?.nomeCompleto || nome?.trim() || 'Paciente';
  const telFinal = adn.tomador?.telefone ?? tel ?? '';
  const salvoNoCadastro = await persistirCpfDescoberto(deps, {
    contaId: entrada.contaId,
    medicoId: entrada.medicoId,
    nome: nomeFinal,
    cpf,
    telefone: telFinal,
    email: adn.tomador?.email ?? estado.melhorEmail,
    cep: adn.tomador?.cep ?? estado.melhorCep
  });

  return {
    ok: true,
    encontrado: true,
    cpfEncontrado: true,
    cpf,
    cpfMascarado: adn.tomador?.cpfMascarado ?? mascararCpfSeguro(cpf),
    nomeCompleto: nomeFinal,
    email: adn.tomador?.email ?? estado.melhorEmail,
    cep: adn.tomador?.cep ?? estado.melhorCep,
    telefone: adn.tomador?.telefone ?? tel ?? null,
    remoteJid: estado.melhorJid,
    dataConsultaProvavel: estado.melhorDataConsulta,
    confiancaDataConsulta: estado.melhorConfiancaData,
    ...(estado.trechosAdministrativos.length ? { trechosAdministrativos: estado.trechosAdministrativos } : {}),
    ...(estado.notasAnterioresDetectadas.length ? { notasAnterioresDetectadas: estado.notasAnterioresDetectadas } : {}),
    fontesVerificadas: estado.fontesVerificadas,
    origem: 'xml_adn',
    mensagensAnalisadas: estado.totalMensagens,
    salvoNoCadastro
  };
}

async function inspecionarUmAlvoConversa(
  deps: BuscarDadosPacienteHistoricoDeps,
  entrada: { contaId: string; medicoId?: string | null; instancia: string; nomeBusca?: string | null; maxPaginas?: number },
  alvo: { remoteJid: string; telefone: string | null; nomeContato: string | null },
  estado: EstadoColetaHistorico
): Promise<ResultadoBuscaDadosPacienteWhatsapp | null> {
  estado.melhorJid = estado.melhorJid ?? alvo.remoteJid;
  const hist = await deps.listarHistoricoCompletoConversa(entrada.instancia, alvo.remoteJid, {
    maxPaginas: entrada.maxPaginas ?? 5,
    porPagina: 100
  }).catch(() => ({ mensagensTexto: [], documentosPdf: [], documentosXml: [] }));

  estado.totalMensagens += hist.mensagensTexto.length;
  estado.fontesVerificadas.push(`whatsapp_texto:${hist.mensagensTexto.length}_msgs`);
  const dataRefHoje = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date());
  const textoExtraido = extrairDadosPessoaisConversa(hist.mensagensTexto);
  const dataExtraida = extrairDataConsultaConversa({ mensagens: hist.mensagensTexto, dataReferenciaIso: dataRefHoje });
  if (dataExtraida.encontrada && dataExtraida.dataConsultaIso && (!estado.melhorDataConsulta || dataExtraida.confianca === 'alta')) {
    estado.melhorDataConsulta = dataExtraida.dataConsultaIso;
    estado.melhorConfiancaData = dataExtraida.confianca;
  }
  if (!estado.trechosAdministrativos.length && hist.mensagensTexto.length) {
    estado.trechosAdministrativos = selecionarTrechosAdministrativosSanitizados(hist.mensagensTexto, 14).reverse();
  }
  if (!estado.melhorNome) estado.melhorNome = textoExtraido.nomeCompleto ?? alvo.nomeContato;
  if (!estado.melhorEmail) estado.melhorEmail = textoExtraido.email;
  if (!estado.melhorCep) estado.melhorCep = textoExtraido.cep;
  if (!estado.melhorTelefone && alvo.telefone) estado.melhorTelefone = alvo.telefone;

  let cpf = textoExtraido.cpf;
  let origem: ResultadoBuscaDadosPacienteWhatsapp['origem'] = 'mensagem_conversa';
  if (!cpf && ((hist.documentosXml?.length ?? 0) > 0 || hist.documentosPdf.length > 0)) {
    const anexos = await inspecionarAnexosConversaWhatsapp(deps, {
      instancia: entrada.instancia,
      documentosXml: hist.documentosXml,
      documentosPdf: hist.documentosPdf
    });
    estado.fontesVerificadas.push(...anexos.fontesVerificadas);
    estado.notasAnterioresDetectadas.push(...anexos.notasAnterioresDetectadas);
    if (!estado.melhorNome && anexos.nomeSugeridoPorArquivo) {
      estado.melhorNome = anexos.nomeSugeridoPorArquivo;
    }
    if (anexos.encontrado && anexos.cpf && anexos.origem) {
      cpf = anexos.cpf;
      origem = anexos.origem;
      estado.melhorNome = anexos.nome ?? estado.melhorNome;
      estado.melhorEmail = estado.melhorEmail ?? anexos.email ?? null;
      estado.melhorCep = estado.melhorCep ?? anexos.cep ?? null;
    }
  }
  if (!cpf || !validarCpf(cpf)) return null;

  const nomeFinal = estado.melhorNome || entrada.nomeBusca?.trim() || 'Paciente';
  const salvoNoCadastro = await persistirCpfDescoberto(deps, {
    contaId: entrada.contaId,
    medicoId: entrada.medicoId,
    nome: nomeFinal,
    cpf,
    telefone: estado.melhorTelefone || alvo.telefone || '',
    email: estado.melhorEmail,
    cep: estado.melhorCep
  });

  return {
    ok: true,
    encontrado: true,
    cpfEncontrado: true,
    cpf,
    cpfMascarado: mascararCpfSeguro(cpf),
    nomeCompleto: nomeFinal,
    email: estado.melhorEmail,
    cep: estado.melhorCep,
    telefone: estado.melhorTelefone,
    remoteJid: alvo.remoteJid,
    dataConsultaProvavel: estado.melhorDataConsulta,
    confiancaDataConsulta: estado.melhorConfiancaData,
    ...(estado.trechosAdministrativos.length ? { trechosAdministrativos: estado.trechosAdministrativos } : {}),
    ...(estado.notasAnterioresDetectadas.length ? { notasAnterioresDetectadas: estado.notasAnterioresDetectadas } : {}),
    fontesVerificadas: estado.fontesVerificadas,
    origem,
    mensagensAnalisadas: estado.totalMensagens,
    salvoNoCadastro
  };
}

export async function buscarDadosPacienteNoHistoricoWhatsapp(
  entrada: {
    contaId: string;
    medicoId?: string | null;
    instancia: string;
    remoteJid?: string | null;
    telefone?: string | null;
    nomeBusca?: string | null;
    maxPaginas?: number;
  },
  deps: BuscarDadosPacienteHistoricoDeps
): Promise<ResultadoBuscaDadosPacienteWhatsapp> {
  if (!entrada.instancia) {
    return {
      ok: false, encontrado: false, cpfEncontrado: false, cpfMascarado: null,
      nomeCompleto: null, email: null, cep: null, telefone: null,
      origem: 'nao_encontrado', mensagensAnalisadas: 0, salvoNoCadastro: false,
      motivo: 'WHATSAPP_NAO_CONECTADO'
    };
  }

  const estado: EstadoColetaHistorico = {
    totalMensagens: 0,
    melhorNome: null,
    melhorEmail: null,
    melhorCep: null,
    melhorTelefone: entrada.telefone ?? null,
    melhorJid: entrada.remoteJid ?? null,
    melhorDataConsulta: null,
    melhorConfiancaData: 'nenhuma',
    trechosAdministrativos: [],
    fontesVerificadas: [],
    notasAnterioresDetectadas: []
  };

  const alvos = await resolverAlvosConversa(entrada, deps);
  if (!alvos.length) {
    estado.fontesVerificadas.push('whatsapp_chat:conversa_nao_localizada');
    const porAdn = await resolverPorAdnFallback(deps, entrada, estado);
    if (porAdn) return porAdn;
    return {
      ok: true, encontrado: false, cpfEncontrado: false, cpfMascarado: null,
      nomeCompleto: null, email: null, cep: null, telefone: entrada.telefone ?? null,
      fontesVerificadas: estado.fontesVerificadas,
      origem: 'nao_encontrado', mensagensAnalisadas: 0, salvoNoCadastro: false,
      motivo: 'CONVERSA_NAO_LOCALIZADA'
    };
  }

  for (const alvo of alvos) {
    const encontrado = await inspecionarUmAlvoConversa(deps, entrada, alvo, estado);
    if (encontrado) return encontrado;
  }

  const porAdn = await resolverPorAdnFallback(deps, entrada, estado);
  if (porAdn) return porAdn;

  return {
    ok: true,
    encontrado: Boolean(estado.melhorEmail || estado.melhorCep || estado.melhorDataConsulta || estado.trechosAdministrativos.length),
    cpfEncontrado: false,
    cpf: null,
    cpfMascarado: null,
    nomeCompleto: estado.melhorNome,
    email: estado.melhorEmail,
    cep: estado.melhorCep,
    telefone: estado.melhorTelefone,
    remoteJid: estado.melhorJid,
    dataConsultaProvavel: estado.melhorDataConsulta,
    confiancaDataConsulta: estado.melhorConfiancaData,
    ...(estado.trechosAdministrativos.length ? { trechosAdministrativos: estado.trechosAdministrativos } : {}),
    ...(estado.notasAnterioresDetectadas.length ? { notasAnterioresDetectadas: estado.notasAnterioresDetectadas } : {}),
    fontesVerificadas: estado.fontesVerificadas,
    origem: 'nao_encontrado',
    mensagensAnalisadas: estado.totalMensagens,
    salvoNoCadastro: false
  };
}
