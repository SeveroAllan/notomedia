/**
 * Organização estritamente factual das evidências acumuladas de um caso
 * operacional (linha do tempo cronológica, documentos, atendimentos, valores,
 * origem de cada informação e eventuais divergências entre fontes).
 * Não gera conclusões, hipóteses nem prescrições de ação — a interpretação
 * fica integralmente a cargo do modelo principal.
 */

import {
  extrairCasosDeDossie,
  mesclarEvidenciasCaso,
  type CasoOperacionalRegistro,
  type EstadoCasoOperacional,
  type EvidenciaCasoOperacional,
  type TipoEvidenciaCaso
} from '../memoria/casos-operacionais-regras.js';
import type { DossiePesquisaWhatsapp } from '../subagentes/contratos-pesquisa.js';

export interface ItemFactualEvidencia {
  readonly evidenciaId: string;
  readonly dataIso: string | null;
  readonly tipo: TipoEvidenciaCaso;
  readonly origem: string;
  readonly resumo: string;
}

export interface QuadroFactualCaso {
  readonly pacienteNome: string;
  readonly estadoAnterior: EstadoCasoOperacional | null;
  readonly itensFatuais: readonly ItemFactualEvidencia[];
  readonly valoresRegistrados: readonly string[];
  readonly contradicoesEntreFontes: readonly string[];
  readonly fontesIndisponiveis: readonly string[];
}

function formatarDataBr(iso: string | null): string {
  if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return 'sem data';
  return `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
}

function inferirOrigemEvidencia(tipo: TipoEvidenciaCaso): string {
  if (tipo === 'nota_emitida') return 'notas_emitidas_adn';
  if (tipo === 'decisao_usuario') return 'contratante_whatsapp';
  if (tipo === 'bloqueio_tecnico') return 'sistema_fiscal';
  return 'conversa_whatsapp';
}

function formatarCentavos(centavos: number): string {
  return `R$ ${(centavos / 100).toFixed(2).replace('.', ',')}`;
}

function levantarContradicoesFatuais(
  evidencias: readonly EvidenciaCasoOperacional[],
  casoDossie?: DossiePesquisaWhatsapp['casos'][number]
): string[] {
  const divergencias: string[] = [];
  if (casoDossie) {
    const ref = casoDossie.valores.valorReferenciaCentavos;
    const comp = casoDossie.valores.valorComprovanteCentavos;
    if (ref && comp && ref !== comp) {
      divergencias.push(
        `Valor de referência (${formatarCentavos(ref)}, origem: ${casoDossie.valores.origemValorReferencia ?? 'desconhecida'}) difere do valor no comprovante (${formatarCentavos(comp)}).`
      );
    }
    if (casoDossie.tomador.pagadorEhTerceiro && casoDossie.alvo.pagadorNome && casoDossie.tomador.nomeCompletoCivil) {
      divergencias.push(
        `Pagador (${casoDossie.alvo.pagadorNome}) difere do tomador/paciente (${casoDossie.tomador.nomeCompletoCivil}).`
      );
    }
  }
  const consultas = evidencias.filter(e => e.tipo === 'consulta' && e.dataEventoIso);
  const notas = evidencias.filter(e => e.tipo === 'nota_emitida' && e.dataEventoIso);
  if (consultas.length > 0 && notas.length > 0) {
    const datasConsultas = [...new Set(consultas.map(c => formatarDataBr(c.dataEventoIso)))].join(', ');
    const datasNotas = [...new Set(notas.map(n => formatarDataBr(n.dataEventoIso)))].join(', ');
    divergencias.push(
      `Datas distintas entre registros: consulta(s) em ${datasConsultas} e nota(s) emitida(s) em ${datasNotas} (sem vínculo automático confirmado entre os registros).`
    );
  }
  return divergencias;
}

export function organizarEvidenciasCasos(
  casosAnteriores: readonly CasoOperacionalRegistro[],
  dossieAtual: DossiePesquisaWhatsapp,
  agoraIso = new Date().toISOString()
): QuadroFactualCaso[] {
  const mapaAnterior = new Map(casosAnteriores.map(c => [c.pacienteChave, c]));
  const extraidos = extrairCasosDeDossie(dossieAtual, agoraIso);
  const quadros: QuadroFactualCaso[] = [];

  for (let idx = 0; idx < extraidos.length; idx++) {
    const novo = extraidos[idx]!;
    const casoDossie = dossieAtual.casos[idx];
    const anterior = mapaAnterior.get(novo.pacienteChave);
    const evidencias = mesclarEvidenciasCaso(anterior?.evidencias ?? [], novo.evidencias);

    const itensFatuais: ItemFactualEvidencia[] = evidencias.map((ev, i) => ({
      evidenciaId: `ev_${novo.pacienteChave.replace(/\s+/g, '_').slice(0, 16)}_${i + 1}`,
      dataIso: ev.dataEventoIso,
      tipo: ev.tipo,
      origem: inferirOrigemEvidencia(ev.tipo),
      resumo: ev.resumo
    }));

    const valoresRegistrados: string[] = [];
    if (casoDossie?.valores.valorReferenciaCentavos) {
      valoresRegistrados.push(
        `${formatarCentavos(casoDossie.valores.valorReferenciaCentavos)} (origem: ${casoDossie.valores.origemValorReferencia ?? 'conversa'})`
      );
    }
    if (casoDossie?.valores.valorComprovanteCentavos) {
      valoresRegistrados.push(`${formatarCentavos(casoDossie.valores.valorComprovanteCentavos)} (origem: comprovante)`);
    }

    const fontesIndisponiveis = (casoDossie?.provaExaustao.fontesBloqueadasSemAcesso ?? [])
      .map(b => `${b.fonte}: ${b.motivo}`);

    quadros.push({
      pacienteNome: novo.pacienteNome,
      estadoAnterior: anterior?.estado ?? null,
      itensFatuais,
      valoresRegistrados,
      contradicoesEntreFontes: levantarContradicoesFatuais(evidencias, casoDossie),
      fontesIndisponiveis
    });
  }

  return quadros;
}

export function formatarQuadroFactualParaPrompt(
  quadros: readonly QuadroFactualCaso[]
): string {
  if (!quadros.length) return '';
  const blocos = quadros.map(q => {
    const linhas = [
      `- **${q.pacienteNome}**${q.estadoAnterior ? ` (estado anterior: \`${q.estadoAnterior}\`)` : ''}:`
    ];
    for (const item of q.itensFatuais) {
      linhas.push(`  - [${item.evidenciaId}] ${formatarDataBr(item.dataIso)} | ${item.tipo} | origem=${item.origem} | ${item.resumo}`);
    }
    if (q.valoresRegistrados.length) {
      linhas.push(`  - Valores registrados: ${q.valoresRegistrados.join('; ')}`);
    }
    if (q.contradicoesEntreFontes.length) {
      linhas.push(`  - Divergências/pontos de atenção entre fontes: ${q.contradicoesEntreFontes.join(' | ')}`);
    }
    if (q.fontesIndisponiveis.length) {
      linhas.push(`  - Fontes indisponíveis: ${q.fontesIndisponiveis.join('; ')}`);
    }
    return linhas.join('\n');
  });

  return [
    '## Quadro factual acumulado por caso (somente fatos, origens e divergências — interprete livremente)',
    ...blocos
  ].join('\n');
}

// Aliases de compatibilidade para importadores existentes.
export const sintetizarEvolucaoCasos = organizarEvidenciasCasos;
export const formatarSinteseLongitudinalParaPrompt = formatarQuadroFactualParaPrompt;
