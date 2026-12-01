/**
 * Porta de LEITURA do estado real de onboarding (conta, profissionais, certificado, agenda).
 * O harness só consulta; quem executa cada passo é o código por trás da porta.
 * O adaptador abaixo é de homologação: conta em memória + cadastro fixo de teste, sem dado fiscal real.
 * Contrato espelha EstadoProntidaoConta de src/agente/estado-prontidao-conta.ts (fix/noto-reset-homolog-conta-candidata).
 */
import type { PortaContaHarness } from './porta-conta-harness.js';
import type { ContextoUsuario } from '../regras/contexto-usuario.js';
import type { ProfissionalOnboarding } from '../regras/etapas-onboarding.js';

export interface EstadoOnboardingConta {
  readonly contaContratanteExiste: boolean | 'desconhecido';
  readonly profissionais: readonly ProfissionalOnboarding[];
  readonly agendaConectada: boolean | 'desconhecido';
}

export interface PortaEstadoOnboarding {
  consultar(p: { remetente: string }): Promise<EstadoOnboardingConta>;
}

export function criarEstadoOnboardingHomologacao(deps: { conta: PortaContaHarness; contexto: () => ContextoUsuario }): PortaEstadoOnboarding {
  return {
    async consultar({ remetente }) {
      const c = deps.contexto();
      return {
        contaContratanteExiste: (await deps.conta.buscarPorTelefone(remetente).catch(() => null)) !== null,
        profissionais: c.medicos_da_conta.map(m => ({ nome: m.nome, certificadoValido: m.certificado_valido, dadosFiscaisConfirmados: c.perfil_fiscal?.confirmado_pelo_medico ?? false })),
        agendaConectada: 'desconhecido'
      };
    }
  };
}
