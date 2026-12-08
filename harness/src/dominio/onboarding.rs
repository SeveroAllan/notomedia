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

/// B1..B5 enviados automaticamente logo após o cadastro no app.
pub fn mensagens_boas_vindas() -> [&'static str; 5] {
    [
        "Oi, Noto aqui!",
        "A partir de hoje chega de preocupação com notas fiscais.",
        "Eu quem vou cuidar disso. Tá? Eu vejo quem precisa, emito e envio pelo seu WhatsApp… nem vão saber que fui eu.",
        "E melhor de tudo: você NÃO precisa pedir, eu faço tudo de forma proativa.",
        "Antes de te explicar como… como você se chama?",
    ]
}

/// B6..B11 enviados após o usuário informar o nome (quando não há dúvidas pendentes).
pub fn mensagens_apresentacao(nome: &str) -> [String; 6] {
    let nome_limpo = nome.trim();
    [
        format!("Prazer, {nome_limpo}"),
        "Eu sou como um funcionário em frente a um PC que emite notas da mesma forma que você hoje…".into(),
        "Eu abro sua agenda online, vejo quem mandou comprovante, e emito.".into(),
        "Se alguém pediu nota já emitida, ou se precisarem que a descrição mude para o reembolso, tudo isso eu faço.".into(),
        "Como eu disse, sem você precisar pedir.".into(),
        "É isso que estava procurando?".into(),
    ]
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

    #[test]
    fn gera_baloes_fixos_de_boas_vindas_e_apresentacao() {
        let b1_b5 = mensagens_boas_vindas();
        assert_eq!(b1_b5.len(), 5);
        assert!(b1_b5[0].contains("Noto"));

        let b6_b11 = mensagens_apresentacao("Dra. Ana");
        assert_eq!(b6_b11.len(), 6);
        assert_eq!(b6_b11[0], "Prazer, Dra. Ana");
        assert_eq!(b6_b11[5], "É isso que estava procurando?");
    }
}
