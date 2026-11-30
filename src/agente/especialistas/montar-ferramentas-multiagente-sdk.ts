/**
 * Compõe a caixa de ferramentas enxuta da arquitetura 1 + 2 do Noto no SDK
 * `@openai/agents`: o Agente Principal detém diretamente as ferramentas de
 * decisão/execução filtradas pelas Capacidades ativas e delega apenas leitura
 * profunda aos 2 subagentes navegadores (`pesquisar_contexto_whatsapp` e
 * `pesquisar_contexto_agenda`), sem intermediários LLM de onboarding/emissão.
 */

import type { Model, tool } from '@openai/agents';
import { criarFerramentaCarregarCapacidade } from '../capacidades/selecionar-capacidades.js';
import type { IdCapacidadeNoto } from '../capacidades/tipos-capacidade.js';
import type { CodigoFerramenta, FerramentaNoto } from '../diagnostico.js';
import { criarFerramentasAgendaAutonoma } from '../ferramentas-agenda-autonoma.js';
import { criarFerramentasEmissaoAutonoma } from '../ferramentas-emissao-autonomo.js';
import { criarFerramentasLinksOnboarding } from '../ferramentas-links-onboarding.js';
import type { DependenciasOnboardingAutonomo } from '../ferramentas-onboarding-autonomo.js';
import { criarFerramentasPesquisaSubagentes } from '../ferramentas-pesquisa-subagentes.js';
import { criarFerramentasPrintsUsuario } from '../ferramentas-prints-usuario.js';
import { criarFerramentasRotinaEMemoria } from '../ferramentas-rotina-e-memoria.js';

function possuiApenasMocksOnboarding(deps: DependenciasOnboardingAutonomo): boolean {
  const temFiscal = Boolean(
    deps.prepararEmissaoNota ||
    deps.prepararEmissaoPeriodoAgenda ||
    deps.confirmarOuCancelarEmissao ||
    deps.vincularPagadorSecundario ||
    deps.consultarEmissoesConta
  );
  const temPesquisa = Boolean(deps.pesquisaSubagentes?.habilitarSubagentesPesquisa);
  return !temFiscal && !temPesquisa;
}

export function montarFerramentasMultiagenteSdk(entrada: {
  readonly depsOnboarding: DependenciasOnboardingAutonomo;
  readonly modeloPadrao: string | Model;
  readonly modelosEspecialistas?: {
    readonly onboarding?: string | Model;
    readonly emissao?: string | Model;
  };
  readonly registrar: (nome: FerramentaNoto, codigo: CodigoFerramenta, inicio: number) => void;
  readonly textoMensagemAtual?: string;
  readonly semConta?: boolean;
  readonly capacidadesAtivas?: readonly IdCapacidadeNoto[];
}): ReturnType<typeof tool>[] {
  const { depsOnboarding, registrar, textoMensagemAtual, semConta } = entrada;
  const carregarCapacidade = criarFerramentaCarregarCapacidade(registrar);

  // Interessado sem conta ativa nunca recebe ferramentas de emissão, links de conta ou subagentes da clínica.
  if (semConta) {
    return [carregarCapacidade];
  }

  const ativas = new Set<IdCapacidadeNoto>(
    entrada.capacidadesAtivas ?? ['onboarding', 'fiscal', 'rotina']
  );
  const incluirSetupOnboardingCompleto = ativas.has('onboarding') || possuiApenasMocksOnboarding(depsOnboarding);
  const incluirOperacaoFiscal = ativas.has('fiscal') || ativas.has('rotina') || possuiApenasMocksOnboarding(depsOnboarding);
  const usaPesquisaSubagentes = Boolean(depsOnboarding.pesquisaSubagentes?.habilitarSubagentesPesquisa);

  const ferramentas: ReturnType<typeof tool>[] = [carregarCapacidade];

  if (incluirOperacaoFiscal && depsOnboarding.pesquisaSubagentes) {
    ferramentas.push(
      ...criarFerramentasPesquisaSubagentes(
        {
          ...depsOnboarding.pesquisaSubagentes,
          aoDetectarProximaAcaoAutomatica:
            depsOnboarding.pesquisaSubagentes.aoDetectarProximaAcaoAutomatica ??
            depsOnboarding.aoDetectarProximaAcaoSubagente
        },
        registrar
      )
    );
  }

  if (incluirOperacaoFiscal) {
    ferramentas.push(...criarFerramentasEmissaoAutonoma(depsOnboarding, registrar));
    if (!textoMensagemAtual || /\b(?:print|captura|imagem|foto|tela|conversa|perfil)\b/i.test(textoMensagemAtual)) {
      ferramentas.push(...criarFerramentasPrintsUsuario(depsOnboarding, registrar));
    }
  }

  if (incluirSetupOnboardingCompleto) {
    ferramentas.push(...criarFerramentasLinksOnboarding(depsOnboarding, registrar));
  }

  if (incluirOperacaoFiscal || incluirSetupOnboardingCompleto) {
    ferramentas.push(...criarFerramentasAgendaAutonoma(depsOnboarding, registrar));
  }

  ferramentas.push(
    ...criarFerramentasRotinaEMemoria(
      {
        buscarMemoriaConversa: depsOnboarding.buscarMemoriaConversa,
        atualizarMemoriaNucleo: depsOnboarding.atualizarMemoriaNucleo,
        origemTurno: depsOnboarding.origemTurno,
        ...(incluirOperacaoFiscal
          ? {
              atualizarCasoOperacional: depsOnboarding.atualizarCasoOperacional,
              atualizarAssuntoConversa: depsOnboarding.atualizarAssuntoConversa,
              registrarDecisaoOperacional: depsOnboarding.registrarDecisaoOperacional
            }
          : {}),
        ...(incluirSetupOnboardingCompleto
          ? {
              salvarPreferenciasEmissao: depsOnboarding.salvarPreferenciasEmissao,
              registrarAgendaFisica: depsOnboarding.registrarAgendaFisica,
              importarPacientesPdfsWhatsapp: depsOnboarding.importarPacientesPdfsWhatsapp
            }
          : {}),
        ...(incluirOperacaoFiscal && !usaPesquisaSubagentes
          ? {
              verificarComprovantesWhatsapp: depsOnboarding.verificarComprovantesWhatsapp,
              buscarDadosPacienteWhatsapp: depsOnboarding.buscarDadosPacienteWhatsapp
            }
          : {})
      },
      registrar,
      textoMensagemAtual
    )
  );

  return ferramentas;
}
