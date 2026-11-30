/**
 * Acumulador determinístico (debounce adaptativo) para balões picados do
 * WhatsApp. Deduplica por `message_id`, estende a janela para preâmbulos curtos
 * (ex.: "Oi") e enquanto houver sinal de digitação (`PRESENCE_UPDATE`), até o
 * teto máximo configurado.
 */

import {
  DEBOUNCE_BALOES_PADRAO_MS,
  DEBOUNCE_PREAMBULO_MS,
  DEBOUNCE_RAJADA_MS,
  GRACA_APOS_PAUSAR_MS,
  MAX_ESPERA_COALESCENCIA_MS,
  TTL_DIGITANDO_MS
} from '../regras/harness-config.js';
import type { TurnoEntrada } from '../regras/harness-schemas.js';

export interface BalaoRecebido {
  readonly tenantId: string;
  readonly remetenteWhatsapp: string;
  readonly messageId: string;
  readonly remoteJid?: string;
  readonly timestamp: string;
  readonly texto: string;
  readonly tipo?: 'texto' | 'audio_transcrito' | 'imagem';
}

export interface OpcoesBufferBaloes {
  readonly decidirEspera?: (mensagens: readonly string[]) => Promise<boolean>;
  readonly janelaInicialMs?: number;
  readonly janelaPreambuloMs?: number;
  readonly janelaRajadaMs?: number;
  readonly ttlDigitandoMs?: number;
  readonly gracaAposPausarMs?: number;
  readonly maxEsperaMs?: number;
}

interface LoteEmEspera {
  readonly chave: string;
  readonly tenantId: string;
  readonly remetenteWhatsapp: string;
  readonly inicioMs: number;
  classificacao: number;
  ultimaMensagemMs: number;
  janelaBaseMs: number;
  digitando: boolean;
  readonly mensagens: BalaoRecebido[];
  timer: ReturnType<typeof setTimeout>;
}

export interface BufferBaloesWhatsapp {
  enfileirar(balao: BalaoRecebido): { aceito: boolean; motivo?: string };
  registrarPresencaDigitando(tenantId: string, remetenteWhatsapp: string, digitando: boolean): void;
  encerrar(): void;
}

export function criarBufferBaloesWhatsapp(
  aoConsolidar: (turno: TurnoEntrada) => void | Promise<void>,
  opcoesOuJanela: number | OpcoesBufferBaloes = {}
): BufferBaloesWhatsapp {
  const opcoes: OpcoesBufferBaloes =
    typeof opcoesOuJanela === 'number'
      ? {
          janelaInicialMs: opcoesOuJanela,
          janelaPreambuloMs: opcoesOuJanela,
          janelaRajadaMs: opcoesOuJanela,
          ttlDigitandoMs: opcoesOuJanela * 2,
          gracaAposPausarMs: Math.min(30, opcoesOuJanela),
          maxEsperaMs: opcoesOuJanela * 5
        }
      : opcoesOuJanela;

  const janelaInicialMs = opcoes.janelaInicialMs ?? DEBOUNCE_BALOES_PADRAO_MS;
  const janelaPreambuloMs = opcoes.janelaPreambuloMs ?? DEBOUNCE_PREAMBULO_MS;
  const janelaRajadaMs = opcoes.janelaRajadaMs ?? DEBOUNCE_RAJADA_MS;
  const ttlDigitandoMs = opcoes.ttlDigitandoMs ?? TTL_DIGITANDO_MS;
  const gracaAposPausarMs = opcoes.gracaAposPausarMs ?? GRACA_APOS_PAUSAR_MS;
  const maxEsperaMs = opcoes.maxEsperaMs ?? MAX_ESPERA_COALESCENCIA_MS;

  const lotes = new Map<string, LoteEmEspera>();
  const digitandoExpira = new Map<string, number>();
  const mensagensVistas = new Set<string>();

  const estaDigitando = (chave: string): boolean => {
    const exp = digitandoExpira.get(chave);
    if (!exp) return false;
    if (Date.now() > exp) {
      digitandoExpira.delete(chave);
      return false;
    }
    return true;
  };

  const dispararLote = (chave: string): void => {
    const lote = lotes.get(chave);
    if (!lote) return;
    lotes.delete(chave);
    const ordenadas = [...lote.mensagens].sort((a, b) => a.timestamp.localeCompare(b.timestamp));
    const turno: TurnoEntrada = {
      thread_id: `${lote.tenantId}:${lote.remetenteWhatsapp}`,
      tenant_id: lote.tenantId,
      remetente_whatsapp: lote.remetenteWhatsapp,
      mensagens_acumuladas: ordenadas.map(m => ({
        message_id: m.messageId,
        remote_jid: m.remoteJid,
        timestamp: m.timestamp,
        texto: m.texto,
        tipo: m.tipo ?? 'texto'
      })),
      texto_consolidado: ordenadas.map(m => m.texto.trim()).filter(Boolean).join('\n')
    };
    Promise.resolve(aoConsolidar(turno)).catch(erro => {
      console.error('[Buffer Balões] Erro ao processar turno consolidado:', erro);
    });
  };

  const agendar = (chave: string, lote: LoteEmEspera, janelaMs: number): void => {
    clearTimeout(lote.timer);
    const restanteMax = Math.max(40, maxEsperaMs - (Date.now() - lote.inicioMs));
    const espera = Math.min(Math.max(15, janelaMs), restanteMax);
    lote.timer = setTimeout(() => dispararLote(chave), espera);
  };

  const classificar = (lote: LoteEmEspera): void => {
    if (!opcoes.decidirEspera) return;
    const revisao = ++lote.classificacao;
    // Aguarda a classificação, mas nunca ultrapassa o teto total do lote.
    agendar(lote.chave, lote, maxEsperaMs);
    void opcoes.decidirEspera(lote.mensagens.map(m => m.texto)).then(esperar => {
      if (lotes.get(lote.chave) !== lote || lote.classificacao !== revisao) return;
      lote.janelaBaseMs = esperar ? janelaPreambuloMs : (lote.mensagens.length > 1 ? janelaRajadaMs : janelaInicialMs);
      const restante = lote.ultimaMensagemMs + lote.janelaBaseMs - Date.now();
      agendar(lote.chave, lote, Math.max(restante, estaDigitando(lote.chave) ? ttlDigitandoMs : 15));
    }).catch(erro => {
      console.error('[Buffer Balões] Classificação de espera indisponível; usa janela temporal:', erro instanceof Error ? erro.message : 'erro');
      if (lotes.get(lote.chave) === lote && lote.classificacao === revisao) agendar(lote.chave, lote, 15);
    });
  };
  return {
    registrarPresencaDigitando(tenantId, remetenteWhatsapp, digitando) {
      const chave = `${tenantId}:${remetenteWhatsapp}`;
      if (digitando) {
        digitandoExpira.set(chave, Date.now() + ttlDigitandoMs);
        const lote = lotes.get(chave);
        if (!lote) return;
        lote.digitando = true;
        agendar(chave, lote, ttlDigitandoMs);
        return;
      }

      digitandoExpira.delete(chave);
      const lote = lotes.get(chave);
      if (!lote || !lote.digitando) return;
      lote.digitando = false;
      const restanteBase = Math.max(0, lote.ultimaMensagemMs + lote.janelaBaseMs - Date.now());
      agendar(chave, lote, Math.max(restanteBase, Math.min(lote.janelaBaseMs, gracaAposPausarMs)));
    },

    enfileirar(balao: BalaoRecebido) {
      const chaveMsg = `${balao.tenantId}:${balao.messageId}`;
      if (mensagensVistas.has(chaveMsg)) {
        return { aceito: false, motivo: 'mensagem_duplicada' };
      }
      mensagensVistas.add(chaveMsg);

      const agora = Date.now();
      const chaveChat = `${balao.tenantId}:${balao.remetenteWhatsapp}`;
      const digitandoAtivo = estaDigitando(chaveChat);
      const existente = lotes.get(chaveChat);
      if (existente) {
        existente.mensagens.push(balao);
        existente.ultimaMensagemMs = agora;
        existente.janelaBaseMs = janelaRajadaMs;
        existente.digitando = digitandoAtivo;
        agendar(chaveChat, existente, digitandoAtivo ? Math.max(existente.janelaBaseMs, ttlDigitandoMs) : existente.janelaBaseMs);
        classificar(existente);
        return { aceito: true };
      }

      const janelaBase = janelaInicialMs;
      const lote: LoteEmEspera = {
        chave: chaveChat,
        tenantId: balao.tenantId,
        remetenteWhatsapp: balao.remetenteWhatsapp,
        inicioMs: agora,
        classificacao: 0,
        ultimaMensagemMs: agora,
        janelaBaseMs: janelaBase,
        digitando: digitandoAtivo,
        mensagens: [balao],
        timer: undefined as unknown as ReturnType<typeof setTimeout>
      };
      lotes.set(chaveChat, lote);
      agendar(chaveChat, lote, digitandoAtivo ? Math.max(janelaBase, ttlDigitandoMs) : janelaBase);
      classificar(lote);
      return { aceito: true };
    },

    encerrar() {
      for (const lote of lotes.values()) {
        clearTimeout(lote.timer);
      }
      lotes.clear();
    }
  };
}
