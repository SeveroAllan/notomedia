/**
 * Webhook das instâncias pareadas pelo usuário. Não processa mensagens de pacientes,
 * não chama IA, não armazena conversas e não envia respostas.
 *
 * A instância do Noto Assistente utiliza outro webhook (agente/webhook.ts).
 */
import { createHash, timingSafeEqual } from 'node:crypto';
import { Router } from 'express';
import type pg from 'pg';

function segredoConfere(recebido: string | undefined, esperado: string): boolean {
  if (!recebido || !esperado) return false;
  const a = createHash('sha256').update(recebido).digest();
  const b = createHash('sha256').update(esperado).digest();
  return timingSafeEqual(a, b);
}

export interface MensagemPacienteConsultorio {
  instancia: string;
  mensagemId: string;
  telefoneRemetente: string;
  remoteJid?: string;
  tipoMidia: 'texto' | 'imagem' | 'documento' | 'audio';
  texto: string;
  mimetype?: string;
  nomeArquivo?: string;
}

export function criarRouterWebhookPareamento(deps: {
  pool: Pick<pg.Pool, 'query'>;
  segredo: string;
  /** Consulta o estado REAL na Evolution, não confia no evento isoladamente. */
  confirmarConexao?: (instancia: string) => Promise<boolean>;
  aoAtualizarCodigo?: (instancia: string, codigo: string) => void;
  aoConectar?: (instancia: string) => Promise<void>;
  /** Escuta silenciosa de comprovantes (imagem/PDF) e respostas de CPF de casos abertos. */
  aoReceberMensagemPaciente?: (msg: MensagemPacienteConsultorio) => Promise<void>;
}) {
  const router = Router();
  router.post('/', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    if (!segredoConfere(req.header('x-webhook-secret'), deps.segredo)) {
      res.sendStatus(401);
      return;
    }

    const evento = String(req.body?.event ?? '').toLowerCase().replace(/_/g, '.');
    const instancia = req.body?.instance;
    if (evento === 'qrcode.updated') {
      const qr = req.body?.data?.qrcode;
      if (typeof instancia === 'string' && /^medico_[a-f0-9]{12}$/i.test(instancia) &&
          qr?.instance === instancia && typeof qr.pairingCode === 'string' &&
          /^[A-Z0-9-]{8,12}$/i.test(qr.pairingCode)) {
        deps.aoAtualizarCodigo?.(instancia, qr.pairingCode);
      }
      res.sendStatus(204);
      return;
    }
    if (evento === 'messages.upsert' && deps.aoReceberMensagemPaciente && typeof instancia === 'string' && instancia) {
      const key = req.body?.data?.key;
      const jidBruto = String(key?.remoteJid ?? '');
      const jidAlt = String(key?.remoteJidAlt ?? key?.senderPn ?? '');
      const ignorar = Boolean(key?.fromMe) || jidBruto.endsWith('@g.us') || jidBruto === 'status@broadcast';
      const matchTel = !ignorar
        ? (/^(\d{10,13})@s\.whatsapp\.net$/.exec(jidBruto)
          ?? (jidBruto.endsWith('@lid') ? /^(\d{10,13})@s\.whatsapp\.net$/.exec(jidAlt) : null))
        : null;
      const msgBruta = (req.body?.data?.message ?? {}) as Record<string, any>;
      const tipoMidiaPreview = msgBruta['imageMessage'] ? 'imagem' : msgBruta['documentMessage'] ? 'documento' : null;
      const ehMidiaLid = Boolean(!ignorar && jidBruto.endsWith('@lid') && tipoMidiaPreview);
      if ((matchTel?.[1] || ehMidiaLid) && key?.id) {
        const tipoMidia = tipoMidiaPreview
          ?? (msgBruta['audioMessage'] ? 'audio' : 'texto');
        const texto = String(
          msgBruta['conversation']
          || msgBruta['extendedTextMessage']?.['text']
          || msgBruta['imageMessage']?.['caption']
          || msgBruta['documentMessage']?.['caption']
          || ''
        ).slice(0, 1500);
        const mimetype = String(
          msgBruta['imageMessage']?.['mimetype']
          || msgBruta['documentMessage']?.['mimetype']
          || msgBruta['audioMessage']?.['mimetype']
          || ''
        ) || undefined;
        const nomeArquivo = typeof msgBruta['documentMessage']?.['fileName'] === 'string'
          ? msgBruta['documentMessage']['fileName']
          : undefined;
        void deps.aoReceberMensagemPaciente({
          instancia,
          mensagemId: String(key.id),
          telefoneRemetente: matchTel?.[1] ?? '',
          remoteJid: jidBruto,
          tipoMidia,
          texto,
          mimetype,
          nomeArquivo
        }).catch(() => undefined);
      }
      res.sendStatus(204);
      return;
    }
    if (evento !== 'connection.update') {
      res.sendStatus(204);
      return;
    }
    const estado = req.body?.data?.state ?? req.body?.data?.instance?.state;
    if (typeof instancia !== 'string' || !instancia || (estado !== 'open' && estado !== 'close')) {
      res.sendStatus(204);
      return;
    }
    try {
      // Um evento "open" sozinho NÃO prova que a instância está conectada.
      // Sem verificação ativa da Evolution, não marca conexão nem envia saudação.
      if (estado === 'open' && (!deps.confirmarConexao || !await deps.confirmarConexao(instancia))) {
        res.sendStatus(204);
        return;
      }
      const atualizacao = await deps.pool.query(
        `update whatsapp_instancias
         set status = $2,
             conectado_em = case when $2 = 'conectado' then coalesce(conectado_em, now()) else conectado_em end
         where nome_instancia = $1`,
        [instancia, estado === 'open' ? 'conectado' : 'desconectado']
      );
      if (estado === 'open' && atualizacao.rowCount && deps.aoConectar) {
        // Idempotência persistente é responsabilidade do serviço de boas-vindas.
        await deps.aoConectar(instancia);
      }
      res.sendStatus(204);
    } catch {
      // Permite nova entrega após falha transitória; nunca registra dados de conversas.
      res.sendStatus(503);
    }
  });
  return router;
}
