//! Matriz determinística de autoridade e confiança progressiva.
//! Aplicada em CÓDIGO antes de qualquer efeito externo, nunca apenas no prompt.

use serde::{Deserialize, Serialize};

use crate::dominio::tipos::{AcaoFiscal, PapelRemetente};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum DecisaoAutoridade {
    Autonomo,
    AvisarDepois,
    PedirAval,
    Proibido,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ContextoAutoridade {
    pub acao: AcaoFiscal,
    pub origem: PapelRemetente,
    pub emissoes_confirmadas_sem_correcao: u32,
    pub limite_emissoes_autonomia: u32,
    pub caso_novo_ou_ambiguo: bool,
    pub possui_regra_permanente_correspondente: bool,
}

pub fn avaliar_autoridade(ctx: &ContextoAutoridade) -> DecisaoAutoridade {
    // Paciente nunca recebe texto livre do agente e nunca comanda ações fiscais.
    if ctx.acao == AcaoFiscal::EnviarTextoLivrePaciente {
        return DecisaoAutoridade::Proibido;
    }
    if matches!(
        ctx.origem,
        PapelRemetente::Paciente | PapelRemetente::Desconhecido
    ) {
        return DecisaoAutoridade::Proibido;
    }

    match ctx.acao {
        AcaoFiscal::Ler | AcaoFiscal::Preparar | AcaoFiscal::Consultar | AcaoFiscal::Reenviar => {
            DecisaoAutoridade::Autonomo
        }
        AcaoFiscal::Exportar => DecisaoAutoridade::AvisarDepois,
        AcaoFiscal::Cancelar => DecisaoAutoridade::PedirAval,
        AcaoFiscal::Emitir => {
            if ctx.possui_regra_permanente_correspondente && !ctx.caso_novo_ou_ambiguo {
                return DecisaoAutoridade::Autonomo;
            }
            if ctx.caso_novo_ou_ambiguo {
                return DecisaoAutoridade::PedirAval;
            }
            if ctx.emissoes_confirmadas_sem_correcao >= ctx.limite_emissoes_autonomia {
                DecisaoAutoridade::Autonomo
            } else {
                DecisaoAutoridade::PedirAval
            }
        }
        AcaoFiscal::EnviarTextoLivrePaciente => DecisaoAutoridade::Proibido,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ctx_base(acao: AcaoFiscal) -> ContextoAutoridade {
        ContextoAutoridade {
            acao,
            origem: PapelRemetente::Assinante,
            emissoes_confirmadas_sem_correcao: 0,
            limite_emissoes_autonomia: 3,
            caso_novo_ou_ambiguo: false,
            possui_regra_permanente_correspondente: false,
        }
    }

    #[test]
    fn emitir_pede_aval_ate_3_confirmadas_depois_fica_autonomo() {
        let mut ctx = ctx_base(AcaoFiscal::Emitir);
        ctx.emissoes_confirmadas_sem_correcao = 2;
        assert_eq!(avaliar_autoridade(&ctx), DecisaoAutoridade::PedirAval);

        ctx.emissoes_confirmadas_sem_correcao = 3;
        assert_eq!(avaliar_autoridade(&ctx), DecisaoAutoridade::Autonomo);
    }

    #[test]
    fn caso_ambiguo_e_cancelamento_sempre_pedem_aval() {
        let mut emitir_ambiguo = ctx_base(AcaoFiscal::Emitir);
        emitir_ambiguo.emissoes_confirmadas_sem_correcao = 10;
        emitir_ambiguo.caso_novo_ou_ambiguo = true;
        assert_eq!(
            avaliar_autoridade(&emitir_ambiguo),
            DecisaoAutoridade::PedirAval
        );

        let cancelar = ctx_base(AcaoFiscal::Cancelar);
        assert_eq!(avaliar_autoridade(&cancelar), DecisaoAutoridade::PedirAval);
    }

    #[test]
    fn texto_livre_para_paciente_e_origem_paciente_sao_proibidos() {
        assert_eq!(
            avaliar_autoridade(&ctx_base(AcaoFiscal::EnviarTextoLivrePaciente)),
            DecisaoAutoridade::Proibido
        );
        let mut de_paciente = ctx_base(AcaoFiscal::Emitir);
        de_paciente.origem = PapelRemetente::Paciente;
        assert_eq!(avaliar_autoridade(&de_paciente), DecisaoAutoridade::Proibido);
    }

    #[test]
    fn regra_permanente_libera_emissao_sem_ambiguo() {
        let mut ctx = ctx_base(AcaoFiscal::Emitir);
        ctx.emissoes_confirmadas_sem_correcao = 0;
        ctx.possui_regra_permanente_correspondente = true;
        assert_eq!(avaliar_autoridade(&ctx), DecisaoAutoridade::Autonomo);
    }
}
