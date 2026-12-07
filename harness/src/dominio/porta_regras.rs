//! Regras determinísticas da porta de entrada (webhook):
//! ignora ruído de protocolo/grupos, classifica papel pela origem (nunca por texto),
//! detecta segredo colado e mascara dados sensíveis para auditoria/logs.

use crate::dominio::tipos::{PapelRemetente, Valvula};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TipoEventoEntrada {
    MensagemTexto,
    MensagemMidia,
    PresencaDigitando,
    Grupo,
    StatusBroadcast,
    Reacao,
    Protocolo,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum DestinoEntrada {
    Ignorar,
    ReterPorValvula,
    RejeitarValvulaFechada,
    BufferChat,
    EvidenciaPlanejador,
    RenovarPresenca,
}

pub fn deve_ignorar_evento(tipo: TipoEventoEntrada, remote_jid: &str) -> bool {
    if remote_jid.ends_with("@g.us") || remote_jid == "status@broadcast" {
        return true;
    }
    matches!(
        tipo,
        TipoEventoEntrada::Grupo
            | TipoEventoEntrada::StatusBroadcast
            | TipoEventoEntrada::Reacao
            | TipoEventoEntrada::Protocolo
    )
}

pub fn decidir_destino_entrada(
    tipo: TipoEventoEntrada,
    remote_jid: &str,
    papel: PapelRemetente,
    valvula: Valvula,
) -> DestinoEntrada {
    if deve_ignorar_evento(tipo, remote_jid) {
        return DestinoEntrada::Ignorar;
    }
    match valvula {
        Valvula::Fechada => return DestinoEntrada::RejeitarValvulaFechada,
        Valvula::Retida => return DestinoEntrada::ReterPorValvula,
        Valvula::Aberta => {}
    }
    if tipo == TipoEventoEntrada::PresencaDigitando {
        return match papel {
            PapelRemetente::Assinante | PapelRemetente::Secretaria => {
                DestinoEntrada::RenovarPresenca
            }
            _ => DestinoEntrada::Ignorar,
        };
    }
    match papel {
        PapelRemetente::Assinante | PapelRemetente::Secretaria => DestinoEntrada::BufferChat,
        PapelRemetente::Paciente => DestinoEntrada::EvidenciaPlanejador,
        PapelRemetente::Desconhecido => DestinoEntrada::ReterPorValvula,
    }
}

/// Detecta padrões claros de segredo colado no chat (certificado PEM, chave privada,
/// API key ou mensagem explícita de senha de certificado/login).
pub fn contem_segredo_colado(texto: &str) -> bool {
    let lower = texto.to_lowercase();
    if lower.contains("-----begin")
        && (lower.contains("private key") || lower.contains("certificate"))
    {
        return true;
    }
    if texto.contains("sk-") || texto.contains("nvapi-") || texto.contains("eyJhbGci") {
        return true;
    }
    let marcadores_senha = [
        "senha do certificado",
        "senha do a1",
        "minha senha é",
        "minha senha e",
        "senha:",
        "password:",
    ];
    marcadores_senha.iter().any(|m| lower.contains(m))
}

pub fn mascarar_texto_sensivel(texto: &str) -> String {
    if contem_segredo_colado(texto) {
        return "[SEGREDO_REMOVIDO]".to_string();
    }
    let mut saida = String::with_capacity(texto.len());
    let mut digitos_seguidos = 0usize;
    for ch in texto.chars() {
        if ch.is_ascii_digit() {
            digitos_seguidos += 1;
            if digitos_seguidos > 4 {
                saida.push('*');
            } else {
                saida.push(ch);
            }
        } else {
            digitos_seguidos = 0;
            saida.push(ch);
        }
    }
    saida
}

pub fn calcular_atraso_digitacao_ms(texto: &str) -> u64 {
    let chars = texto.chars().count() as u64;
    (chars * 35).clamp(1_000, 3_500)
}

pub fn deve_reter_por_saude_whatsapp(falhas_consecutivas: u32) -> bool {
    falhas_consecutivas >= 3
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ignora_grupos_status_reacoes_e_protocolo() {
        assert_eq!(
            decidir_destino_entrada(
                TipoEventoEntrada::MensagemTexto,
                "120363000@g.us",
                PapelRemetente::Assinante,
                Valvula::Aberta
            ),
            DestinoEntrada::Ignorar
        );
        assert_eq!(
            decidir_destino_entrada(
                TipoEventoEntrada::Reacao,
                "5511999999999@s.whatsapp.net",
                PapelRemetente::Assinante,
                Valvula::Aberta
            ),
            DestinoEntrada::Ignorar
        );
    }

    #[test]
    fn paciente_vai_direto_como_evidencia_nunca_buffer_chat() {
        assert_eq!(
            decidir_destino_entrada(
                TipoEventoEntrada::MensagemMidia,
                "5511888888888@s.whatsapp.net",
                PapelRemetente::Paciente,
                Valvula::Aberta
            ),
            DestinoEntrada::EvidenciaPlanejador
        );
    }

    #[test]
    fn valvula_retida_grava_sem_despachar() {
        assert_eq!(
            decidir_destino_entrada(
                TipoEventoEntrada::MensagemTexto,
                "5511999999999@s.whatsapp.net",
                PapelRemetente::Assinante,
                Valvula::Retida
            ),
            DestinoEntrada::ReterPorValvula
        );
    }

    #[test]
    fn detecta_e_mascara_segredo_colado() {
        assert!(contem_segredo_colado("a senha do certificado é 123456"));
        assert!(contem_segredo_colado("-----BEGIN PRIVATE KEY-----\nabc"));
        assert!(!contem_segredo_colado("emite a nota da Maria de 350 reais"));
        assert_eq!(
            mascarar_texto_sensivel("minha senha é abc123"),
            "[SEGREDO_REMOVIDO]"
        );
    }

    #[test]
    fn atraso_digitacao_e_saude_whatsapp() {
        assert_eq!(calcular_atraso_digitacao_ms("oi"), 1_000);
        assert_eq!(calcular_atraso_digitacao_ms(&"a".repeat(200)), 3_500);
        assert!(!deve_reter_por_saude_whatsapp(2));
        assert!(deve_reter_por_saude_whatsapp(3));
    }
}
