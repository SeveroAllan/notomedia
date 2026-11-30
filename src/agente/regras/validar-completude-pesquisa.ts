/**
 * Contrato determinístico de completude de pesquisas (`completa`, `parcial`,
 * `interrompida`) e trava contra afirmações absolutas de ausência quando a
 * investigação não concluiu. Evita que falhas técnicas ou buscas parciais
 * virem falsas conclusões sobre a realidade ("não encontrei mensagens").
 */

import type { DossiePesquisaWhatsapp } from '../subagentes/contratos-pesquisa.js';
import { instrumentar } from '../harness-eventos.js';

export type CompletudePesquisa = 'completa' | 'parcial' | 'interrompida';

export interface AvaliacaoCompletudePesquisa {
  readonly completude: CompletudePesquisa;
  readonly podeConcluirAusencia: boolean;
  readonly escopoLido: string;
  readonly motivo: string | null;
}

const REGEX_AUSENCIA_ABSOLUTA =
  /\b(?:n[ãa]o\s+(?:encontrei|achei|localizei|h[áa]|existe[mn]?|tem)\s+(?:nenhuma?\s+)?(?:mensagens?|conversas?|pagamentos?|comprovantes?|notas?)|nenhuma?\s+(?:mensagem|conversa|nota|pagamento)\s+(?:encontrad[ao]|localizad[ao]))\b/i;

const REGEX_QUALIFICACAO_INCOMPLETA =
  /\b(?:n[ãa]o\s+(?:consegui|deu\s+pra|foi\s+poss[ií]vel)\s+(?:ver|abrir|carregar|conferir|verificar)\s+(?:tudo|completamente|todo|todas)|at[ée]\s+onde\s+(?:consegui|abriu|carregou)|parcial|incomplet|n[ãa]o\s+termin|interrompid)\b/i;

function descreverEscopoLido(dossie: DossiePesquisaWhatsapp): string {
  if (dossie.casos.length === 0) return dossie.resumoExecutivo?.slice(0, 180) || 'fontes acessíveis neste turno';
  const nomes = dossie.casos
    .map(c => c.alvo.pagadorNome ?? c.alvo.nomeContato ?? '')
    .filter(Boolean)
    .slice(0, 5);
  return nomes.length > 0 ? `conversas/fontes de ${nomes.join(', ')}` : `${dossie.casos.length} caso(s) verificado(s)`;
}

const avaliarCompletudeDossieImpl = instrumentar(
  'completude-pesquisa',
  function avaliarCompletudeBase(
    dossie: DossiePesquisaWhatsapp,
    opcoes?: { readonly interrompida?: boolean }
  ): AvaliacaoCompletudePesquisa {
    const escopoLido = descreverEscopoLido(dossie);
    if (opcoes?.interrompida || !dossie.ok) {
      return {
        completude: 'interrompida',
        podeConcluirAusencia: false,
        escopoLido,
        motivo: dossie.resumoExecutivo || 'A verificação não conseguiu concluir todas as leituras.'
      };
    }
    const resumo = dossie.resumoExecutivo || '';
    const temBloqueioEmCaso = dossie.casos.some(
      c => !c.provaExaustao.esgotouTodasFontesAlcancaveis || c.provaExaustao.fontesBloqueadasSemAcesso.length > 0
    );
    const resumoIndicaParcial =
      /\b(?:n[ãa]o\s+cobriu\s+todos|parcial|incomplet[ao]|falha\w*\s+(?:na|de)\s+leitura|n[ãa]o\s+foi\s+poss[ií]vel\s+ler|expirad[ao]|indispon[ií]vel|sem\s+certificado\s+a1|bloquead[ao])\b/i.test(resumo);
    if (temBloqueioEmCaso || resumoIndicaParcial) {
      return {
        completude: 'parcial',
        podeConcluirAusencia: false,
        escopoLido,
        motivo: 'Algumas fontes ou anexos estavam indisponíveis ou fora do alcance desta leitura.'
      };
    }
    return { completude: 'completa', podeConcluirAusencia: true, escopoLido, motivo: null };
  },
  { tipo: 'decisao', resumirSaida: r => ({ completude: r.completude, podeConcluirAusencia: r.podeConcluirAusencia }) }
);

export function avaliarCompletudeDossie(
  dossie: DossiePesquisaWhatsapp,
  opcoes?: { readonly interrompida?: boolean }
): AvaliacaoCompletudePesquisa {
  return avaliarCompletudeDossieImpl(dossie, opcoes);
}

export function respostaRespeitaCompletudePesquisa(
  resposta: string,
  completude: CompletudePesquisa
): { readonly ok: boolean; readonly motivo?: string } {
  if (completude === 'completa') return { ok: true };
  const limpa = resposta.trim();
  if (!limpa) return { ok: true };

  if (completude === 'interrompida') {
    if (REGEX_AUSENCIA_ABSOLUTA.test(limpa) && !REGEX_QUALIFICACAO_INCOMPLETA.test(limpa)) {
      return {
        ok: false,
        motivo: 'A busca foi interrompida antes de concluir; não é permitido afirmar ausência absoluta de mensagens ou notas.'
      };
    }
  }
  return { ok: true };
}
