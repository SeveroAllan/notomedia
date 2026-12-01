/**
 * Leitura real, SOMENTE LEITURA, do histórico de conversas guardado na Evolution.
 * Não liga sozinha: precisa de instância fixa e de uma lista fechada de contatos permitidos.
 * Sem lista, nada é lido (falha fechada); não há varredura de chats nem busca por nome.
 * Nunca envia, reage, marca como lido nem muda configuração; o conteúdo lido não vai para log.
 */

import type { MensagemHistoricoExtraida } from '../regras/avaliar-rubrica-loop.js';

export interface ConfigLeituraWppEvolution {
  readonly urlBase: string;
  readonly apiKey: string;
  /** Instância fixa. Nunca derivada de entrada do usuário. */
  readonly instancia: string;
  /** Telefones (só dígitos, com DDI) cuja conversa pode ser lida. Vazio = nada é lido. */
  readonly contatosPermitidos: readonly string[];
  /** Só para a instância isolada que o PRÓPRIO usuário pareou: lê todas as conversas dela, inclusive arquivadas (busca por telefone ou nome). Padrão: false (lista fechada). */
  readonly todasConversas?: boolean;
  readonly maxMensagens?: number;
  readonly fetchImpl?: typeof fetch;
}

export interface PortaLeituraWpp {
  abrirConversaWpp(contatoQuery: string): Promise<{ chatId: string; contatoNome: string }>;
  extrairHistoricoWpp(chatId: string): Promise<MensagemHistoricoExtraida[]>;
}

const soDigitos = (s: string) => s.replace(/\D/g, '');

/** Variantes brasileiras com e sem o nono dígito, para casar o mesmo contato. */
function variantes(tel: string): string[] {
  const d = soDigitos(tel);
  const out = new Set<string>([d]);
  if (d.startsWith('55') && d.length === 13 && d[4] === '9') out.add(d.slice(0, 4) + d.slice(5));
  if (d.startsWith('55') && d.length === 12) out.add(d.slice(0, 4) + '9' + d.slice(4));
  return [...out];
}

function textoDe(msg: unknown): string {
  const m = (msg && typeof msg === 'object' ? msg : {}) as Record<string, unknown>;
  const ext = (m['extendedTextMessage'] && typeof m['extendedTextMessage'] === 'object' ? m['extendedTextMessage'] : {}) as Record<string, unknown>;
  return String(m['conversation'] || ext['text'] || '').trim();
}

function dataHoraSaoPaulo(ts: number): { data: string; hora: string } {
  const f = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Sao_Paulo', dateStyle: 'short', timeStyle: 'short' }).format(new Date(ts * 1000));
  const [data, hora] = f.split(' ');
  return { data: data ?? '', hora: hora ?? '' };
}

export function criarLeituraWppEvolution(cfg: ConfigLeituraWppEvolution): PortaLeituraWpp {
  const permitidos = new Set(cfg.contatosPermitidos.flatMap(variantes));
  const f = cfg.fetchImpl ?? fetch;
  const max = Math.min(Math.max(cfg.maxMensagens ?? 100, 1), 300);
  const base = cfg.urlBase.replace(/\/+$/, '');

  async function findMessages(jid: string): Promise<unknown[]> {
    // Única chamada de rede: leitura de mensagens de UM chat. Nenhuma rota de escrita é usada.
    const r = await f(`${base}/chat/findMessages/${encodeURIComponent(cfg.instancia)}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', apikey: cfg.apiKey },
      body: JSON.stringify({ where: { key: { remoteJid: jid } }, limit: max })
    });
    if (!r.ok) throw new Error(`Leitura de conversa indisponível (HTTP ${r.status}).`);
    const j = (await r.json()) as { messages?: { records?: unknown[] } | unknown[] };
    const rec = Array.isArray(j.messages) ? j.messages : j.messages?.records;
    return Array.isArray(rec) ? rec : [];
  }

  async function acharPorNome(q: string): Promise<{ chatId: string; contatoNome: string } | null> {
    // Lista os chats da instância (inclui arquivados: nenhum filtro de arquivo é aplicado). Só lê.
    const r = await f(`${base}/chat/findChats/${encodeURIComponent(cfg.instancia)}`, { method: 'POST', headers: { 'content-type': 'application/json', apikey: cfg.apiKey }, body: '{}' });
    if (!r.ok) throw new Error(`Lista de conversas indisponível (HTTP ${r.status}).`);
    const lista = (await r.json()) as unknown;
    const alvo = q.trim().toLowerCase();
    for (const raw of Array.isArray(lista) ? lista : []) {
      const c = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
      const jid = String(c['remoteJid'] ?? c['id'] ?? '');
      const nome = String(c['pushName'] ?? c['name'] ?? '');
      if (jid.endsWith('@s.whatsapp.net') && nome.toLowerCase().includes(alvo)) return { chatId: jid, contatoNome: nome };
    }
    return null;
  }

  return {
    async abrirConversaWpp(contatoQuery: string) {
      const d = soDigitos(contatoQuery);
      if (cfg.todasConversas && d.length < 10) {
        const achado = await acharPorNome(contatoQuery);
        if (achado) return achado;
        throw new Error('Nenhuma conversa encontrada com esse nome.');
      }
      // Só telefone informado e permitido. Nome e varredura não são suportados nesta fonte.
      if (d.length < 10) throw new Error('Esta fonte lê só por telefone completo, não por nome.');
      const vs = variantes(d);
      if (!cfg.todasConversas && !vs.some(v => permitidos.has(v))) throw new Error('Contato fora do escopo de leitura autorizado.');
      for (const v of vs) {
        const jid = `${v}@s.whatsapp.net`;
        if ((await findMessages(jid)).length > 0) return { chatId: jid, contatoNome: v };
      }
      throw new Error('Nenhuma mensagem encontrada para esse contato.');
    },

    async extrairHistoricoWpp(chatId: string) {
      const d = soDigitos(chatId.replace(/@.*/, ''));
      if (!cfg.todasConversas && !variantes(d).some(v => permitidos.has(v))) throw new Error('Conversa fora do escopo de leitura autorizado.');
      const registros = await findMessages(`${d}@s.whatsapp.net`);
      const out: MensagemHistoricoExtraida[] = [];
      for (const raw of registros) {
        const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
        const key = (r['key'] && typeof r['key'] === 'object' ? r['key'] : {}) as Record<string, unknown>;
        const texto = textoDe(r['message']);
        const ts = Number(r['messageTimestamp']);
        if (!texto || !Number.isFinite(ts) || ts <= 0) continue;
        const { data, hora } = dataHoraSaoPaulo(ts);
        out.push({ message_id: String(key['id'] ?? `${d}-${ts}`), remetente: key['fromMe'] ? 'clinica' : 'paciente', data, hora, texto });
      }
      return out.sort((a, b) => (a.data + a.hora).localeCompare(b.data + b.hora)).slice(-max);
    }
  };
}
