/**
 * Regras puras para o ciclo de aprendizado com erros do harness:
 * 1) higieniza falas antigas do próprio agente antes de reentrarem como `assistant(...)`
 *    no histórico, evitando que o LLM imite erros ou telemetria bruta já gravados;
 * 2) detecta correções explícitas do usuário e formata sinais de falha dos guardrails
 *    para consolidação em memória procedural via Sleep-Time.
 */

import { limparTelemetriaBrutaSaida } from './limpar-telemetria-bruta-saida.js';
import { instrumentar } from '../harness-eventos.js';

export type TipoSinalErroHarness =
  | 'guardrail_bloqueio'
  | 'telemetria_filtrada'
  | 'repeticao_evitada'
  | 'correcao_usuario';

export interface SinalErroHarness {
  readonly tipo: TipoSinalErroHarness;
  readonly detalhe: string;
  readonly em: string;
}

const REGEX_CORRECAO_USUARIO =
  /\b(?:n[aã]o\s+(?:precisa|quero|pedi|perguntei|mande|envie|fale|cite|repita)|para\s+de\s+(?:mandar|enviar|falar|citar|perguntar|cobrar)|pare\s+de\s+(?:mandar|enviar|falar|citar|perguntar|cobrar)|da\s+pr[óo]xima\s+vez|j[áa]\s+(?:te\s+)?(?:falei|disse|expliquei)|n[aã]o\s+[ée]\s+(?:pra|para)\s+(?:mandar|falar|emitir|perguntar)|prefiro\s+que\s+n[aã]o)\b/i;

const detectarCorrecaoImpl = instrumentar(
  'licoes-correcao-harness',
  function detectarCorrecaoBase(texto: string, agoraIso = new Date().toISOString()): SinalErroHarness | null {
    const limpo = texto.replace(/\s+/g, ' ').trim();
    if (!limpo || limpo.length > 500) return null;
    if (!REGEX_CORRECAO_USUARIO.test(limpo)) return null;
    return {
      tipo: 'correcao_usuario',
      detalhe: `Usuário corrigiu comportamento: "${limpo.slice(0, 200)}"`,
      em: agoraIso
    };
  },
  { resumirEntrada: t => ({ chars: t.length }) }
);

export function detectarCorrecaoExplicitaUsuario(texto: string, agoraIso = new Date().toISOString()): SinalErroHarness | null {
  return detectarCorrecaoImpl(texto, agoraIso);
}

export function limparHistoricoAssistantParaContexto(
  falaNoto: string,
  mensagemUsuarioAtual: string
): string {
  const original = falaNoto.trim();
  if (!original) return original;
  const limpo = limparTelemetriaBrutaSaida(original, { mensagemUsuario: mensagemUsuarioAtual });
  return limpo || original;
}
