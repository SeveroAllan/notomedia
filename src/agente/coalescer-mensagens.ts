/**
 * Agrupador (debounce) de rajadas de mensagens curtas enviadas pelo mesmo
 * remetente no WhatsApp em dois estágios, com suporte a presença "digitando"
 * (`PRESENCE_UPDATE`) e janela estendida para saudações e preâmbulos curtos
 * (ex.: "Oi", "Oioe", "Desculpa incomodar.") quando a continuação vem segundos depois.
 */

import { instrumentar } from './harness-eventos.js';

export interface ResultadoCoalescencia<TMeta = unknown> {
  executar: boolean;
  textoUnificado: string;
  metadados: TMeta[];
}

export interface CoalescedorMensagens<TMeta = unknown> {
  aguardar(chave: string, texto: string, meta?: TMeta): Promise<ResultadoCoalescencia<TMeta>>;
  registrarPresencaDigitando(chave: string, digitando: boolean): void;
}

interface LotePendente<TMeta> {
  textos: string[];
  metadados: TMeta[];
  inicioMs: number;
  ultimaMensagemMs: number;
  janelaBaseMs: number;
  digitando: boolean;
  timer: ReturnType<typeof setTimeout>;
  resolverUltimo: (res: ResultadoCoalescencia<TMeta>) => void;
}

const REGEX_PREAMBULO_CONVERSACIONAL =
  /^(?:(?:desculpa|desculpe|foi\s+mal)\s+(?:incomodar|a\s+hora|o\s+hor[aá]rio|te\s+(?:chamar|mandar))|(?:posso\s+(?:te\s+)?(?:pedir|perguntar|mandar)|queria\s+te\s+(?:pedir|perguntar)|s[oó]\s+uma\s+(?:coisa|d[uú]vida)|me\s+(?:tira|ajuda)|espera\s+(?:a[ií]|um\s+pouco)|olha\s+s[oó]|ent[ãa]o|escuta|v[êe]\s+(?:uma\s+coisa|aqui)))[.!\s]*$/i;

const REGEX_PEDIDO_COMPLETO =
  /[?]|(?:pend[êe]ncia|nota\w*|nfse|comprovante|pix|paciente|certificado|agenda|emite|emitir|manda|envia|confere|verifica|hoje|ontem)/i;

export function ehPreambuloConversacionalIncompleto(texto: string): boolean {
  const limpo = texto.trim();
  if (!limpo || limpo.length > 80) return false;
  if (REGEX_PREAMBULO_CONVERSACIONAL.test(limpo)) return true;
  if (REGEX_PEDIDO_COMPLETO.test(limpo) || /[?]$/.test(limpo)) return false;
  const palavras = limpo.split(/\s+/).filter(Boolean);
  return palavras.length >= 1 && palavras.length <= 5;
}

export function criarCoalescedorMensagens<TMeta = unknown>(
  opcoes: {
    janelaMs?: number;
    janelaInicialMs?: number;
    janelaPreambuloMs?: number;
    janelaRajadaMs?: number;
    maxEsperaMs?: number;
    ttlDigitandoMs?: number;
    gracaAposPausarMs?: number;
  } = {}
): CoalescedorMensagens<TMeta> {
  const janelaInicialMs = opcoes.janelaInicialMs ?? opcoes.janelaMs ?? 0;
  const janelaRajadaMs = opcoes.janelaRajadaMs ?? opcoes.janelaMs ?? janelaInicialMs;
  const janelaPreambuloMs = opcoes.janelaPreambuloMs ?? Math.max(janelaInicialMs, janelaRajadaMs);
  const ttlDigitandoMs = opcoes.ttlDigitandoMs ?? 12_000;
  const gracaAposPausarMs = opcoes.gracaAposPausarMs ?? 600;
  const maxEsperaMs = opcoes.maxEsperaMs ?? Math.max(janelaRajadaMs * 3, janelaPreambuloMs * 3, ttlDigitandoMs, 18_000);
  if (janelaInicialMs <= 0 && janelaRajadaMs <= 0) {
    return {
      aguardar: async (_chave, texto, meta) => ({
        executar: true,
        textoUnificado: texto,
        metadados: meta !== undefined ? [meta] : []
      }),
      registrarPresencaDigitando: () => undefined
    };
  }

  const pendentes = new Map<string, LotePendente<TMeta>>();
  const digitandoExpiraPorChave = new Map<string, number>();

  const estaDigitandoAgora = (chave: string): boolean => {
    const expiraEm = digitandoExpiraPorChave.get(chave);
    if (!expiraEm) return false;
    if (Date.now() > expiraEm) {
      digitandoExpiraPorChave.delete(chave);
      return false;
    }
    return true;
  };

  const agendarDisparo = (chave: string, lote: LotePendente<TMeta>, janelaAtualMs: number) => {
    clearTimeout(lote.timer);
    const restanteMax = Math.max(50, maxEsperaMs - (Date.now() - lote.inicioMs));
    const espera = Math.min(Math.max(10, janelaAtualMs), restanteMax);
    lote.timer = setTimeout(() => {
      pendentes.delete(chave);
      lote.resolverUltimo({
        executar: true,
        textoUnificado: lote.textos.join('\n'),
        metadados: [...lote.metadados]
      });
    }, espera);
    lote.timer.unref?.();
  };

  return {
    registrarPresencaDigitando(chave: string, digitando: boolean): void {
      if (digitando) {
        digitandoExpiraPorChave.set(chave, Date.now() + ttlDigitandoMs);
        const lote = pendentes.get(chave);
        if (!lote) return;
        lote.digitando = true;
        agendarDisparo(chave, lote, ttlDigitandoMs);
        return;
      }

      digitandoExpiraPorChave.delete(chave);
      const lote = pendentes.get(chave);
      if (!lote || !lote.digitando) return;
      lote.digitando = false;
      const restanteJanelaBase = Math.max(0, lote.ultimaMensagemMs + lote.janelaBaseMs - Date.now());
      const esperaAposPausar = Math.max(
        restanteJanelaBase,
        Math.min(lote.janelaBaseMs, gracaAposPausarMs)
      );
      agendarDisparo(chave, lote, esperaAposPausar);
    },

    aguardar: instrumentar(
      'coalescencia-mensagens',
      (chave: string, texto: string, meta?: TMeta): Promise<ResultadoCoalescencia<TMeta>> => {
        return new Promise<ResultadoCoalescencia<TMeta>>(resolve => {
        const agora = Date.now();
        const digitandoAtivo = estaDigitandoAgora(chave);
        const existente = pendentes.get(chave);
        if (existente) {
          clearTimeout(existente.timer);
          existente.resolverUltimo({ executar: false, textoUnificado: '', metadados: [] });
          existente.textos.push(texto);
          if (meta !== undefined) existente.metadados.push(meta);
          existente.ultimaMensagemMs = agora;
          existente.janelaBaseMs = janelaRajadaMs;
          existente.resolverUltimo = resolve;
          existente.digitando = digitandoAtivo;
          agendarDisparo(chave, existente, digitandoAtivo ? Math.max(janelaRajadaMs, ttlDigitandoMs) : janelaRajadaMs);
          return;
        }

        const janelaBase = ehPreambuloConversacionalIncompleto(texto)
          ? janelaPreambuloMs
          : janelaInicialMs;
        const lote: LotePendente<TMeta> = {
          textos: [texto],
          metadados: meta !== undefined ? [meta] : [],
          inicioMs: agora,
          ultimaMensagemMs: agora,
          janelaBaseMs: janelaBase,
          digitando: digitandoAtivo,
          resolverUltimo: resolve,
          timer: undefined as unknown as ReturnType<typeof setTimeout>
        };
        pendentes.set(chave, lote);
        agendarDisparo(chave, lote, digitandoAtivo ? Math.max(janelaBase, ttlDigitandoMs) : janelaBase);
        });
      },
      { resumirEntrada: (_chave, texto) => ({ chars: texto.length }) }
    )
  };
}
