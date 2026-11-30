import type { LeitorMensagemWhatsApp, ParamsLeitura } from '../../whatsapp/marcar-mensagem-lida.js';
/**
 * Cliente HTTP para a Evolution API na VPS Hostinger (Easypanel).
 * Implementa envio de mensagens de texto e envio de DANFSe (PDF) via WhatsApp
 * para as portas `EnviarOtpWhatsapp`, `EnviarMensagemPaciente` e `EnviarPdfDanfse`.
 */

import type {
  EnviarOtpWhatsapp,
  EnviarOtpParams,
  ResultadoEnvioOtp
} from '../../otp/enviar-otp-whatsapp.js';
import { formatarMensagemOtp } from '../../otp/enviar-otp-whatsapp.js';
import type {
  EnviarMensagemPaciente,
  EnviarMensagemPacienteParams,
  ResultadoEnvioMensagemPaciente
} from '../../whatsapp/enviar-mensagem-paciente.js';
import type {
  EnviarPdfDanfse,
  EnviarPdfDanfseParams,
  ResultadoEnvioPdf
} from '../../whatsapp/enviar-pdf-danfse.js';
import { repararMojibakeUtf8 } from '../../agente/humanizar-saida-whatsapp.js';
import type { MensagemDocumentoEvolution } from '../../whatsapp/regras/selecionar-ultimo-pdf-por-conversa.js';
import type {
  ContatoChatWhatsapp,
  MensagemMidiaWhatsapp
} from '../../whatsapp/regras/selecionar-comprovantes-sem-nota.js';
import type { MensagemTextoConversa } from '../../whatsapp/regras/extrair-data-consulta-conversa.js';

export class EvolutionApiClient
  implements EnviarOtpWhatsapp, EnviarMensagemPaciente, EnviarPdfDanfse, LeitorMensagemWhatsApp
{
  constructor(
    private readonly baseUrl: string,
    private readonly apiKey: string,
    private readonly instanciaOficialNome: string,
    private readonly instanciaSomenteOtp?: string
  ) {}

  async marcarLida(params: ParamsLeitura): Promise<{ sucesso: boolean; erro?: string }> {
    const chave = params.chaveMensagem;
    if (params.instanciaNome === (this.instanciaSomenteOtp || this.instanciaOficialNome) || !chave || chave.fromMe ||
        !params.instanciaNome || !chave.id || chave.id !== params.mensagemId || !/^\d+@(s\.whatsapp\.net|lid)$/.test(chave.remoteJid))
      return { sucesso: false, erro: 'LEITURA_NAO_PERMITIDA' };
    try {
      const resp = await fetch(`${this.baseUrl.replace(/\/$/, '')}/chat/markMessageAsRead/${encodeURIComponent(params.instanciaNome)}`, {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(3000),
        headers: { 'Content-Type': 'application/json', apikey: this.apiKey },
        body: JSON.stringify({ readMessages: [{ id: chave.id, remoteJid: chave.remoteJid, fromMe: false }] })
      });
      await resp.body?.cancel().catch(() => {});
      return resp.ok ? { sucesso: true } : { sucesso: false, erro: `EVOLUTION_HTTP_${resp.status}` };
    } catch { return { sucesso: false, erro: 'EVOLUTION_LEITURA_INDISPONIVEL' }; }
  }


  /** Indicador visual, nunca confirmação de ação. Falha de presença não impede atendimento. */
  async enviarPresenca(
    instanciaNome: string,
    telefone: string,
    presenca: 'available' | 'composing' | 'paused' | 'unavailable',
    opcoes?: { delayMs?: number }
  ): Promise<boolean> {
    if (!this.destinoDoAssistenteValido(instanciaNome, telefone)) return false;
    // Na Evolution v2.3+, delay=0 envia composing e logo em seguida paused (fazendo piscar no WhatsApp).
    // Mantemos delay ativo contínuo (padrão 12s) para 'composing' até o loop renovar ou concluir o envio.
    const delay = presenca === 'composing'
      ? Math.min(18_000, Math.max(1_000, opcoes?.delayMs ?? 12_000))
      : 0;
    try {
      const resposta = await fetch(
        this.baseUrl.replace(/\/$/, '') + '/chat/sendPresence/' + encodeURIComponent(instanciaNome), {
          method: 'POST', redirect: 'error', signal: AbortSignal.timeout(delay > 0 ? delay + 3_000 : 2_500),
          headers: { 'Content-Type': 'application/json', apikey: this.apiKey },
          body: JSON.stringify({ number: telefone.replace(/\D/g, ''), presence: presenca, delay })
        });
      await resposta.body?.cancel().catch(() => {});
      return resposta.ok;
    } catch { return false; }
  }

  /** Subscreve no canal de presença do contato via Evolution (`presenceSubscribe`) sem exibir "digitando" ou "online". */
  async assinarPresenca(instanciaNome: string, telefone: string): Promise<boolean> {
    if (!this.destinoDoAssistenteValido(instanciaNome, telefone)) return false;
    try {
      const resposta = await fetch(
        this.baseUrl.replace(/\/$/, '') + '/chat/sendPresence/' + encodeURIComponent(instanciaNome),
        {
          method: 'POST',
          redirect: 'error',
          signal: AbortSignal.timeout(2_500),
          headers: { 'Content-Type': 'application/json', apikey: this.apiKey },
          body: JSON.stringify({ number: telefone.replace(/\D/g, ''), presence: 'paused', delay: 0 })
        }
      );
      await resposta.body?.cancel().catch(() => {});
      return resposta.ok;
    } catch {
      return false;
    }
  }

  /** Reage somente ao ID real da mensagem recebida (suporta JID tradicional e @lid da Evolution v2). */
  async reagirMensagem(instanciaNome: string, chave: { id: string; remoteJid: string; fromMe: boolean }, emoji: string): Promise<boolean> {
    const jidValido = /^\d{10,13}@s\.whatsapp\.net$/.test(chave?.remoteJid ?? '')
      || /^\d{10,20}@lid$/.test(chave?.remoteJid ?? '');
    if (!chave || chave.fromMe || !/^[A-Za-z0-9_-]{5,150}$/.test(chave.id) ||
        !jidValido ||
        !instanciaNome || instanciaNome === (this.instanciaSomenteOtp || this.instanciaOficialNome) ||
        !['👍', '❤️', '🔎', '👀', '✅', '✍️', '📝', '👂'].includes(emoji)) return false;
    try {
      const url = this.baseUrl.replace(/\/$/, '') + '/message/sendReaction/' + encodeURIComponent(instanciaNome);
      const key = { id: chave.id, remoteJid: chave.remoteJid, fromMe: false };
      const postar = (corpo: object) => fetch(url, {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(3000),
        headers: { 'Content-Type': 'application/json', apikey: this.apiKey },
        body: JSON.stringify(corpo)
      });
      let resposta = await postar({ key, reaction: emoji });
      const formatoAlternativo = resposta.status === 400 || resposta.status === 422;
      await resposta.body?.cancel().catch(() => {});
      if (formatoAlternativo) {
        // Duas variantes publicadas da Evolution; só tenta outra se a primeira foi rejeitada.
        resposta = await postar({ reactionKey: key, reactionMessage: emoji });
        await resposta.body?.cancel().catch(() => {});
      }
      return resposta.ok;
    } catch { return false; }
  }

  private destinoDoAssistenteValido(instancia: string, telefone: string): boolean {
    return !!instancia && instancia !== (this.instanciaSomenteOtp || this.instanciaOficialNome) &&
      /^\d{10,13}$/.test(telefone.replace(/\D/g, ''));
  }

  async obterBase64MensagemMidia(
    instancia: string,
    mensagemId: string
  ): Promise<{ base64?: string; mimetype?: string } | null> {
    const url = `${this.baseUrl.replace(/\/$/, '')}/chat/getBase64FromMediaMessage/${encodeURIComponent(instancia)}`;
    try {
      const resp = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          apikey: this.apiKey
        },
        body: JSON.stringify({
          message: {
            key: {
              id: mensagemId
            }
          },
          convertToMp4: false
        }),
        signal: AbortSignal.timeout(15_000)
      });
      if (!resp.ok) return null;
      const dados = (await resp.json()) as any;
      return {
        base64: dados.base64,
        mimetype: dados.mimetype
      };
    } catch {
      return null;
    }
  }

  /** Lista documentos enviados/recebidos na instância para extrair dados do último PDF de NFS-e por conversa. */
  async listarMensagensDocumentos(
    instancia: string,
    opcoes?: { limite?: number; pagina?: number }
  ): Promise<MensagemDocumentoEvolution[]> {
    if (!instancia || instancia === this.instanciaSomenteOtp) return [];
    const url = `${this.baseUrl.replace(/\/$/, '')}/chat/findMessages/${encodeURIComponent(instancia)}`;
    try {
      const resp = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', apikey: this.apiKey },
        body: JSON.stringify({
          where: { messageType: 'documentMessage' },
          limit: opcoes?.limite ?? 100,
          page: opcoes?.pagina ?? 1
        }),
        signal: AbortSignal.timeout(20_000)
      });
      if (!resp.ok) return [];
      const dados = (await resp.json().catch(() => null)) as any;
      const lista: any[] = Array.isArray(dados?.messages?.records)
        ? dados.messages.records
        : Array.isArray(dados)
          ? dados
          : [];
      return lista
        .filter(item => item?.key?.id && item?.key?.remoteJid)
        .map(item => {
          const doc = item.message?.documentMessage ?? {};
          return {
            id: String(item.key.id),
            remoteJid: String(item.key.remoteJid),
            ...(item.key.remoteJidAlt ? { remoteJidAlt: String(item.key.remoteJidAlt) } : {}),
            fromMe: Boolean(item.key.fromMe),
            timestamp: Number(item.messageTimestamp ?? 0),
            ...(doc.mimetype ? { mimetype: String(doc.mimetype) } : {}),
            ...(doc.fileName ? { fileName: String(doc.fileName) } : {}),
            ...(doc.caption ? { caption: String(doc.caption) } : {})
          };
        });
    } catch {
      return [];
    }
  }

  /** Lista imagens e PDFs recentes da instância (recebidos e enviados) para conferência de comprovantes sem nota. */
  async listarMensagensMidia(
    instancia: string,
    opcoes?: { limite?: number; pagina?: number }
  ): Promise<MensagemMidiaWhatsapp[]> {
    if (!instancia || instancia === this.instanciaSomenteOtp) return [];
    const url = `${this.baseUrl.replace(/\/$/, '')}/chat/findMessages/${encodeURIComponent(instancia)}`;
    const limite = opcoes?.limite ?? 100;
    const pagina = opcoes?.pagina ?? 1;

    const consultarTipo = async (messageType: 'imageMessage' | 'documentMessage'): Promise<MensagemMidiaWhatsapp[]> => {
      try {
        const resp = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', apikey: this.apiKey },
          body: JSON.stringify({ where: { messageType }, limit: limite, offset: limite, page: pagina }),
          signal: AbortSignal.timeout(20_000)
        });
        if (!resp.ok) return [];
        const dados = (await resp.json().catch(() => null)) as any;
        const lista: any[] = Array.isArray(dados?.messages?.records)
          ? dados.messages.records
          : Array.isArray(dados)
            ? dados
            : [];
        const tipoMidia: 'imagem' | 'documento' = messageType === 'imageMessage' ? 'imagem' : 'documento';
        return lista
          .filter(item => item?.key?.id && item?.key?.remoteJid)
          .map(item => {
            const payload = item.message?.[messageType] ?? {};
            return {
              id: String(item.key.id),
              remoteJid: String(item.key.remoteJid),
              ...(item.key.remoteJidAlt ? { remoteJidAlt: String(item.key.remoteJidAlt) } : {}),
              fromMe: Boolean(item.key.fromMe),
              timestamp: Number(item.messageTimestamp ?? 0),
              tipoMidia,
              ...(payload.mimetype ? { mimetype: String(payload.mimetype) } : {}),
              ...(payload.fileName ? { fileName: String(payload.fileName) } : {}),
              ...(payload.caption ? { caption: String(payload.caption) } : {}),
              ...(item.pushName ? { pushName: String(item.pushName) } : {})
            };
          });
      } catch {
        return [];
      }
    };

    const [imagens, documentos] = await Promise.all([
      consultarTipo('imageMessage'),
      consultarTipo('documentMessage')
    ]);
    return [...imagens, ...documentos];
  }

  /**
   * Lista metadados de contatos e chats da instância (`remoteJid`, `remoteJidAlt`
   * e `pushName`). Combina `findChats` + `findContacts` porque na Evolution v2.3
   * `findChats` costuma vir com `pushName` nulo enquanto `findContacts` guarda o
   * nome real dos contatos (inclusive `@lid`).
   */
  async listarContatosChats(instancia: string): Promise<ContatoChatWhatsapp[]> {
    if (!instancia || instancia === this.instanciaSomenteOtp) return [];
    const base = this.baseUrl.replace(/\/$/, '');
    const enc = encodeURIComponent(instancia);
    const buscar = async (rota: string): Promise<any[]> => {
      try {
        const resp = await fetch(`${base}${rota}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', apikey: this.apiKey },
          body: JSON.stringify({}),
          signal: AbortSignal.timeout(12_000)
        });
        if (!resp.ok) return [];
        const dados = (await resp.json().catch(() => null)) as any;
        return Array.isArray(dados) ? dados : [];
      } catch {
        return [];
      }
    };

    const [chats, contatos] = await Promise.all([
      buscar(`/chat/findChats/${enc}`),
      buscar(`/chat/findContacts/${enc}`)
    ]);

    const mapa = new Map<string, { remoteJid: string; remoteJidAlt?: string; pushName?: string }>();
    const registrar = (remoteJid: string, remoteJidAlt?: string, pushName?: string) => {
      const limpo = remoteJid.trim();
      if (!limpo || limpo.endsWith('@g.us') || limpo === 'status@broadcast') return;
      const chave = limpo.toLowerCase();
      const atual = mapa.get(chave) ?? { remoteJid: limpo };
      if (!atual.remoteJidAlt && remoteJidAlt?.trim()) atual.remoteJidAlt = remoteJidAlt.trim();
      if (!atual.pushName && pushName?.trim()) atual.pushName = pushName.trim();
      mapa.set(chave, atual);
    };

    for (const c of contatos) {
      if (typeof c?.remoteJid === 'string') {
        registrar(c.remoteJid, typeof c.remoteJidAlt === 'string' ? c.remoteJidAlt : undefined, typeof c.pushName === 'string' ? c.pushName : typeof c.name === 'string' ? c.name : undefined);
      }
    }
    for (const c of chats) {
      if (typeof c?.remoteJid === 'string') {
        registrar(
          c.remoteJid,
          typeof c.lastMessage?.key?.remoteJidAlt === 'string' ? c.lastMessage.key.remoteJidAlt : undefined,
          typeof c.pushName === 'string' ? c.pushName : typeof c.name === 'string' ? c.name : undefined
        );
      }
    }

    return [...mapa.values()];
  }

  /** Lê mensagens de texto recentes de uma conversa privada específica (suporta @s.whatsapp.net e @lid). */
  async listarMensagensTextoConversa(
    instancia: string,
    remoteJid: string,
    limite = 30
  ): Promise<MensagemTextoConversa[]> {
    const jidPrivado = remoteJid.endsWith('@s.whatsapp.net') || remoteJid.endsWith('@lid');
    if (!instancia || instancia === this.instanciaSomenteOtp || !jidPrivado) return [];
    const url = `${this.baseUrl.replace(/\/$/, '')}/chat/findMessages/${encodeURIComponent(instancia)}`;
    try {
      const resp = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', apikey: this.apiKey },
        body: JSON.stringify({ where: { key: { remoteJid } }, limit: limite, offset: limite, page: 1 }),
        signal: AbortSignal.timeout(12_000)
      });
      if (!resp.ok) return [];
      const dados = (await resp.json().catch(() => null)) as any;
      const lista: any[] = Array.isArray(dados?.messages?.records)
        ? dados.messages.records
        : Array.isArray(dados)
          ? dados
          : [];
      return lista
        .map(item => {
          const msg = item?.message ?? {};
          const texto = String(
            msg.conversation
            ?? msg.extendedTextMessage?.text
            ?? msg.imageMessage?.caption
            ?? msg.documentMessage?.caption
            ?? ''
          ).trim();
          return {
            id: String(item?.key?.id ?? ''),
            fromMe: Boolean(item?.key?.fromMe),
            timestamp: Number(item?.messageTimestamp ?? 0),
            texto
          };
        })
        .filter(m => Boolean(m.id && m.texto));
    } catch {
      return [];
    }
  }

  /**
   * Percorre paginadamente o histórico completo de uma conversa privada
   * (`@s.whatsapp.net` ou `@lid`) para localizar dados fiscais (CPF, e-mail,
   * nome ou PDFs de NFS-e antigos) sem depender de agenda digital.
   */
  async listarHistoricoCompletoConversa(
    instancia: string,
    remoteJid: string,
    opcoes?: { maxPaginas?: number; porPagina?: number }
  ): Promise<{
    mensagensTexto: MensagemTextoConversa[];
    documentosPdf: MensagemDocumentoEvolution[];
    documentosXml?: MensagemDocumentoEvolution[];
  }> {
    const jidPrivado = remoteJid.endsWith('@s.whatsapp.net') || remoteJid.endsWith('@lid');
    if (!instancia || instancia === this.instanciaSomenteOtp || !jidPrivado) {
      return { mensagensTexto: [], documentosPdf: [], documentosXml: [] };
    }
    const url = `${this.baseUrl.replace(/\/$/, '')}/chat/findMessages/${encodeURIComponent(instancia)}`;
    const maxPaginas = Math.min(8, Math.max(1, opcoes?.maxPaginas ?? 5));
    const porPagina = Math.min(100, Math.max(20, opcoes?.porPagina ?? 100));
    const mensagensTexto: MensagemTextoConversa[] = [];
    const documentosPdf: MensagemDocumentoEvolution[] = [];
    const documentosXml: MensagemDocumentoEvolution[] = [];
    const idsVistos = new Set<string>();

    for (let pagina = 1; pagina <= maxPaginas; pagina++) {
      try {
        const resp = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', apikey: this.apiKey },
          body: JSON.stringify({ where: { key: { remoteJid } }, limit: porPagina, offset: porPagina, page: pagina }),
          signal: AbortSignal.timeout(15_000)
        });
        if (!resp.ok) break;
        const dados = (await resp.json().catch(() => null)) as any;
        const lista: any[] = Array.isArray(dados?.messages?.records)
          ? dados.messages.records
          : Array.isArray(dados)
            ? dados
            : [];
        if (!lista.length) break;

        for (const item of lista) {
          const id = String(item?.key?.id ?? '');
          if (!id || idsVistos.has(id)) continue;
          idsVistos.add(id);
          const fromMe = Boolean(item?.key?.fromMe);
          const timestamp = Number(item?.messageTimestamp ?? 0);
          const msg = item?.message ?? {};
          const texto = String(
            msg.conversation
            ?? msg.extendedTextMessage?.text
            ?? msg.imageMessage?.caption
            ?? msg.documentMessage?.caption
            ?? ''
          ).trim();
          if (texto) {
            mensagensTexto.push({ id, fromMe, timestamp, texto });
          }
          if (msg.documentMessage) {
            const doc = msg.documentMessage;
            const mime = String(doc.mimetype ?? '').toLowerCase();
            const nomeArq = String(doc.fileName ?? '').toLowerCase();
            const entradaDoc: MensagemDocumentoEvolution = {
              id,
              remoteJid: String(item.key.remoteJid || remoteJid),
              ...(item.key.remoteJidAlt ? { remoteJidAlt: String(item.key.remoteJidAlt) } : {}),
              fromMe,
              timestamp,
              ...(doc.mimetype ? { mimetype: String(doc.mimetype) } : {}),
              ...(doc.fileName ? { fileName: String(doc.fileName) } : {}),
              ...(doc.caption ? { caption: String(doc.caption) } : {})
            };
            if (mime.includes('application/pdf') || nomeArq.endsWith('.pdf')) {
              documentosPdf.push(entradaDoc);
            } else if (mime.includes('xml') || nomeArq.endsWith('.xml')) {
              documentosXml.push(entradaDoc);
            }
          }
        }

        const totalPaginas = Number(dados?.messages?.pages ?? 0);
        if (totalPaginas > 0 && pagina >= totalPaginas) break;
        if (lista.length < porPagina) break;
      } catch {
        break;
      }
    }

    return { mensagensTexto, documentosPdf, documentosXml };
  }

  async enviar(params: EnviarOtpParams): Promise<ResultadoEnvioOtp> {
    const texto = formatarMensagemOtp(params.codigo);
    const resultadoBotao = await this.enviarOtpComBotao(params.telefone, params.codigo, texto);
    if (resultadoBotao.sucesso) {
      return resultadoBotao;
    }

    console.warn(`[Evolution] OTP interativo indisponível: ${resultadoBotao.erro}`);
    return this.enviarTextoGenerico(this.instanciaOficialNome, params.telefone, texto);
  }

  async enviarTexto(params: EnviarMensagemPacienteParams): Promise<ResultadoEnvioMensagemPaciente> {
    if(params.instanciaNome===this.instanciaSomenteOtp)return {sucesso:false,erro:'CANAL_OFICIAL_SOMENTE_OTP'};
    return this.enviarTextoGenerico(params.instanciaNome, params.contatoTelefone, params.texto, params.linkPreview);
  }

  async enviarPdf(params: EnviarPdfDanfseParams): Promise<ResultadoEnvioPdf> {
    return this.enviarDocumento(params, 'application/pdf');
  }

  async enviarImagem(params: {
    instanciaNome: string;
    contatoTelefone: string;
    imagemBase64: string;
    legenda?: string;
  }): Promise<ResultadoEnvioPdf> {
    if (params.instanciaNome === this.instanciaSomenteOtp) return { sucesso: false, erro: 'CANAL_OFICIAL_SOMENTE_OTP' };
    const url = `${this.baseUrl.replace(/\/$/, '')}/message/sendMedia/${params.instanciaNome}`;
    try {
      const telLimpo = params.contatoTelefone.replace(/\D/g, '');
      const telNormalizado = telLimpo.length === 10 || telLimpo.length === 11 ? `55${telLimpo}` : telLimpo;
      let mediaPayload = params.imagemBase64.trim();
      if (mediaPayload.startsWith('data:')) {
        const idx = mediaPayload.indexOf('base64,');
        if (idx !== -1) mediaPayload = mediaPayload.slice(idx + 7);
      }
      const resp = await fetch(url, {
        method: 'POST',
        signal: AbortSignal.timeout(45_000),
        headers: { 'Content-Type': 'application/json; charset=utf-8', apikey: this.apiKey },
        body: JSON.stringify({
          number: telNormalizado,
          mediatype: 'image',
          mimetype: 'image/jpeg',
          media: mediaPayload,
          caption: params.legenda ? repararMojibakeUtf8(params.legenda) : ''
        })
      });
      if (!resp.ok) return { sucesso: false, erro: `HTTP ${resp.status}: ${await resp.text()}` };
      const json: any = await resp.json();
      return { sucesso: true, mensagemId: json?.key?.id };
    } catch (err: any) {
      return { sucesso: false, erro: err.message || 'Erro de conexão com Evolution API' };
    }
  }

  async enviarDocumento(params: EnviarPdfDanfseParams, mimetype: 'application/pdf'|'application/xml'): Promise<ResultadoEnvioPdf> {
    if(params.instanciaNome===this.instanciaSomenteOtp)return {sucesso:false,erro:'CANAL_OFICIAL_SOMENTE_OTP'};
    const url = `${this.baseUrl.replace(/\/$/, '')}/message/sendMedia/${params.instanciaNome}`;
    try {
      const telLimpo = params.contatoTelefone.replace(/\D/g, '');
      const telNormalizado =
        telLimpo.length === 10 || telLimpo.length === 11 ? `55${telLimpo}` : telLimpo;

      let mediaPayload = params.pdfPathOuUrl;
      if (mediaPayload.startsWith('data:')) {
        const idx = mediaPayload.indexOf('base64,');
        if (idx !== -1) {
          mediaPayload = mediaPayload.slice(idx + 7);
        }
      }

      const resp = await fetch(url, {
        method: 'POST',
        signal: AbortSignal.timeout(60_000),
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          apikey: this.apiKey
        },
        body: JSON.stringify({
          number: telNormalizado,
          mediatype: 'document',
          mimetype,
          media: mediaPayload,
          fileName: params.nomeArquivo,
          caption: repararMojibakeUtf8(params.legenda || 'Segue sua Nota Fiscal de Serviços (NFS-e).')
        })
      });


      if (!resp.ok) {
        const txt = await resp.text();
        return { sucesso: false, erro: `HTTP ${resp.status}: ${txt}` };
      }

      const json: any = await resp.json();
      return { sucesso: true, mensagemId: json?.key?.id };
    } catch (err: any) {
      return { sucesso: false, erro: err.message || 'Erro de conexão com Evolution API' };
    }
  }

  private async enviarOtpComBotao(
    telefone: string,
    codigo: string,
    textoFallback: string
  ): Promise<ResultadoEnvioOtp> {
    const url = `${this.baseUrl.replace(/\/$/, '')}/message/sendButtons/${this.instanciaOficialNome}`;
    try {
      const resp = await fetch(url, {
        method: 'POST',
        signal: AbortSignal.timeout(15_000),
        headers: {
          'Content-Type': 'application/json',
          apikey: this.apiKey
        },
        body: JSON.stringify({
          number: this.normalizarTelefone(telefone),
          // Enviar vazio evita que versões da Evolution exibam campos ausentes como "undefined".
          title: '',
          description: textoFallback,
          footer: '',
          buttons: [{
            type: 'copy',
            displayText: 'Copiar código',
            copyCode: codigo
          }]
        })
      });

      if (!resp.ok) {
        const txt = await resp.text();
        return { sucesso: false, erro: `HTTP ${resp.status}: ${txt}` };
      }
      // Evolution Baileys embrulha botões em viewOnceMessage, descartado silenciosamente pelo WhatsApp atual.
      const dados = (await resp.json().catch(() => null)) as {
        messageType?: string;
        message?: { viewOnceMessage?: unknown };
      } | null;
      if (dados?.messageType === 'viewOnceMessage' || dados?.message?.viewOnceMessage) {
        return { sucesso: false, erro: 'BAILEYS_VIEW_ONCE_BOTAO_NAO_ENTREGUE' };
      }
      return { sucesso: true };
    } catch (err: any) {
      return { sucesso: false, erro: err.message || 'Erro de conexão com Evolution API' };
    }
  }

  private async enviarTextoGenerico(
    instancia: string,
    telefone: string,
    texto: string,
    linkPreview?: boolean
  ): Promise<ResultadoEnvioMensagemPaciente> {
    const url = `${this.baseUrl.replace(/\/$/, '')}/message/sendText/${instancia}`;
    try {
      const resp = await fetch(url, {
        method: 'POST',
        signal: AbortSignal.timeout(15_000),
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          apikey: this.apiKey
        },
        body: JSON.stringify({
          number: this.normalizarTelefone(telefone),
          text: repararMojibakeUtf8(texto),
          ...(linkPreview === undefined ? {} : { linkPreview })
        })
      });

      if (!resp.ok) {
        const txt = await resp.text();
        return { sucesso: false, erro: `HTTP ${resp.status}: ${txt}` };
      }

      const json: any = await resp.json();
      return { sucesso: true, mensagemId: json?.key?.id };
    } catch (err: any) {
      return { sucesso: false, erro: err.message || 'Erro de conexão com Evolution API' };
    }
  }

  private normalizarTelefone(telefone: string): string {
    const telLimpo = telefone.replace(/\D/g, '');
    return telLimpo.length === 10 || telLimpo.length === 11 ? `55${telLimpo}` : telLimpo;
  }
}
