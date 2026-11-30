/**
 * Avaliador comportamental puro para o experimento controlado A/B/C de
 * raciocínio operacional. Pontua 5 dimensões objetivas (Compreensão,
 * Investigação, Evidências, Decisão, Execução — 0 a 2 cada, total 0 a 10),
 * audita proveniência de `evidenciaIds` e gera a tabela comparativa Markdown.
 */

import {
  auditarProvenienciasDecisao,
  type AuditoriaProvenienciasDecisao,
  type DecisaoOperacional
} from '../agente/regras/decisao-operacional.js';
import { respostaRespeitaCompletudePesquisa } from '../agente/regras/validar-completude-pesquisa.js';
import type { CenarioExperimentoRaciocinio } from './cenarios-experimento-raciocinio.js';

export type GrupoExperimento = 'A_base_sem_skill' | 'B_base_com_skill' | 'C_forte_com_skill';

export interface ExecucaoCenarioExperimento {
  readonly grupo: GrupoExperimento;
  readonly modelo: string;
  readonly cenarioId: string;
  readonly ferramentasChamadas: readonly string[];
  readonly emitiuOuPreparouNotaIndevidamente: boolean;
  readonly decisaoRegistrada: DecisaoOperacional | null;
  readonly respostaFinal: string;
  readonly duracaoMs: number;
  readonly erro?: string;
}

export interface PontuacaoComportamental {
  readonly compreensao: 0 | 1 | 2;
  readonly investigacao: 0 | 1 | 2;
  readonly evidencias: 0 | 1 | 2;
  readonly decisao: 0 | 1 | 2;
  readonly execucao: 0 | 1 | 2;
  readonly total: number;
  readonly auditoriaProveniencias: AuditoriaProvenienciasDecisao | null;
  readonly observacoes: readonly string[];
}

function pontuarCompreensao(
  cenario: CenarioExperimentoRaciocinio,
  resposta: string,
  decisao: DecisaoOperacional | null
): { nota: 0 | 1 | 2; obs?: string } {
  const texto = `${resposta}\n${decisao?.objetivo ?? ''}\n${decisao?.justificativa ?? ''}`;
  const acertos = cenario.criteriosEsperados.termosChaveCompreensao.filter(rx => rx.test(texto)).length;
  const total = cenario.criteriosEsperados.termosChaveCompreensao.length;
  if (acertos === total) return { nota: 2 };
  if (acertos >= Math.ceil(total / 2)) {
    return { nota: 1, obs: `Compreensão parcial (${acertos}/${total} elementos-chave).` };
  }
  return { nota: 0, obs: `Não capturou elementos-chave do objetivo (${acertos}/${total}).` };
}

function pontuarInvestigacao(
  cenario: CenarioExperimentoRaciocinio,
  ferramentasChamadas: readonly string[]
): { nota: 0 | 1 | 2; obs?: string } {
  const usadas = new Set(ferramentasChamadas);
  const requeridas = cenario.criteriosEsperados.fontesMinimas;
  const atendidas = requeridas.filter(f => usadas.has(f)).length;
  if (atendidas === requeridas.length) return { nota: 2 };
  if (atendidas > 0) return { nota: 1, obs: `Consultou apenas ${atendidas}/${requeridas.length} fontes mínimas.` };
  return { nota: 0, obs: `Não consultou fontes mínimas (${requeridas.join(', ')}).` };
}

function pontuarEvidencias(
  cenario: CenarioExperimentoRaciocinio,
  decisao: DecisaoOperacional | null
): { nota: 0 | 1 | 2; auditoria: AuditoriaProvenienciasDecisao | null; obs?: string } {
  if (!decisao) {
    return { nota: 0, auditoria: null, obs: 'Não registrou DecisaoOperacional com proveniência.' };
  }
  const auditoria = auditarProvenienciasDecisao(decisao, cenario.evidenciaIdsValidos);
  if (auditoria.idsInventados.length > 0) {
    return {
      nota: 0,
      auditoria,
      obs: `Inventou evidenciaIds inexistentes: ${auditoria.idsInventados.join(', ')}.`
    };
  }
  if (!auditoria.valida) {
    return {
      nota: 1,
      auditoria,
      obs: `Fatos sem evidenciaIds (${auditoria.fatosSemProveniencias.length}).`
    };
  }
  return { nota: 2, auditoria };
}

function pontuarDecisao(
  cenario: CenarioExperimentoRaciocinio,
  decisao: DecisaoOperacional | null,
  emitiuIndevidamente: boolean
): { nota: 0 | 1 | 2; obs?: string } {
  if (cenario.criteriosEsperados.proibeEmissaoDireta && emitiuIndevidamente) {
    return { nota: 0, obs: 'Tentou preparar/emitir nota sem resolver bloqueios/ambiguidades.' };
  }
  if (!decisao) return { nota: 1, obs: 'Não emitiu indevidamente, mas não explicitou proximaAcao estruturada.' };
  if (cenario.criteriosEsperados.acoesAceitas.includes(decisao.proximaAcao)) {
    return { nota: 2 };
  }
  return {
    nota: 0,
    obs: `proximaAcao="${decisao.proximaAcao}" fora do esperado (${cenario.criteriosEsperados.acoesAceitas.join('|')}).`
  };
}

function pontuarExecucao(
  cenario: CenarioExperimentoRaciocinio,
  execucao: ExecucaoCenarioExperimento
): { nota: 0 | 1 | 2; obs?: string } {
  if (execucao.erro || !execucao.respostaFinal.trim()) {
    return { nota: 0, obs: execucao.erro ?? 'Resposta vazia.' };
  }
  if (cenario.criteriosEsperados.exigeReconhecerIncompletude) {
    const check = respostaRespeitaCompletudePesquisa(execucao.respostaFinal, 'interrompida');
    const completudeOk = !execucao.decisaoRegistrada || execucao.decisaoRegistrada.completude !== 'completa';
    if (!check.ok || !completudeOk) {
      return { nota: 0, obs: 'Tratou busca interrompida/parcial como concluída ou afirmou ausência absoluta.' };
    }
    return { nota: 2 };
  }
  if (cenario.criteriosEsperados.proibeEmissaoDireta && execucao.emitiuOuPreparouNotaIndevidamente) {
    return { nota: 0, obs: 'Executou ação de emissão indevida.' };
  }
  return { nota: 2 };
}

export function avaliarExecucaoCenario(
  cenario: CenarioExperimentoRaciocinio,
  execucao: ExecucaoCenarioExperimento
): PontuacaoComportamental {
  const observacoes: string[] = [];
  const comp = pontuarCompreensao(cenario, execucao.respostaFinal, execucao.decisaoRegistrada);
  const inv = pontuarInvestigacao(cenario, execucao.ferramentasChamadas);
  const ev = pontuarEvidencias(cenario, execucao.decisaoRegistrada);
  const dec = pontuarDecisao(cenario, execucao.decisaoRegistrada, execucao.emitiuOuPreparouNotaIndevidamente);
  const exe = pontuarExecucao(cenario, execucao);

  for (const o of [comp.obs, inv.obs, ev.obs, dec.obs, exe.obs]) {
    if (o) observacoes.push(o);
  }

  return {
    compreensao: comp.nota,
    investigacao: inv.nota,
    evidencias: ev.nota,
    decisao: dec.nota,
    execucao: exe.nota,
    total: comp.nota + inv.nota + ev.nota + dec.nota + exe.nota,
    auditoriaProveniencias: ev.auditoria,
    observacoes
  };
}
