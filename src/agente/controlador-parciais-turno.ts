/**
 * Controla a resposta imediata (watchdog de demora), reação tardia de fallback e
 * emissão cadenciada de atualizações parciais sem inundar nem duplicar conteúdo
 * na conversa do WhatsApp. Sem dependências de rede/banco.
 */

import {
  ENVIAR_ABERTURA_TEXTUAL_DE_ESPERA,
  ENVIAR_ANDAMENTO_INTERMEDIARIO
} from './andamento-config.js';
import {
  adaptarTextoAoTratamento,
  type LeituraEmocionalMensagem
} from './regras/analisar-emocao-mensagem.js';

export interface ControladorParciaisDeps {
  readonly leituraEmocional: LeituraEmocionalMensagem;
  /** Só testes: libera texto de andamento/espera, que por política nunca vai ao contratante. */
  readonly permitirTextoDeAndamento?: boolean;
  readonly atrasoConfirmacaoMs?: number;
  readonly intervaloMinimoParcialMs?: number;
  readonly enviarBalao: (texto: string) => Promise<boolean>;
  readonly garantirReacaoDemora?: () => Promise<void>;
  readonly manterComposing?: () => Promise<void>;
}

function normalizarChaveDedup(texto: string): string {
  return texto
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function criarControladorParciaisTurno(deps: ControladorParciaisDeps) {
  const atrasoConfirmacaoMs = deps.atrasoConfirmacaoMs ?? 0;
  const intervaloMinimoMs = deps.intervaloMinimoParcialMs ?? 4_500;
  const enviadas: string[] = [];
  const chavesEnviadas = new Set<string>();
  let ultimoEnvioMs = 0;
  let timerConfirmacao: NodeJS.Timeout | undefined;
  let filaEnvio: Promise<void> = Promise.resolve();
  let encerrado = false;

  const textoDeAndamentoLiberado = deps.permitirTextoDeAndamento ?? ENVIAR_ANDAMENTO_INTERMEDIARIO;
  const aberturaTextualLiberada = deps.permitirTextoDeAndamento ?? ENVIAR_ABERTURA_TEXTUAL_DE_ESPERA;

  async function emitirParcial(textoBruto: string, opcoes?: { forcarSemCadencia?: boolean }): Promise<boolean> {
    if (encerrado || !textoDeAndamentoLiberado) return false;
    const adaptado = adaptarTextoAoTratamento(textoBruto.trim(), deps.leituraEmocional.tratamento);
    if (!adaptado) return false;

    const chave = normalizarChaveDedup(adaptado);
    if (!chave || chavesEnviadas.has(chave)) return false;

    const agora = Date.now();
    if (!opcoes?.forcarSemCadencia && ultimoEnvioMs > 0 && agora - ultimoEnvioMs < intervaloMinimoMs) {
      return false;
    }

    chavesEnviadas.add(chave);
    ultimoEnvioMs = agora;
    let entregue = false;

    filaEnvio = filaEnvio.then(async () => {
      if (encerrado) return;
      try {
        entregue = await deps.enviarBalao(adaptado);
        if (entregue) {
          enviadas.push(adaptado);
          void deps.manterComposing?.();
        }
      } catch {
        entregue = false;
      }
    });

    await filaEnvio;
    return entregue;
  }

  function iniciarWatchdog(): void {
    if (atrasoConfirmacaoMs <= 0 || !deps.leituraEmocional.requerRespostaImediata) return;
    timerConfirmacao = setTimeout(() => {
      if (encerrado || enviadas.length > 0) return;
      void deps.garantirReacaoDemora?.().catch(() => undefined);
      if (!aberturaTextualLiberada) return;
      void emitirParcial('Já tô olhando isso aqui pra você.', { forcarSemCadencia: true });
    }, atrasoConfirmacaoMs);
    timerConfirmacao.unref?.();
  }

  async function encerrar(): Promise<string[]> {
    if (timerConfirmacao) {
      clearTimeout(timerConfirmacao);
      timerConfirmacao = undefined;
    }
    await filaEnvio.catch(() => undefined);
    encerrado = true;
    return [...enviadas];
  }

  function listarEnviadas(): string[] {
    return [...enviadas];
  }

  return {
    iniciarWatchdog,
    emitirParcial,
    encerrar,
    listarEnviadas
  };
}
