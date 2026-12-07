//! Onboarding retomável orientado por estado confirmado (seção 12).
//! Aceita qualquer ordem de conclusão e sempre indica o próximo passo real pendente.

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct EstadoOnboarding {
    pub cadastro_ok: bool,
    pub boas_vindas_enviadas: bool,
    pub certificado_validado: bool,
    pub whatsapp_conectado: bool,
    pub agenda_conectada: bool,
    pub agenda_lida: bool,
    pub profissionais_confirmados: bool,
    pub regras_iniciais_definidas: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ProximoPassoOnboarding {
    FinalizarCadastro,
    EnviarBoasVindasELinkCofre,
    AguardarCertificadoNoCofre,
    ConectarWhatsappEAgenda,
    LerAgendaInicial,
    ConfirmarProfissionaisParaEmissao,
    DefinirRegrasIniciais,
    Concluido,
}

pub fn proximo_passo_onboarding(st: &EstadoOnboarding) -> ProximoPassoOnboarding {
    if !st.cadastro_ok {
        return ProximoPassoOnboarding::FinalizarCadastro;
    }
    if !st.boas_vindas_enviadas {
        return ProximoPassoOnboarding::EnviarBoasVindasELinkCofre;
    }
    if !st.certificado_validado {
        return ProximoPassoOnboarding::AguardarCertificadoNoCofre;
    }
    if !st.whatsapp_conectado || !st.agenda_conectada {
        return ProximoPassoOnboarding::ConectarWhatsappEAgenda;
    }
    if !st.agenda_lida {
        return ProximoPassoOnboarding::LerAgendaInicial;
    }
    if !st.profissionais_confirmados {
        return ProximoPassoOnboarding::ConfirmarProfissionaisParaEmissao;
    }
    if !st.regras_iniciais_definidas {
        return ProximoPassoOnboarding::DefinirRegrasIniciais;
    }
    ProximoPassoOnboarding::Concluido
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn avanca_por_estado_confirmado_em_qualquer_ordem() {
        let mut st = EstadoOnboarding {
            cadastro_ok: true,
            boas_vindas_enviadas: true,
            // Usuário conectou agenda e WhatsApp antes de subir certificado.
            whatsapp_conectado: true,
            agenda_conectada: true,
            ..Default::default()
        };
        assert_eq!(
            proximo_passo_onboarding(&st),
            ProximoPassoOnboarding::AguardarCertificadoNoCofre
        );
        // Assim que valida certificado, pula direto para LerAgendaInicial.
        st.certificado_validado = true;
        assert_eq!(
            proximo_passo_onboarding(&st),
            ProximoPassoOnboarding::LerAgendaInicial
        );
    }
}
