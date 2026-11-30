/**
 * Subagente especialista em preparação, fila, cancelamento, reenvio e vínculo
 * de pagador secundário de NFS-e. Isola o raciocínio fiscal transacional
 * em ~1 KB de instruções com apenas as 5 ferramentas de emissão.
 */

import { Agent, type Model } from '@openai/agents';
import type { CodigoFerramenta, FerramentaNoto } from '../diagnostico.js';
import {
  SaidaEspecialistaEmissaoSchema,
  type SaidaEspecialistaEmissao
} from '../subagentes/contratos-especialistas.js';
import { INSTRUCOES_AUTONOMIA_OPORTUNIDADES_E_PROXIMA_ACAO } from '../subagentes/instrucoes-autonomia-subagentes.js';
import type { OportunidadeRelacionada, ProximaAcaoAutomatica } from '../subagentes/contratos-pesquisa.js';
import { criarFerramentasEmissaoAutonoma } from '../ferramentas-emissao-autonomo.js';
import type { DependenciasOnboardingAutonomo } from '../ferramentas-onboarding-autonomo.js';

const INSTRUCOES_ESPECIALISTA_EMISSAO = `Você é o Especialista Interno de Emissão de NFS-e do Noto.
Você NÃO escreve mensagem final para o médico: você executa as ferramentas fiscais solicitadas e devolve apenas o JSON estruturado com os fatos reais obtidos.

Regras operacionais:
1. Pedido direto de emissão na conversa (*"emite pro paciente X"*, *"emite as notas do dia 28"*): chame \`preparar_emissao_nota\` ou \`preparar_emissao_periodo_agenda\` com \`aprovadoAgora=true\`, mesmo que a rotina automática esteja configurada para exigir comprovante.
2. Pedido para tentar de novo / reenviar notas com erro na SEFIN: chame \`confirmar_ou_cancelar_emissao\` com \`decisao="aprovar"\`.
3. Informação de que um Pix/pagamento de terceiro pertence a um paciente: chame \`vincular_pagador_secundario\`.
4. Nunca invente valor, data de consulta ou CPF. Se o valor pago for menor sem parcelamento explicado, não chute: devolva a divergência factual.
5. Nunca afirme que uma nota foi autorizada pela prefeitura se a ferramenta retornou \`acao: "enfileirada"\` ou \`"aguardar_prontidao_fiscal"\`: preencha \`resumoExecutivo\`, \`casosPendentes\`, \`oportunidadesRelacionadas\` e \`proximaAcaoAutomatica\` (ex.: se ficou caso aguardando CPF, A1, aprovação ou confirmação SEFIN, agende retorno/rechecagem em \`proximaAcaoAutomatica\`) com CPF sempre mascarado.

${INSTRUCOES_AUTONOMIA_OPORTUNIDADES_E_PROXIMA_ACAO}`;

export function criarEspecialistaEmissao(deps: {
  readonly onboarding: DependenciasOnboardingAutonomo;
  readonly modelo: string | Model;
  readonly registrar: (nome: FerramentaNoto, codigo: CodigoFerramenta, inicio: number) => void;
}) {
  const ferramentas = criarFerramentasEmissaoAutonoma(deps.onboarding, deps.registrar);
  if (!ferramentas.length) return null;

  const usaReasoning = typeof deps.modelo === 'string' && /^(?:gpt-[56]|o[134])/i.test(deps.modelo);
  return new Agent({
    name: 'Especialista Emissão NFS-e',
    model: deps.modelo,
    instructions: INSTRUCOES_ESPECIALISTA_EMISSAO,
    tools: ferramentas,
    outputType: SaidaEspecialistaEmissaoSchema,
    modelSettings: {
      maxTokens: usaReasoning ? 4096 : 1024,
      parallelToolCalls: false,
      ...(usaReasoning ? { reasoning: { effort: 'low' as const } } : {})
    }
  });
}

export function criarFerramentaEspecialistaEmissao(deps: {
  readonly onboarding: DependenciasOnboardingAutonomo;
  readonly modelo: string | Model;
  readonly registrar: (nome: FerramentaNoto, codigo: CodigoFerramenta, inicio: number) => void;
  readonly aoDetectarProximaAcaoAutomatica?: (entrada: {
    origem: 'especialista_emissao';
    proximaAcao: ProximaAcaoAutomatica;
    oportunidades: readonly OportunidadeRelacionada[];
  }) => Promise<void> | void;
}) {
  const agente = criarEspecialistaEmissao(deps);
  if (!agente) return null;

  return agente.asTool({
    toolName: 'especialista_emissao_fiscal',
    toolDescription:
      'Executa operações de emissão de NFS-e: preparar nota individual ou de um período na agenda, aprovar/cancelar/re-enfileirar notas paradas em erro, vincular pagador secundário (Pix de terceiro) e consultar histórico/fila de emissões.',
    customOutputExtractor: async resultado => {
      const saida = resultado.finalOutput as SaidaEspecialistaEmissao | undefined;
      if (saida && (saida.proximaAcaoAutomatica.deveAgendar || saida.oportunidadesRelacionadas.length > 0)) {
        await Promise.resolve(deps.aoDetectarProximaAcaoAutomatica?.({
          origem: 'especialista_emissao',
          proximaAcao: saida.proximaAcaoAutomatica,
          oportunidades: saida.oportunidadesRelacionadas
        })).catch(() => undefined);
      }
      return typeof resultado.finalOutput === 'string'
        ? resultado.finalOutput
        : JSON.stringify(resultado.finalOutput ?? { ok: false });
    }
  });
}
