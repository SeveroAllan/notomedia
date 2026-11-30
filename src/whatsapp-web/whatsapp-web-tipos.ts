/**
 * Contratos de tipos da sessão persistente e adaptador DOM do WhatsApp Web.
 * Mantém a interface alinhada ao canal Evolution para troca transparente.
 */

import type { BrowserContext, Page } from 'playwright-core';
import type { MensagemTextoConversa } from '../whatsapp/regras/extrair-data-consulta-conversa.js';
import type {
  ContatoChatWhatsapp,
  MensagemMidiaWhatsapp
} from '../whatsapp/regras/selecionar-comprovantes-sem-nota.js';
import type { MensagemDocumentoEvolution } from '../whatsapp/regras/selecionar-ultimo-pdf-por-conversa.js';
import type { MensagemPacienteConsultorio } from '../whatsapp/webhook-pareamento.js';

export type CanalWhatsappTipo = 'evolution' | 'whatsapp_web';

export interface ItemMensagemDomBruto {
  readonly dataId: string;
  readonly prePlainText: string;
  readonly texto: string;
  readonly ehImagem: boolean;
  readonly ehDocumento: boolean;
  readonly nomeArquivo?: string;
  readonly mimeSugerido?: string;
  readonly blobUrl?: string;
  readonly dataHoraCabecalho?: string;
  readonly dataDivisorTexto?: string;
  readonly remetenteHint?: 'clinica' | 'paciente';
  readonly ehAudio?: boolean;
  readonly ehApagada?: boolean;
}

export interface ItemChatDomBruto {
  readonly titulo: string;
  readonly preview: string;
  readonly horario: string;
  readonly naoLidas: number;
}

export interface MidiaEmCacheWweb {
  readonly base64?: string;
  readonly mimetype?: string;
  readonly jidConversa: string;
  readonly tituloConversa: string;
  readonly dataId: string;
  readonly nomeArquivo?: string;
  readonly ehDocumento: boolean;
}

export interface SessaoWhatsappWebAtiva {
  readonly nomeInstancia: string;
  readonly medicoId: string;
  readonly contaId: string;
  readonly perfilDir: string;
  readonly context: BrowserContext;
  readonly page: Page;
  conectado: boolean;
  monitorSemeado: boolean;
  ultimoCodigo?: string;
  ultimoQrBase64?: string;
  ultimaAtualizacaoCodigoMs?: number;
  readonly idsVistosMonitor: Set<string>;
  readonly cacheMidia: Map<string, MidiaEmCacheWweb>;
  readonly mapaJidTitulo: Map<string, string>;
  filaOperacoes: Promise<unknown>;
}

export interface ResultadoPareamentoWweb {
  readonly ok: boolean;
  readonly nomeInstancia: string;
  readonly status: 'open' | 'connecting' | 'erro';
  readonly conectado?: boolean;
  readonly pairingCode?: string | null;
  readonly qrcodeBase64?: string | null;
  readonly detalhe?: string;
}

export interface GerenciadorWhatsappWebDeps {
  readonly pool: { query: (sql: string, params?: unknown[]) => Promise<{ rows: any[] }> };
  readonly diretorioPerfis: string;
  readonly executavelNavegador?: string;
  readonly headless?: boolean;
  readonly aoConectar?: (nomeInstancia: string, medicoId: string) => Promise<void> | void;
  readonly aoReceberMensagemPaciente?: (msg: MensagemPacienteConsultorio) => Promise<void>;
}

export interface CanalWhatsappClinica {
  listarContatosChats(instancia: string): Promise<ContatoChatWhatsapp[]>;
  listarMensagensMidia(instancia: string, opcoes?: { limite?: number; pagina?: number }): Promise<MensagemMidiaWhatsapp[]>;
  listarMensagensDocumentos(instancia: string, opcoes?: { limite?: number; pagina?: number }): Promise<MensagemDocumentoEvolution[]>;
  listarMensagensTextoConversa(instancia: string, remoteJid: string, limite?: number): Promise<MensagemTextoConversa[]>;
  listarHistoricoCompletoConversa(
    instancia: string,
    remoteJid: string,
    opcoes?: { maxPaginas?: number; porPagina?: number }
  ): Promise<{
    mensagensTexto: MensagemTextoConversa[];
    documentosPdf: MensagemDocumentoEvolution[];
    documentosXml?: MensagemDocumentoEvolution[];
  }>;
  obterBase64MensagemMidia(instancia: string, mensagemId: string): Promise<{ base64?: string; mimetype?: string } | null>;
  enviarTexto(params: {
    instanciaNome: string;
    contatoTelefone: string;
    texto: string;
    linkPreview?: boolean;
  }): Promise<{ sucesso: boolean; mensagemId?: string; erro?: string }>;
  enviarPdf(params: {
    instanciaNome: string;
    contatoTelefone: string;
    pdfPathOuUrl: string;
    nomeArquivo: string;
    legenda?: string;
  }): Promise<{ sucesso: boolean; mensagemId?: string; erro?: string }>;
}
