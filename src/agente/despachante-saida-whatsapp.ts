/**
 * Canal único de saída para o WhatsApp do Noto: concentra serialização por
 * telefone, deduplicação de avisos repetidos (inclusive confirmações de
 * andamento como "Vou conferir e te trago o resultado."), humanização leve,
 * quebra em balões e entrega resiliente que não descarta balões seguintes
 * quando a Evolution devolve timeout HTTP após entregar o primeiro balão.
 */

import { separarBaloes } from './baloes.js';
import {
  assinaturaMensagemSaida,
  chaveTelefoneCanonica,
  criarFiltroSaidaHumano
} from './filtro-saida-humano.js';
import { humanizarSaidaWhatsApp } from './humanizar-saida-whatsapp.js';
import { instrumentar } from './harness-eventos.js';

export interface ResultadoEnvioTransporte {
  readonly sucesso: boolean;
  readonly erro?: string;
}

export interface DespachanteSaidaDeps {
  readonly enviarBalaoTransporte: (
    telefone: string,
    balao: string,
    opcoes?: { readonly linkPreview?: boolean }
  ) => Promise<ResultadoEnvioTransporte>;
  readonly enviarPresenca?: (
    telefone: string,
    estado: 'available' | 'composing' | 'paused'
  ) => Promise<unknown>;
  readonly registrarMemoria?: (contaId: string, texto: string) => Promise<unknown>;
  readonly estaSimulado?: (telefone: string) => boolean;
  readonly janelaDedupMs?: number;
  readonly janelaConfirmacaoAndamentoMs?: number;
  readonly pausaEntreBaloesMs?: number;
  readonly agora?: () => number;
}

export interface OpcoesEnvioDespachante {
  readonly contaId?: string | null;
  readonly categoriaAlerta?: string;
  readonly linkPreview?: boolean;
  readonly manterDigitando?: boolean;
  readonly humanizar?: boolean;
  readonly registrarNaMemoria?: boolean;
}

const REGEX_CONFIRMACAO_ANDAMENTO = /^vou\s+conferir\s+e\s+te\s+trago\s+o\s+resultado\.?$/i;
const REGEX_FALHA_DURA_CONEXAO = /connection\s+closed|unauthorized|forbidden|401|403/i;

function ehUrlIsolada(texto: string): boolean {
  return /^https?:\/\/\S+$/i.test(texto.trim());
}

function ehConfirmacaoAndamento(texto: string): boolean {
  return REGEX_CONFIRMACAO_ANDAMENTO.test(texto.trim());
}

export function criarDespachanteSaidaWhatsapp(deps: DespachanteSaidaDeps) {
  const agoraFn = deps.agora ?? (() => Date.now());
  const janelaAndamentoMs = deps.janelaConfirmacaoAndamentoMs ?? 75_000;
  const pausaBaseMs = deps.pausaEntreBaloesMs ?? 320;
  const filtro = criarFiltroSaidaHumano({
    janelaDedupMs: deps.janelaDedupMs ?? 120_000,
    agora: agoraFn
  });
  const ultimoAvisoAndamentoPorTel = new Map<string, number>();

  function suprimirConfirmacaoAndamentoRepetida(telefone: string, texto: string): boolean {
    if (!ehConfirmacaoAndamento(texto)) return false;
    const chave = chaveTelefoneCanonica(telefone);
    const ultimo = ultimoAvisoAndamentoPorTel.get(chave) ?? 0;
    const agora = agoraFn();
    if (agora - ultimo < janelaAndamentoMs) return true;
    ultimoAvisoAndamentoPorTel.set(chave, agora);
    return false;
  }

  async function entregarBaloes(
    telefone: string,
    baloes: readonly string[],
    opcoes?: OpcoesEnvioDespachante
  ): Promise<{ entregues: number; total: number }> {
    const simulado = Boolean(deps.estaSimulado?.(telefone));
    if (!simulado && deps.enviarPresenca && !baloes.every(ehUrlIsolada)) {
      void deps.enviarPresenca(telefone, 'available').catch(() => false);
      void deps.enviarPresenca(telefone, 'composing').catch(() => false);
      await new Promise(r => setTimeout(r, Math.min(350, pausaBaseMs)));
    }
    let entregues = 0;
    try {
      for (let i = 0; i < baloes.length; i++) {
        const balao = baloes[i]!;
        if (!simulado && i > 0 && pausaBaseMs > 0) {
          void deps.enviarPresenca?.(telefone, 'composing').catch(() => false);
          await new Promise(r => setTimeout(r, pausaBaseMs));
        }
        const res = await deps.enviarBalaoTransporte(telefone, balao, {
          ...(opcoes?.linkPreview !== undefined ? { linkPreview: opcoes.linkPreview } : {}),
          ...(ehUrlIsolada(balao) ? { linkPreview: false } : {})
        });
        if (res.sucesso) {
          entregues++;
          continue;
        }
        // Em timeout HTTP (ex.: Evolution entregou no WhatsApp mas demorou a responder),
        // não aborta os balões seguintes para nunca amputar a conclusão da mensagem.
        if (res.erro && REGEX_FALHA_DURA_CONEXAO.test(res.erro)) break;
      }
    } finally {
      if (!simulado && !opcoes?.manterDigitando) {
        void deps.enviarPresenca?.(telefone, 'paused').catch(() => false);
      }
    }
    return { entregues, total: baloes.length };
  }

  return {
    enviar: instrumentar(
      'despacho-baloes',
      async (
        telefone: string,
        textoBruto: string,
        opcoes?: OpcoesEnvioDespachante
      ): Promise<boolean> => {
        const limpo = textoBruto.trim();
        if (!limpo) return false;
        const textoFinal = opcoes?.humanizar === false || ehUrlIsolada(limpo)
          ? limpo
          : humanizarSaidaWhatsApp(limpo);
        if (!textoFinal) return false;

        if (suprimirConfirmacaoAndamentoRepetida(telefone, textoFinal)) return true;

        const chaveTel = chaveTelefoneCanonica(telefone);
        if (!ehConfirmacaoAndamento(textoFinal)) {
          // Quando sai uma resposta real/resultado, libera nova confirmação futura se houver outra busca.
          ultimoAvisoAndamentoPorTel.delete(chaveTel);
        }

        if (opcoes?.categoriaAlerta && filtro.deveSuprimirRepeticao(telefone, textoFinal, opcoes.categoriaAlerta)) {
          return true;
        }
        if (!opcoes?.categoriaAlerta && !ehUrlIsolada(textoFinal) && assinaturaMensagemSaida(textoFinal).length >= 16) {
          if (filtro.deveSuprimirRepeticao(telefone, textoFinal)) return true;
        }

        const baloes = ehUrlIsolada(textoFinal) ? [textoFinal] : separarBaloes(textoFinal);
        if (baloes.length === 0) return false;

        const { entregues } = await filtro.enfileirarEnvio(telefone, () =>
          entregarBaloes(telefone, baloes, opcoes)
        );
        if (entregues > 0 && opcoes?.registrarNaMemoria !== false && opcoes?.contaId && deps.registrarMemoria && !/\/c\//.test(textoFinal)) {
          await deps.registrarMemoria(opcoes.contaId, textoFinal).catch(() => undefined);
        }
        return entregues > 0;
      },
      { resumirEntrada: (_tel, t) => ({ chars: t.length }) }
    ),

    /** Para chamadores que já estão dentro de `enfileirar` (ex.: loop de balões do webhook). */
    async enviarBalaoJaSerializado(
      telefone: string,
      balao: string,
      opcoes?: { readonly linkPreview?: boolean }
    ): Promise<boolean> {
      const limpo = balao.trim();
      if (!limpo) return false;
      if (suprimirConfirmacaoAndamentoRepetida(telefone, limpo)) return true;
      if (!ehConfirmacaoAndamento(limpo)) {
        ultimoAvisoAndamentoPorTel.delete(chaveTelefoneCanonica(telefone));
      }
      const res = await deps.enviarBalaoTransporte(telefone, limpo, opcoes);
      if (res.sucesso) return true;
      // Em timeout HTTP transitório, permite que o loop continue enviando os próximos balões.
      return !(res.erro && REGEX_FALHA_DURA_CONEXAO.test(res.erro));
    },

    enfileirar<T>(telefone: string, fn: () => Promise<T>): Promise<T> {
      return filtro.enfileirarEnvio(telefone, fn);
    },

    notificarMensagemUsuario(telefone: string): void {
      // Limpa dedup de alertas comuns quando o usuário escreve de novo,
      // mas preserva o freio de "Vou conferir e te trago o resultado." enquanto a busca ainda roda.
      filtro.limparHistoricoTelefone(telefone);
    },

    liberarConfirmacaoAndamento(telefone: string): void {
      ultimoAvisoAndamentoPorTel.delete(chaveTelefoneCanonica(telefone));
    }
  };
}
