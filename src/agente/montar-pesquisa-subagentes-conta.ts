/**
 * Monta as dependências dos subagentes read-only (`pesquisar_contexto_whatsapp`
 * e `pesquisar_contexto_agenda`) por conta, evitando duplicação entre `server.ts`
 * e `dev-local-start.ts`.
 */

import type { FiltroAtendimentosAgenda } from '../agenda/filtrar-atendimentos-agenda.js';
import type { ResultadoConsultaAgendaConta } from '../agenda/consultar-agenda-conta.js';
import type { EstadoProntidaoConta } from './estado-prontidao-conta.js';
import type { DependenciasPesquisaSubagentes } from './ferramentas-pesquisa-subagentes.js';
import type { criarOrquestradorInvestigacaoConta } from './orquestrar-investigacao-conta.js';

export function montarPesquisaSubagentesParaConta(entrada: {
  readonly contaId: string;
  readonly telefoneContratante: string;
  readonly apiKey?: string;
  readonly modeloPesquisador?: string;
  readonly orquestradorInvestigacao: ReturnType<typeof criarOrquestradorInvestigacaoConta>;
  readonly consultarEstadoConta: () => Promise<EstadoProntidaoConta>;
  readonly consultarAgendaAtendimentos: (filtro: FiltroAtendimentosAgenda) => Promise<ResultadoConsultaAgendaConta>;
  readonly consultarEmissoesConta: () => Promise<Array<{ pacienteNome: string | null; dataConsulta: string | null; estado: string }>>;
  readonly aoRegistrarDossieOperacional?: DependenciasPesquisaSubagentes['aoRegistrarDossieOperacional'];
}): DependenciasPesquisaSubagentes | undefined {
  if (!entrada.apiKey) return undefined;
  const pesquisadorDeps = entrada.orquestradorInvestigacao.construirDepsPesquisador(entrada.contaId);
  return {
    habilitarSubagentesPesquisa: true,
    apiKeyPesquisa: entrada.apiKey,
    modeloPesquisador: entrada.modeloPesquisador ?? 'gpt-6-luna',
    pesquisadorWhatsappDeps: {
      ...pesquisadorDeps,
      aoProgresso: msg => {
        entrada.orquestradorInvestigacao.registrarPassoAtivo(entrada.contaId, msg);
      }
    },
    pesquisadorAgendaDeps: {
      modelo: entrada.modeloPesquisador ?? 'gpt-6-luna',
      consultarEstadoConta: entrada.consultarEstadoConta,
      consultarAgendaAtendimentos: entrada.consultarAgendaAtendimentos,
      consultarEmissoesConta: entrada.consultarEmissoesConta
    },
    consultarPesquisaEmAndamento: () => entrada.orquestradorInvestigacao.consultarAndamentoConta(entrada.contaId),
    cancelarPesquisaEmAndamento: motivo => entrada.orquestradorInvestigacao.cancelarPesquisaAtiva(entrada.contaId, motivo),
    ...(entrada.aoRegistrarDossieOperacional ? { aoRegistrarDossieOperacional: entrada.aoRegistrarDossieOperacional } : {}),
    aoContinuarPesquisaBackground: bg => entrada.orquestradorInvestigacao.registrarPromessaOverflow({
      contaId: entrada.contaId,
      telefoneContratante: entrada.telefoneContratante,
      promptPesquisa: bg.promptPesquisa,
      promessa: bg.promessa,
      abortController: bg.abortController
    })
  };
}
