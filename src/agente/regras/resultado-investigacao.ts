/**
 * Contrato técnico padronizado `ResultadoInvestigacao` produzido pelo código
 * das ferramentas de pesquisa (nunca autodeclarado pelo LLM). Garante que
 * `buscaCompleta: true` só exista com evidência técnica de conclusão dentro do
 * escopo e atribui `evidenciaId` estável a cada registro retornado.
 */

import type {
  DossiePesquisaAgenda,
  DossiePesquisaPaciente,
  DossiePesquisaWhatsapp
} from '../subagentes/contratos-pesquisa.js';
import { avaliarCompletudeDossie } from './validar-completude-pesquisa.js';

export interface PeriodoConsultado {
  readonly inicio: string | null;
  readonly fim: string | null;
}

export interface RegistroEvidenciaInvestigacao {
  readonly evidenciaId: string;
  readonly fonte: string;
  readonly resumo: string;
  readonly dados: Record<string, unknown>;
}

export interface ResultadoInvestigacao<TRegistro = RegistroEvidenciaInvestigacao> {
  readonly fonte: string;
  readonly periodoConsultado: PeriodoConsultado;
  readonly registrosEncontrados: readonly TRegistro[];
  readonly buscaCompleta: boolean;
  readonly limitacoes: readonly string[];
  readonly motivoInterrupcao?: string;
}

export interface ContextoTecnicoInvestigacao {
  readonly periodoConsultado?: PeriodoConsultado;
  readonly interrompidaPorErro?: boolean;
  readonly emAndamentoSegundoPlano?: boolean;
  readonly motivoInterrupcao?: string;
  readonly limitacoesAdicionais?: readonly string[];
}

function normalizarPeriodo(periodo?: PeriodoConsultado): PeriodoConsultado {
  return {
    inicio: periodo?.inicio ?? null,
    fim: periodo?.fim ?? null
  };
}

function nomeDoCaso(caso: DossiePesquisaPaciente): string {
  return caso.tomador.nomeCompletoCivil
    ?? caso.alvo.nomeContato
    ?? caso.alvo.pagadorNome
    ?? 'paciente_nao_identificado';
}

function coletarLimitacoesWhatsapp(
  dossie: DossiePesquisaWhatsapp,
  ctx: ContextoTecnicoInvestigacao
): string[] {
  const limitacoes = new Set<string>(ctx.limitacoesAdicionais ?? []);
  if (ctx.emAndamentoSegundoPlano || dossie.emAndamentoSegundoPlano) {
    limitacoes.add('Pesquisa ainda em execução em segundo plano.');
  }
  for (const caso of dossie.casos) {
    const nome = nomeDoCaso(caso);
    if (!caso.provaExaustao.esgotouTodasFontesAlcancaveis) {
      limitacoes.add(`Leitura parcial para ${nome}: nem todas as fontes alcançáveis foram esgotadas.`);
    }
    for (const bloqueada of caso.provaExaustao.fontesBloqueadasSemAcesso) {
      const fonte = bloqueada.fonte.trim();
      const motivo = bloqueada.motivo.trim();
      if (fonte || motivo) {
        limitacoes.add(`Fonte sem acesso (${nome}): ${fonte}${motivo ? ` (${motivo})` : ''}`);
      }
    }
  }
  const av = avaliarCompletudeDossie(dossie, { interrompida: ctx.interrompidaPorErro });
  if (av.completude !== 'completa' && av.motivo && limitacoes.size === 0) {
    limitacoes.add(av.motivo);
  }
  return Array.from(limitacoes);
}

export function construirResultadoInvestigacaoWhatsapp(
  dossie: DossiePesquisaWhatsapp,
  ctx: ContextoTecnicoInvestigacao = {}
): ResultadoInvestigacao<RegistroEvidenciaInvestigacao> {
  const limitacoes = coletarLimitacoesWhatsapp(dossie, ctx);
  const interrompida = Boolean(ctx.interrompidaPorErro || !dossie.ok);
  const emBackground = Boolean(ctx.emAndamentoSegundoPlano || dossie.emAndamentoSegundoPlano);
  const av = avaliarCompletudeDossie(dossie, { interrompida });
  const buscaCompleta = !interrompida && !emBackground && av.completude === 'completa' && limitacoes.length === 0;

  const registros: RegistroEvidenciaInvestigacao[] = dossie.casos.map((caso, idx) => {
    const nome = nomeDoCaso(caso);
    const valorCentavos = caso.valores.valorReferenciaCentavos ?? caso.valores.valorComprovanteCentavos;
    return {
      evidenciaId: `ev_wpp_${idx + 1}`,
      fonte: 'whatsapp_web',
      resumo: `${nome} | consulta=${caso.consulta.dataConsultaIso ?? 'nao_informada'} | valorCentavos=${valorCentavos ?? 'nao_informado'} | cpf=${caso.tomador.cpfEncontrado ? 'encontrado' : 'ausente'}`,
      dados: {
        pacienteNome: nome,
        pagadorNome: caso.alvo.pagadorNome,
        dataConsultaIso: caso.consulta.dataConsultaIso,
        dataPagamentoIso: caso.comprovante.dataPagamentoIso,
        valorReferenciaCentavos: caso.valores.valorReferenciaCentavos,
        valorComprovanteCentavos: caso.valores.valorComprovanteCentavos,
        cpfEncontrado: caso.tomador.cpfEncontrado,
        pagadorEhTerceiro: caso.tomador.pagadorEhTerceiro,
        lacunasIrresolutas: caso.provaExaustao.lacunasIrresolutas,
        fontesBloqueadas: caso.provaExaustao.fontesBloqueadasSemAcesso
      }
    };
  });

  const motivoInterrupcao = ctx.motivoInterrupcao
    ?? (interrompida ? (dossie.resumoExecutivo || 'INTERRUPCAO_TECNICA_WHATSAPP') : undefined);

  return {
    fonte: 'whatsapp_web',
    periodoConsultado: normalizarPeriodo(ctx.periodoConsultado),
    registrosEncontrados: registros,
    buscaCompleta,
    limitacoes,
    ...(motivoInterrupcao ? { motivoInterrupcao } : {})
  };
}

export function construirResultadoInvestigacaoAgenda(
  dossie: DossiePesquisaAgenda,
  ctx: ContextoTecnicoInvestigacao = {}
): ResultadoInvestigacao<RegistroEvidenciaInvestigacao> {
  const limitacoes = new Set<string>(ctx.limitacoesAdicionais ?? []);
  const interrompida = Boolean(ctx.interrompidaPorErro || !dossie.ok);
  const emBackground = Boolean(ctx.emAndamentoSegundoPlano);

  if (emBackground) {
    limitacoes.add('Pesquisa principal em andamento em segundo plano.');
  }
  if (dossie.usaAgendaFisica) {
    limitacoes.add('Consultório utiliza agenda física sem acesso digital.');
  } else if (!dossie.agendaConectada) {
    limitacoes.add('Agenda digital não está conectada ou acessível nesta consulta.');
  }
  if (interrompida && dossie.observacao && limitacoes.size === 0) {
    limitacoes.add(dossie.observacao);
  }

  const buscaCompleta = !interrompida && !emBackground && dossie.agendaConectada && !dossie.usaAgendaFisica && limitacoes.size === 0;
  const fonte = dossie.provedor ? `agenda_${dossie.provedor}` : 'agenda';

  const registros: RegistroEvidenciaInvestigacao[] = dossie.atendimentos.map((at, idx) => ({
    evidenciaId: `ev_ag_${idx + 1}`,
    fonte,
    resumo: `${at.paciente} | data=${at.dataIso} | valorCentavos=${at.valorCentavos ?? 'nao_informado'} | situacao=${at.situacao ?? 'nao_informada'}`,
    dados: {
      atendimentoId: at.atendimentoId,
      paciente: at.paciente,
      dataIso: at.dataIso,
      situacao: at.situacao,
      valorCentavos: at.valorCentavos,
      cpfEncontrado: at.cpfEncontrado
    }
  }));

  const motivoInterrupcao = ctx.motivoInterrupcao
    ?? (interrompida ? (dossie.observacao || 'INTERRUPCAO_TECNICA_AGENDA') : undefined);

  return {
    fonte,
    periodoConsultado: normalizarPeriodo(ctx.periodoConsultado),
    registrosEncontrados: registros,
    buscaCompleta,
    limitacoes: Array.from(limitacoes),
    ...(motivoInterrupcao ? { motivoInterrupcao } : {})
  };
}
