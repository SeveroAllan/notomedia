/**
 * Composição das ferramentas autônomas do agente Noto no WhatsApp:
 * une os módulos especializados de links/diagnóstico de onboarding,
 * rotina/memória e emissão fiscal autônoma sem concentrar regras no mesmo arquivo.
 */

import type { tool } from '@openai/agents';
import type { CodigoFerramenta, FerramentaNoto } from './diagnostico.js';
import {
  criarFerramentasLinksOnboarding,
  type DependenciasLinksOnboarding
} from './ferramentas-links-onboarding.js';
import {
  criarFerramentasRotinaEMemoria,
  type DependenciasRotinaEMemoria
} from './ferramentas-rotina-e-memoria.js';
import {
  criarFerramentasEmissaoAutonoma,
  type DependenciasEmissaoAutonoma
} from './ferramentas-emissao-autonomo.js';
import {
  criarFerramentasPesquisaSubagentes,
  type DependenciasPesquisaSubagentes
} from './ferramentas-pesquisa-subagentes.js';
import {
  criarFerramentasAgendaAutonoma,
  type DependenciasAgendaAutonoma
} from './ferramentas-agenda-autonoma.js';
import {
  criarFerramentasPrintsUsuario,
  type DependenciasPrintsUsuario
} from './ferramentas-prints-usuario.js';
import type { OportunidadeRelacionada, ProximaAcaoAutomatica } from './subagentes/contratos-pesquisa.js';
import { instrumentar } from './harness-eventos.js';

export interface DependenciasOnboardingAutonomo
  extends DependenciasLinksOnboarding,
    DependenciasRotinaEMemoria,
    DependenciasEmissaoAutonoma,
    DependenciasAgendaAutonoma,
    DependenciasPrintsUsuario {
  pesquisaSubagentes?: DependenciasPesquisaSubagentes;
  aoDetectarProximaAcaoSubagente?: (entrada: {
    origem: string;
    proximaAcao: ProximaAcaoAutomatica;
    oportunidades: readonly OportunidadeRelacionada[];
  }) => Promise<void> | void;
}

const criarFerramentasOnboardingImpl = instrumentar(
  'tools-onboarding',
  function criarFerramentasOnboardingBase(
    deps: DependenciasOnboardingAutonomo,
    registrar: (nome: FerramentaNoto, codigo: CodigoFerramenta, inicio: number) => void,
    textoMensagemAtual?: string
  ): ReturnType<typeof tool>[] {
    const usaPesquisaSubagentes = Boolean(deps.pesquisaSubagentes);
    const depsRotina = usaPesquisaSubagentes
      ? {
          ...deps,
          // Força o Orquestrador a delegar leitura profunda de WhatsApp/comprovantes para `pesquisar_contexto_whatsapp`,
          // evitando que use a ferramenta legada rasa com resumo estático fora da IA.
          verificarComprovantesWhatsapp: undefined,
          buscarDadosPacienteWhatsapp: undefined
        }
      : deps;

    return [
      ...criarFerramentasLinksOnboarding(deps, registrar),
      ...criarFerramentasRotinaEMemoria(depsRotina, registrar, textoMensagemAtual),
      ...criarFerramentasEmissaoAutonoma(deps, registrar),
      ...criarFerramentasPrintsUsuario(deps, registrar),
      ...criarFerramentasAgendaAutonoma(deps, registrar),
      ...(deps.pesquisaSubagentes
        ? criarFerramentasPesquisaSubagentes(
            {
              ...deps.pesquisaSubagentes,
              aoDetectarProximaAcaoAutomatica: deps.pesquisaSubagentes.aoDetectarProximaAcaoAutomatica ?? deps.aoDetectarProximaAcaoSubagente
            },
            registrar
          )
        : [])
    ];
  },
  { tipo: 'ferramenta' }
);

export function criarFerramentasOnboardingAutonomo(
  deps: DependenciasOnboardingAutonomo,
  registrar: (nome: FerramentaNoto, codigo: CodigoFerramenta, inicio: number) => void,
  textoMensagemAtual?: string
): ReturnType<typeof tool>[] {
  return criarFerramentasOnboardingImpl(deps, registrar, textoMensagemAtual);
}
