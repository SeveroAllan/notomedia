//! Motor de Proatividade (Instinct: Proactivity):
//! - Checagem rápida e barata no horário/evento antes de acionar IA.
//! - Padrão é ficar quieto quando não há novidade.
//! - Respeita janela de silêncio para nunca ser inconveniente ou repetir avisos.

use async_trait::async_trait;
use chrono::{DateTime, Duration, Utc};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use uuid::Uuid;

use crate::dominio::tipos::{AcaoFiscal, TipoResultado, Urgencia};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TarefaAgendada {
    pub id: Uuid,
    pub assinante_id: Uuid,
    pub tipo: String,
    pub regras: Value,
    pub estado_entrega: Value,
    pub proxima_checagem_em: DateTime<Utc>,
    pub ultimo_aviso_em: Option<DateTime<Utc>>,
    pub ativo: bool,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum DecisaoProativa {
    FicarQuieto {
        motivo: String,
        proxima_checagem: DateTime<Utc>,
    },
    ExecutarNosBastidores {
        acao: AcaoFiscal,
        payload: Value,
        proxima_checagem: DateTime<Utc>,
    },
    AvisarOuPerguntar {
        tipo: TipoResultado,
        urgencia: Urgencia,
        fatos: Value,
        proxima_checagem: DateTime<Utc>,
    },
}

#[async_trait]
pub trait ChecadorProativo: Send + Sync {
    async fn checar_rapido(
        &self,
        tarefa: &TarefaAgendada,
        agora: DateTime<Utc>,
    ) -> Result<DecisaoProativa, String>;
}

#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct DecisaoProativaIa {
    pub objetivo_proximo: String,
    pub proxima_checagem_em: DateTime<Utc>,
    pub acao: String, // "ficar_quieto" | "executar_nos_bastidores" | "avisar_ou_perguntar"
    pub motivo: String,
    #[serde(default)]
    pub urgencia: Option<String>,
    #[serde(default)]
    pub mensagem_sugerida: Option<String>,
    #[serde(default)]
    pub payload_ordem: Option<Value>,
}

#[async_trait]
pub trait AvaliadorProativoIa: Send + Sync {
    async fn avaliar_proatividade(
        &self,
        tarefa: &TarefaAgendada,
        fatos_atuais: &Value,
        agora: DateTime<Utc>,
    ) -> Result<DecisaoProativaIa, String>;
}

/// Converte a decisão da IA aplicando limites seguros de despertar (15 min a 7 dias).
pub fn converter_decisao_ia(
    decisao_ia: DecisaoProativaIa,
    agora: DateTime<Utc>,
) -> DecisaoProativa {
    let min_despertar = agora + Duration::minutes(15);
    let max_despertar = agora + Duration::days(7);
    let proxima_checagem = decisao_ia
        .proxima_checagem_em
        .max(min_despertar)
        .min(max_despertar);

    match decisao_ia.acao.as_str() {
        "executar_nos_bastidores" => {
            let mut payload = decisao_ia.payload_ordem.unwrap_or_else(|| json!({}));
            if let Some(obj) = payload.as_object_mut() {
                obj.insert("modo_agente".into(), json!(true));
                obj.entry("objetivo").or_insert_with(|| json!(decisao_ia.objetivo_proximo));
            }
            DecisaoProativa::ExecutarNosBastidores {
                acao: AcaoFiscal::Preparar,
                payload,
                proxima_checagem,
            }
        }
        "avisar_ou_perguntar" => {
            let urgencia = match decisao_ia.urgencia.as_deref() {
                Some("alta") => Urgencia::Alta,
                Some("normal") => Urgencia::Normal,
                _ => Urgencia::Baixa,
            };
            DecisaoProativa::AvisarOuPerguntar {
                tipo: TipoResultado::Pergunta,
                urgencia,
                fatos: json!({
                    "motivo": decisao_ia.motivo,
                    "objetivo_proximo": decisao_ia.objetivo_proximo,
                    "mensagem_sugerida": decisao_ia.mensagem_sugerida,
                }),
                proxima_checagem,
            }
        }
        _ => DecisaoProativa::FicarQuieto {
            motivo: decisao_ia.motivo,
            proxima_checagem,
        },
    }
}

/// Garante que o agente não repita avisos dentro da janela de silêncio configurada.
pub fn dentro_da_janela_silencio(
    ultimo_aviso_em: Option<DateTime<Utc>>,
    agora: DateTime<Utc>,
    janela_horas: i64,
) -> bool {
    match ultimo_aviso_em {
        Some(ultimo) => agora < ultimo + Duration::hours(janela_horas.max(1)),
        None => false,
    }
}

/// Avalia a decisão da checagem rápida aplicando a trava de silêncio para avisos repetidos.
pub fn aplicar_regra_silencio(
    tarefa: &TarefaAgendada,
    decisao: DecisaoProativa,
    agora: DateTime<Utc>,
) -> DecisaoProativa {
    let janela_horas = tarefa
        .regras
        .get("janela_silencio_horas")
        .and_then(|v| v.as_i64())
        .unwrap_or(12);

    match decisao {
        DecisaoProativa::AvisarOuPerguntar { proxima_checagem, .. }
            if dentro_da_janela_silencio(tarefa.ultimo_aviso_em, agora, janela_horas) =>
        {
            DecisaoProativa::FicarQuieto {
                motivo: "janela_silencio_ativa".into(),
                proxima_checagem,
            }
        }
        outro => outro,
    }
}

/// Checagem pura para acompanhamento de onboarding a partir do retorno de `onboarding_status`.
pub fn avaliar_onboarding_rapido(
    status_json: &Value,
    agora: DateTime<Utc>,
) -> DecisaoProativa {
    let passos = status_json.pointer("/status/passos");
    let cert_ok = passos
        .and_then(|p| p.get("passo3CertificadoValido"))
        .and_then(|v| v.as_bool())
        .unwrap_or(false);
    let fiscal_ok = passos
        .and_then(|p| p.get("passo5FiscalConfirmado"))
        .and_then(|v| v.as_bool())
        .unwrap_or(false);

    if cert_ok && fiscal_ok {
        return DecisaoProativa::FicarQuieto {
            motivo: "onboarding_concluido".into(),
            proxima_checagem: agora + Duration::hours(24),
        };
    }

    if cert_ok && !fiscal_ok {
        return DecisaoProativa::ExecutarNosBastidores {
            acao: AcaoFiscal::Preparar,
            payload: json!({
                "modo_agente": true,
                "objetivo": "Certificado A1 já está salvo. Buscar referência fiscal no ADN e preparar confirmação se estiver pendente."
            }),
            proxima_checagem: agora + Duration::hours(6),
        };
    }

    DecisaoProativa::AvisarOuPerguntar {
        tipo: TipoResultado::Pergunta,
        urgencia: Urgencia::Baixa,
        fatos: json!({
            "motivo": "onboarding_pendente_certificado",
            "mensagem_sugerida": "Quando tiver um minutinho, posso te mandar um link novo para enviar seu certificado A1 e deixar tudo pronto."
        }),
        proxima_checagem: agora + Duration::hours(12),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tarefa_base(ultimo_aviso_em: Option<DateTime<Utc>>) -> TarefaAgendada {
        TarefaAgendada {
            id: Uuid::new_v4(),
            assinante_id: Uuid::new_v4(),
            tipo: "acompanhar_onboarding".into(),
            regras: json!({ "janela_silencio_horas": 12 }),
            estado_entrega: json!({}),
            proxima_checagem_em: Utc::now(),
            ultimo_aviso_em,
            ativo: true,
        }
    }

    #[test]
    fn fica_quieto_quando_onboarding_ja_esta_concluido() {
        let agora = Utc::now();
        let status = json!({
            "status": {
                "passos": {
                    "passo3CertificadoValido": true,
                    "passo5FiscalConfirmado": true
                }
            }
        });
        let d = avaliar_onboarding_rapido(&status, agora);
        assert!(matches!(d, DecisaoProativa::FicarQuieto { .. }));
    }

    #[test]
    fn evita_incomodar_dentro_da_janela_de_silencio() {
        let agora = Utc::now();
        let tarefa = tarefa_base(Some(agora - Duration::hours(2)));
        let decisao = DecisaoProativa::AvisarOuPerguntar {
            tipo: TipoResultado::Pergunta,
            urgencia: Urgencia::Baixa,
            fatos: json!({ "motivo": "lembrete" }),
            proxima_checagem: agora + Duration::hours(12),
        };
        let final_decisao = aplicar_regra_silencio(&tarefa, decisao, agora);
        assert!(matches!(
            final_decisao,
            DecisaoProativa::FicarQuieto { ref motivo, .. } if motivo == "janela_silencio_ativa"
        ));
    }

    #[test]
    fn resolve_nos_bastidores_quando_certificado_ja_foi_enviado_e_falta_fiscal() {
        let agora = Utc::now();
        let status = json!({
            "status": {
                "passos": {
                    "passo3CertificadoValido": true,
                    "passo5FiscalConfirmado": false
                }
            }
        });
        let d = avaliar_onboarding_rapido(&status, agora);
        assert!(matches!(
            d,
            DecisaoProativa::ExecutarNosBastidores { acao: AcaoFiscal::Preparar, .. }
        ));
    }

    #[test]
    fn ia_escolhe_despertar_com_trava_de_intervalo_seguro() {
        let agora = Utc::now();
        let ia_cedo_demais = DecisaoProativaIa {
            objetivo_proximo: "Conferir agenda após expediente".into(),
            proxima_checagem_em: agora + Duration::seconds(10),
            acao: "ficar_quieto".into(),
            motivo: "Sem novidade agora".into(),
            urgencia: None,
            mensagem_sugerida: None,
            payload_ordem: None,
        };
        match converter_decisao_ia(ia_cedo_demais, agora) {
            DecisaoProativa::FicarQuieto { proxima_checagem, .. } => {
                assert!(proxima_checagem >= agora + Duration::minutes(15));
            }
            other => panic!("esperava FicarQuieto, veio {other:?}"),
        }
    }
}
