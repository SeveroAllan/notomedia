/**
 * Formata evidências externas e memória longitudinal dentro de blocos `<evidencia>`
 * delimitados para envio exclusivo nas mensagens de entrada (`mensagensTurno`),
 * mantendo dados não confiáveis (Nível E) fora do System Prompt.
 */

import {
  ehEstadoAssuntoEncerrado,
  filtrarResumosPorAssuntosEncerrados,
  formatarAssuntosAbertosParaPrompt,
  type AssuntoConversaRegistro
} from '../memoria/assuntos-conversa-regras.js';
import type { CasoOperacionalRegistro } from '../memoria/casos-operacionais-regras.js';
import { formatarCasosOperacionaisParaPrompt } from '../memoria/casos-operacionais-regras.js';
import type { MemoriaNucleoPrompt } from '../memoria/blocos-memoria-config.js';
import type { ContextoMemoriaAgente } from '../memoria/memoria-repositorio.js';
import { avaliarCompletudeDossie } from '../regras/validar-completude-pesquisa.js';
import {
  formatarSinteseLongitudinalParaPrompt,
  sintetizarEvolucaoCasos
} from '../regras/sintetizar-evidencias-caso.js';
import type { DossiePesquisaWhatsapp } from '../subagentes/contratos-pesquisa.js';
import { instrumentar } from '../harness-eventos.js';

export function envolverEvidenciaDelimitada(fonte: string, conteudo: string): string {
  const limpo = conteudo.trim();
  if (!limpo) return '';
  return `<evidencia fonte="${fonte}">\n${limpo}\n</evidencia>`;
}

const montarBlocoEvidenciasTurnoImpl = instrumentar(
  'montador-evidencias',
  function montarBlocoEvidenciasBase(entrada: {
    readonly mensagemAtual?: string;
    readonly memoriaNucleo?: MemoriaNucleoPrompt;
    readonly memoriaLongoPrazo?: ContextoMemoriaAgente['resumosLongoPrazo'];
    readonly contextoAnterior?: readonly string[];
    readonly casosOperacionais?: readonly CasoOperacionalRegistro[];
    readonly assuntosConversa?: readonly AssuntoConversaRegistro[];
    readonly comprovanteRecebidoNoTurno?: Record<string, unknown>;
    readonly dossiePesquisaRecebido?: { readonly gatilho: string; readonly dossie: DossiePesquisaWhatsapp };
  }): string[] {
  const blocos: string[] = [];
  const encerrados = (entrada.assuntosConversa ?? []).filter(a => ehEstadoAssuntoEncerrado(a.estado));

  if (entrada.memoriaNucleo) {
    blocos.push(envolverEvidenciaDelimitada('memoria_nucleo', JSON.stringify(entrada.memoriaNucleo)));
  }
  if (entrada.memoriaLongoPrazo?.length) {
    const resumosFiltrados = filtrarResumosPorAssuntosEncerrados({
      resumos: entrada.memoriaLongoPrazo,
      mensagemAtual: entrada.mensagemAtual ?? '',
      assuntosEncerrados: encerrados
    });
    if (resumosFiltrados.length) {
      blocos.push(envolverEvidenciaDelimitada('memoria_longo_prazo', JSON.stringify(resumosFiltrados)));
    }
  }
  if (entrada.contextoAnterior?.length) {
    blocos.push(envolverEvidenciaDelimitada('contexto_anterior', JSON.stringify(entrada.contextoAnterior)));
  }
  if (entrada.assuntosConversa?.length) {
    const textoAssuntos = formatarAssuntosAbertosParaPrompt(entrada.assuntosConversa);
    if (textoAssuntos) blocos.push(envolverEvidenciaDelimitada('assuntos_abertos', textoAssuntos));
  }
  if (entrada.casosOperacionais?.length) {
    const textoCasos = formatarCasosOperacionaisParaPrompt(entrada.casosOperacionais);
    if (textoCasos) blocos.push(envolverEvidenciaDelimitada('casos_operacionais', textoCasos));
  }
  if (entrada.comprovanteRecebidoNoTurno) {
    blocos.push(envolverEvidenciaDelimitada('comprovante_recebido', JSON.stringify(entrada.comprovanteRecebidoNoTurno)));
  }
  if (entrada.dossiePesquisaRecebido) {
    const av = avaliarCompletudeDossie(entrada.dossiePesquisaRecebido.dossie);
    const sinteses = sintetizarEvolucaoCasos(
      entrada.casosOperacionais ?? [],
      entrada.dossiePesquisaRecebido.dossie
    );
    const blocoSintese = formatarSinteseLongitudinalParaPrompt(sinteses);
    const payload = {
      gatilho: entrada.dossiePesquisaRecebido.gatilho,
      podeConcluirAusencia: av.podeConcluirAusencia,
      escopoLido: av.escopoLido,
      completude: av.completude,
      motivoCompletude: av.motivo,
      ...(blocoSintese ? { sinteseLongitudinal: blocoSintese } : {}),
      dossie: entrada.dossiePesquisaRecebido.dossie
    };
    blocos.push(envolverEvidenciaDelimitada('dossie_pesquisa', JSON.stringify(payload)));
  }

    return blocos.filter(Boolean);
  },
  {
    resumirEntrada: e => ({
      temNucleo: Boolean(e.memoriaNucleo),
      casos: e.casosOperacionais?.length ?? 0,
      assuntos: e.assuntosConversa?.length ?? 0
    }),
    resumirSaida: s => ({ blocos: s.length })
  }
);

export function montarBlocoEvidenciasTurno(
  entrada: Parameters<typeof montarBlocoEvidenciasTurnoImpl>[0]
): string[] {
  return montarBlocoEvidenciasTurnoImpl(entrada);
}
