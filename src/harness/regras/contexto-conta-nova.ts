/**
 * Conta que ainda não fez nada do onboarding: cada passo pendente de verdade.
 * O cadastro fixo de homologação (tudo completo) só serve ao tester; um usuário novo parte daqui.
 */
import type { ContextoUsuario } from './contexto-usuario.js';

export const CONTEXTO_USUARIO_CONTA_NOVA: ContextoUsuario = {
  nome_exibicao: '',
  especialidade: null,
  medicos_da_conta: [],
  onboarding: { nome_ok: false, fiscal_confirmado: false, certificado_valido: false, cadastro_profissional_aprovado: false, whatsapp_conectado: false },
  liberado_para_emitir: false,
  preferencias: { solicitar_cpf_direto_paciente: false },
  perfil_fiscal: null
};
