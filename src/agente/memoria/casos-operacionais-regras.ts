/**
 * Regras puras da Memória Operacional longitudinal por caso/paciente:
 * separa o estado explícito das tarefas (`investigando`, `aguardando_a1`,
 * `aguardando_usuario`, `aguardando_paciente`, `suspenso`, `concluido`,
 * `cancelado`) e sua linha do tempo acumulada de evidências da memória de
 * relacionamento (`perfil_medico`). Sem I/O para ser testável isoladamente.
 */

import type { DossiePesquisaWhatsapp } from '../subagentes/contratos-pesquisa.js';
import { instrumentar } from '../harness-eventos.js';

export type EstadoCasoOperacional =
  | 'investigando'
  | 'aguardando_a1'
  | 'aguardando_usuario'
  | 'aguardando_paciente'
  | 'suspenso'
  | 'concluido'
  | 'cancelado';

export type TipoEvidenciaCaso =
  | 'consulta'
  | 'cobranca'
  | 'comprovante_valido'
  | 'comprovante_expirado'
  | 'documento_clinica'
  | 'nota_emitida'
  | 'bloqueio_tecnico'
  | 'decisao_usuario';

export interface EvidenciaCasoOperacional {
  readonly dataEventoIso: string | null;
  readonly tipo: TipoEvidenciaCaso;
  readonly resumo: string;
  readonly registradoEm: string;
}

export interface CasoOperacionalRegistro {
  readonly id?: string;
  readonly contaId: string;
  readonly pacienteChave: string;
  readonly pacienteNome: string;
  readonly estado: EstadoCasoOperacional;
  readonly resumoAtual: string;
  readonly evidencias: readonly EvidenciaCasoOperacional[];
  readonly atualizadoEm: string;
}

export interface CasoExtraidoDeDossie {
  readonly pacienteChave: string;
  readonly pacienteNome: string;
  readonly estadoSugerido: EstadoCasoOperacional;
  readonly resumoAtual: string;
  readonly evidencias: readonly EvidenciaCasoOperacional[];
}

export function normalizarChavePacienteCaso(nome: string): string {
  return nome
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .slice(0, 80);
}

function chaveEvidencia(ev: EvidenciaCasoOperacional): string {
  const resumoNorm = ev.resumo
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80);
  return `${ev.tipo}|${ev.dataEventoIso ?? ''}|${resumoNorm}`;
}

export function mesclarEvidenciasCaso(
  atuais: readonly EvidenciaCasoOperacional[],
  novas: readonly EvidenciaCasoOperacional[],
  limite = 14
): EvidenciaCasoOperacional[] {
  const mapa = new Map<string, EvidenciaCasoOperacional>();
  for (const ev of [...atuais, ...novas]) {
    const k = chaveEvidencia(ev);
    if (!mapa.has(k)) mapa.set(k, ev);
  }
  return [...mapa.values()]
    .sort((a, b) => (a.dataEventoIso ?? '9999-99-99').localeCompare(b.dataEventoIso ?? '9999-99-99') || a.registradoEm.localeCompare(b.registradoEm))
    .slice(-limite);
}

function extrairNotaAdnObservacao(obs: string | null): { dataIso: string | null; resumo: string } | null {
  if (!obs) return null;
  if (!/\b(?:nota|nfs-?e|emitida|n[º°o]\s*\d+)/i.test(obs)) return null;
  const iso = /\b(20\d{2}-\d{2}-\d{2})\b/.exec(obs)?.[1] ?? null;
  const br = /\b(\d{2})\/(\d{2})(?:\/(20\d{2}))?\b/.exec(obs);
  const dataIso = iso ?? (br ? `${br[3] ?? new Date().getFullYear()}-${br[2]}-${br[1]}` : null);
  return { dataIso, resumo: obs.slice(0, 160) };
}

const extrairCasosDeDossieImpl = instrumentar(
  'casos-assuntos-db',
  function extrairCasosBase(
    dossie: DossiePesquisaWhatsapp,
    agoraIso = new Date().toISOString()
  ): CasoExtraidoDeDossie[] {
  const saida: CasoExtraidoDeDossie[] = [];
  for (const caso of dossie.casos) {
    const nome = (caso.tomador.nomeCompletoCivil || caso.alvo.nomeContato || caso.alvo.pagadorNome || '').trim();
    const chave = normalizarChavePacienteCaso(nome);
    if (!chave) continue;

    const evidencias: EvidenciaCasoOperacional[] = [];
    if (caso.consulta.dataConsultaIso) {
      evidencias.push({
        dataEventoIso: caso.consulta.dataConsultaIso,
        tipo: 'consulta',
        resumo: caso.consulta.justificativaCurta.slice(0, 160) || `Consulta em ${caso.consulta.dataConsultaIso}`,
        registradoEm: agoraIso
      });
    }
    if (caso.valores.valorReferenciaCentavos) {
      const val = (caso.valores.valorReferenciaCentavos / 100).toFixed(2).replace('.', ',');
      evidencias.push({
        dataEventoIso: caso.consulta.dataConsultaIso ?? caso.comprovante.dataPagamentoIso,
        tipo: 'cobranca',
        resumo: `Valor de referência R$ ${val} (${caso.valores.origemValorReferencia ?? 'conversa'})`,
        registradoEm: agoraIso
      });
    }
    const fonteRecibo = caso.provaExaustao.fontesConsultadas.find(f => f.fonte === 'comprovante_recibo');
    if (caso.comprovante.dataPagamentoIso || fonteRecibo) {
      const expirado = fonteRecibo?.status === 'indisponivel' || /expirad/i.test(fonteRecibo?.motivoIndisponibilidade ?? '');
      evidencias.push({
        dataEventoIso: caso.comprovante.dataPagamentoIso ?? caso.consulta.dataConsultaIso,
        tipo: expirado ? 'comprovante_expirado' : 'comprovante_valido',
        resumo: (fonteRecibo?.observacao || (expirado ? 'Arquivo de pagamento expirado na conversa' : 'Comprovante identificado')).slice(0, 160),
        registradoEm: agoraIso
      });
    }
    const fonteAdn = caso.provaExaustao.fontesConsultadas.find(f => f.fonte === 'xmls_emitidos_adn');
    const bloqueadoA1 = fonteAdn?.status === 'indisponivel' && /SEM_CERTIFICADO_A1|A1/i.test(fonteAdn.motivoIndisponibilidade ?? fonteAdn.observacao ?? '');
    if (fonteAdn?.status === 'encontrado') {
      const nota = extrairNotaAdnObservacao(fonteAdn.observacao);
      if (nota) {
        evidencias.push({
          dataEventoIso: nota.dataIso,
          tipo: 'nota_emitida',
          resumo: nota.resumo,
          registradoEm: agoraIso
        });
      }
    } else if (bloqueadoA1) {
      evidencias.push({
        dataEventoIso: null,
        tipo: 'bloqueio_tecnico',
        resumo: 'Consulta fiscal (notas emitidas) bloqueada aguardando Certificado A1',
        registradoEm: agoraIso
      });
    }

    const estadoSugerido: EstadoCasoOperacional = bloqueadoA1
      ? 'aguardando_a1'
      : caso.provaExaustao.lacunasIrresolutas.includes('cpf')
        ? 'aguardando_paciente'
        : 'aguardando_usuario';

    saida.push({
      pacienteChave: chave,
      pacienteNome: nome,
      estadoSugerido,
      resumoAtual: caso.consulta.justificativaCurta.slice(0, 240) || dossie.resumoExecutivo.slice(0, 240),
      evidencias
    });
  }
  return saida;
  },
  { resumirEntrada: d => ({ casos: d.casos.length }) }
);

export function extrairCasosDeDossie(
  dossie: DossiePesquisaWhatsapp,
  agoraIso = new Date().toISOString()
): CasoExtraidoDeDossie[] {
  return extrairCasosDeDossieImpl(dossie, agoraIso);
}

export function formatarCasosOperacionaisParaPrompt(
  casos: readonly CasoOperacionalRegistro[]
): string {
  if (!casos.length) return '';
  const blocos = casos.slice(0, 6).map(caso => {
    const linhaTempo = caso.evidencias
      .map(e => `${e.dataEventoIso ? `${e.dataEventoIso} ` : ''}[${e.tipo}] ${e.resumo}`)
      .join(' -> ');
    return `- **${caso.pacienteNome}** (estado: \`${caso.estado}\`): ${caso.resumoAtual}${linhaTempo ? `\n  Linha do tempo: ${linhaTempo}` : ''}`;
  });
  return [
    '## Memória operacional (casos em evolução e linha do tempo de evidências)',
    'Use esta linha do tempo para raciocinar longitudinalmente (cruzar novas evidências com o que já estava em aberto) e distinguir tarefas pendentes, suspensas, canceladas e concluídas:',
    ...blocos
  ].join('\n');
}
