/**
 * Subagente especialista em onboarding e configuração da rotina do consultório.
 * Encapsula em ~1,2 KB de prompt focado apenas as ferramentas de agenda,
 * profissionais, Certificado A1, ADN e preferências de emissão.
 */

import { Agent, type Model } from '@openai/agents';
import type { CodigoFerramenta, FerramentaNoto } from '../diagnostico.js';
import {
  SaidaEspecialistaOnboardingSchema,
  type SaidaEspecialistaOnboarding
} from '../subagentes/contratos-especialistas.js';
import { INSTRUCOES_AUTONOMIA_OPORTUNIDADES_E_PROXIMA_ACAO } from '../subagentes/instrucoes-autonomia-subagentes.js';
import type { OportunidadeRelacionada, ProximaAcaoAutomatica } from '../subagentes/contratos-pesquisa.js';
import { criarFerramentasLinksOnboarding } from '../ferramentas-links-onboarding.js';
import type { DependenciasOnboardingAutonomo } from '../ferramentas-onboarding-autonomo.js';
import { criarFerramentasRotinaEMemoria } from '../ferramentas-rotina-e-memoria.js';

const INSTRUCOES_ESPECIALISTA_ONBOARDING = `Você é o Especialista Interno de Onboarding e Rotina do Noto.
Você NÃO fala diretamente com o usuário final: você executa as ferramentas certas e devolve o JSON estruturado estritamente factual para a Secretária Orquestradora.

Regras operacionais:
1. Antes de afirmar o que falta na conta, consulte \`consultar_estado_onboarding_conta\` se ainda não souber o estado atual neste turno.
2. Quando o usuário citar o nome de uma agenda digital (TribeMD, Amplimed, iClinic, GestãoDS, Feegow, Doctoralia, etc.) para conectar ou reenviar acesso, chame \`preparar_link_agenda_inteligente\` (nunca \`enviar_link_cadastro_profissionais\` para nome de agenda).
3. Se o usuário disser que não usa agenda digital (usa papel, caderno ou só WhatsApp), chame \`registrar_agenda_fisica\`; se ainda faltarem médicos na conta e já tiver \`enviar_link_cadastro_profissionais\`, envie na sequência.
4. Para profissionais ou Certificado A1, nunca reenvie link de item já concluído salvo pedido explícito (\`adicionarOuEditar=true\` ou \`substituirExistente=true\`). Se já existir A1 válido e faltarem dados fiscais, tente \`reconsultar_dados_fiscais_certificado\` antes de pedir XML.
5. Preferências naturais: *"depois do comprovante"* / *"após pagamento"* = \`emitirApenasComComprovante: true\`; *"depois da consulta"* = \`emitirApenasComComprovante: false\`. Ao salvar uma preferência (ex.: CPF *"pergunta pra mim"*), passe \`null\` nos demais campos para não sobrescrever combinados anteriores.
6. Resposta de retorno: devolva JSON estruturado com \`ok\`, \`resumoExecutivo\` (ferramenta executada, \`linkEnviado\`, \`url\` exata se gerada, estado das preferências), \`pendenciasRestantes\`, \`oportunidadesRelacionadas\` e \`proximaAcaoAutomatica\` (ex.: se enviou link de agenda/profissional/A1 ou ficou pendência, proponha rechecagem periódica silenciosa). Nunca crie texto conversacional nem use [[RESULTADO_ACAO]].

${INSTRUCOES_AUTONOMIA_OPORTUNIDADES_E_PROXIMA_ACAO}`;

export function criarEspecialistaOnboarding(deps: {
  readonly onboarding: DependenciasOnboardingAutonomo;
  readonly modelo: string | Model;
  readonly registrar: (nome: FerramentaNoto, codigo: CodigoFerramenta, inicio: number) => void;
  readonly textoMensagemAtual?: string;
}) {
  const ferramentas = [
    ...criarFerramentasLinksOnboarding(deps.onboarding, deps.registrar),
    ...criarFerramentasRotinaEMemoria(
      {
        salvarPreferenciasEmissao: deps.onboarding.salvarPreferenciasEmissao,
        registrarAgendaFisica: deps.onboarding.registrarAgendaFisica,
        importarPacientesPdfsWhatsapp: deps.onboarding.importarPacientesPdfsWhatsapp,
        ...(!deps.onboarding.pesquisaSubagentes?.habilitarSubagentesPesquisa && deps.onboarding.consultarAgendaAtendimentos
          ? { consultarAgendaAtendimentos: deps.onboarding.consultarAgendaAtendimentos }
          : {})
      },
      deps.registrar,
      deps.textoMensagemAtual
    )
  ];

  if (!ferramentas.length) return null;

  const usaReasoning = typeof deps.modelo === 'string' && /^(?:gpt-[56]|o[134])/i.test(deps.modelo);
  return new Agent({
    name: 'Especialista Onboarding e Rotina',
    model: deps.modelo,
    instructions: INSTRUCOES_ESPECIALISTA_ONBOARDING,
    tools: ferramentas,
    outputType: SaidaEspecialistaOnboardingSchema,
    modelSettings: {
      maxTokens: usaReasoning ? 4096 : 1024,
      parallelToolCalls: false,
      ...(usaReasoning ? { reasoning: { effort: 'low' as const } } : {})
    }
  });
}

export function criarFerramentaEspecialistaOnboarding(deps: {
  readonly onboarding: DependenciasOnboardingAutonomo;
  readonly modelo: string | Model;
  readonly registrar: (nome: FerramentaNoto, codigo: CodigoFerramenta, inicio: number) => void;
  readonly textoMensagemAtual?: string;
  readonly aoDetectarProximaAcaoAutomatica?: (entrada: {
    origem: 'especialista_onboarding';
    proximaAcao: ProximaAcaoAutomatica;
    oportunidades: readonly OportunidadeRelacionada[];
  }) => Promise<void> | void;
}) {
  const agente = criarEspecialistaOnboarding(deps);
  if (!agente) return null;

  return agente.asTool({
    toolName: 'especialista_onboarding_e_rotina',
    toolDescription:
      'Executa etapas de onboarding e rotina da conta: consultar estado de prontidão, conectar agenda digital ou registrar agenda física, cadastrar profissionais, enviar/reconsultar Certificado A1, importar pacientes de PDFs do WhatsApp e salvar preferências de emissão.',
    customOutputExtractor: async resultado => {
      const saida = resultado.finalOutput as SaidaEspecialistaOnboarding | undefined;
      if (saida && (saida.proximaAcaoAutomatica.deveAgendar || saida.oportunidadesRelacionadas.length > 0)) {
        await Promise.resolve(deps.aoDetectarProximaAcaoAutomatica?.({
          origem: 'especialista_onboarding',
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
