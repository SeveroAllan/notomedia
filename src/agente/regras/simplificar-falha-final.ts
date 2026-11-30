/**
 * Regras puras para segurar falas intermediárias em ciclos de retentativa e
 * simplificar agressivamente a mensagem final quando todas as tentativas falham.
 * Sem dependências de I/O, para teste direto e uso compartilhado entre o
 * orquestrador principal e o worker de ações agendadas.
 */

import { instrumentar } from '../harness-eventos.js';

export const MENSAGEM_FALHA_INSTABILIDADE_SIMPLES =
  'Tô com uma instabilidade aqui agora e não tô conseguindo fechar isso, mas vou continuando aqui e te aviso assim que sair.';

const PADRAO_TEXTO_ERRO_TECNICO =
  /\b(?:falhou\s+tecnicamente|erro\s+t[eé]cnico|erro\s+ao\s+(?:carregar|listar|abrir|consultar)|tentativa\s+\d+\s+de\s+\d+|travou\s+de\s+novo|n[ãa]o\s+consegui\s+concluir|varredura\s+(?:geral\s+)?falhou|timeout|falha\s+t[eé]cnica)\b/i;

export function simplificarFalhaFinal(
  respostaAtual: string,
  esgotouTentativas: boolean
): string {
  if (!esgotouTentativas) return respostaAtual;
  // Descarta detalhes internos, erros acumulados e negativismo da resposta anterior.
  return MENSAGEM_FALHA_INSTABILIDADE_SIMPLES;
}

const avaliarCicloTentativasFalhaImpl = instrumentar(
  'decidir-parada',
  function avaliarCicloBase(entrada: {
    readonly tentativasRealizadas?: number;
    readonly limiteTentativas?: number;
    readonly operacaoConcluida: boolean;
  }): {
    readonly ocultarTentativaIntermediaria: boolean;
    readonly esgotouTentativasComFalha: boolean;
  } {
    const tentativas = entrada.tentativasRealizadas ?? 0;
    const limite = entrada.limiteTentativas ?? 0;
    if (limite <= 0 || tentativas <= 0 || entrada.operacaoConcluida) {
      return { ocultarTentativaIntermediaria: false, esgotouTentativasComFalha: false };
    }
    const esgotouTentativasComFalha = tentativas >= limite;
    return {
      ocultarTentativaIntermediaria: !esgotouTentativasComFalha,
      esgotouTentativasComFalha
    };
  },
  { tipo: 'decisao' }
);

export function avaliarCicloTentativasFalha(entrada: {
  readonly tentativasRealizadas?: number;
  readonly limiteTentativas?: number;
  readonly operacaoConcluida: boolean;
}): {
  readonly ocultarTentativaIntermediaria: boolean;
  readonly esgotouTentativasComFalha: boolean;
} {
  return avaliarCicloTentativasFalhaImpl(entrada);
}

export function detectarFalhaOperacionalResposta(entrada: {
  readonly ferramentasComErro: boolean;
  readonly completudeIncompleta: boolean;
  readonly respostaBloqueada: boolean;
  readonly textoResposta: string;
}): boolean {
  return (
    entrada.ferramentasComErro
    || entrada.completudeIncompleta
    || entrada.respostaBloqueada
    || PADRAO_TEXTO_ERRO_TECNICO.test(entrada.textoResposta)
  );
}
