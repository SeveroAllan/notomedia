//! Servidor HTTP (Axum): expõe `/health` e `POST /webhook/evolution`.
//! O webhook lê o corpo bruto (`Bytes`) antes de qualquer parse JSON e devolve
//! `200 OK` rápido sem processar conversa ou emissão dentro da requisição.

use std::{future::Future, pin::Pin, sync::Arc};

use axum::{
    body::Bytes,
    extract::State,
    http::{HeaderMap, StatusCode},
    routing::{get, post},
    Json, Router,
};
use serde::Deserialize;
use serde_json::{json, Value};
use subtle::ConstantTimeEq;
use uuid::Uuid;

use crate::config::ConfiguracaoDebounce;
use crate::plano_conversa::porta_webhook::{processar_webhook_com_opcoes, ResultadoWebhook};
use crate::portas::{Relogio, RepositorioConversa, RepositorioExecucao};

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EventoCadastro {
    pub medico_id: Uuid,
    pub usuario_id: Uuid,
    pub telefone: String,
    #[serde(default)]
    pub eh_novo_usuario: bool,
}

pub type CallbackCadastro = Arc<
    dyn Fn(EventoCadastro) -> Pin<Box<dyn Future<Output = Result<(), String>> + Send>>
        + Send
        + Sync,
>;

pub struct EstadoHttp<RC, RE> {
    pub repo_conversa: Arc<RC>,
    pub repo_execucao: Arc<RE>,
    pub relogio: Arc<dyn Relogio>,
    pub segredo_webhook: String,
    pub exigir_assinatura: bool,
    pub cfg_debounce: ConfiguracaoDebounce,
    pub harness_token: String,
    pub ao_cadastrar: Option<CallbackCadastro>,
}

impl<RC, RE> Clone for EstadoHttp<RC, RE> {
    fn clone(&self) -> Self {
        Self {
            repo_conversa: Arc::clone(&self.repo_conversa),
            repo_execucao: Arc::clone(&self.repo_execucao),
            relogio: Arc::clone(&self.relogio),
            segredo_webhook: self.segredo_webhook.clone(),
            exigir_assinatura: self.exigir_assinatura,
            cfg_debounce: self.cfg_debounce.clone(),
            harness_token: self.harness_token.clone(),
            ao_cadastrar: self.ao_cadastrar.as_ref().map(Arc::clone),
        }
    }
}

pub fn criar_roteador<RC, RE>(estado: EstadoHttp<RC, RE>) -> Router
where
    RC: RepositorioConversa + 'static,
    RE: RepositorioExecucao + 'static,
{
    Router::new()
        .route("/health", get(health))
        .route("/webhook/evolution", post(webhook_evolution::<RC, RE>))
        .route("/eventos/cadastro", post(evento_cadastro::<RC, RE>))
        .with_state(estado)
}

async fn health() -> Json<Value> {
    Json(json!({ "status": "ok" }))
}

pub async fn evento_cadastro<RC, RE>(
    State(st): State<EstadoHttp<RC, RE>>,
    headers: HeaderMap,
    Json(evento): Json<EventoCadastro>,
) -> (StatusCode, Json<Value>)
where
    RC: RepositorioConversa,
    RE: RepositorioExecucao,
{
    if !st.harness_token.is_empty() {
        let recebido = headers
            .get("x-harness-token")
            .and_then(|v| v.to_str().ok())
            .unwrap_or("");
        let ok = recebido.len() == st.harness_token.len()
            && bool::from(recebido.as_bytes().ct_eq(st.harness_token.as_bytes()));
        if !ok {
            return (StatusCode::UNAUTHORIZED, Json(json!({ "ok": false })));
        }
    }
    if let Some(cb) = &st.ao_cadastrar {
        if let Err(err) = cb(evento).await {
            return (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(json!({ "ok": false, "detalhe": err })),
            );
        }
    }
    (StatusCode::OK, Json(json!({ "ok": true })))
}

pub async fn webhook_evolution<RC, RE>(
    State(st): State<EstadoHttp<RC, RE>>,
    headers: HeaderMap,
    body: Bytes,
) -> (StatusCode, Json<Value>)
where
    RC: RepositorioConversa,
    RE: RepositorioExecucao,
{
    let assinatura = headers
        .get("x-hub-signature-256")
        .or_else(|| headers.get("x-evolution-signature"))
        .and_then(|v| v.to_str().ok());

    match processar_webhook_com_opcoes(
        &body,
        assinatura,
        &st.segredo_webhook,
        st.exigir_assinatura,
        st.repo_conversa.as_ref(),
        st.repo_execucao.as_ref(),
        st.relogio.as_ref(),
        &st.cfg_debounce,
    )
    .await
    {
        Ok(ResultadoWebhook::NaoAutorizado) => {
            (StatusCode::UNAUTHORIZED, Json(json!({ "ok": false })))
        }
        Ok(ResultadoWebhook::JsonInvalido) => {
            (StatusCode::BAD_REQUEST, Json(json!({ "ok": false })))
        }
        Ok(res) => (StatusCode::OK, Json(json!({ "ok": true, "desfecho": format!("{res:?}") }))),
        Err(_) => (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(json!({ "ok": false })),
        ),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::dominio::tipos::Valvula;
    use crate::infra::memoria::RepositorioMemoria;
    use crate::portas::{RegistroInstancia, RelogioSistema};
    use hmac::{Hmac, Mac};
    use sha2::Sha256;
    use uuid::Uuid;

    #[tokio::test]
    async fn endpoint_webhook_autentica_em_tempo_constante_e_retorna_200() {
        let repo = Arc::new(RepositorioMemoria::default());
        repo.registrar_instancia(
            "noto-1",
            RegistroInstancia {
                instancia_id: Uuid::new_v4(),
                assinante_id: Uuid::new_v4(),
                valvula: Valvula::Aberta,
                numero_assinante: "5511999990000".into(),
                numeros_secretaria: vec![],
            },
        );
        let st = EstadoHttp {
            repo_conversa: Arc::clone(&repo),
            repo_execucao: repo,
            relogio: Arc::new(RelogioSistema),
            segredo_webhook: "segredo-123".into(),
            exigir_assinatura: true,
            cfg_debounce: ConfiguracaoDebounce::default(),
            harness_token: "token-harness".into(),
            ao_cadastrar: None,
        };

        let corpo = Bytes::from_static(
            br#"{"instance":"noto-1","event":"messages.upsert","msg_id":"m1","remote_jid":"5511999990000@s.whatsapp.net","text":"oi"}"#,
        );
        let (status_sem_sig, _) = webhook_evolution(State(st.clone()), HeaderMap::new(), corpo.clone()).await;
        assert_eq!(status_sem_sig, StatusCode::UNAUTHORIZED);

        let mut mac = Hmac::<Sha256>::new_from_slice(b"segredo-123").unwrap();
        mac.update(&corpo);
        let sig = format!("sha256={}", hex::encode(mac.finalize().into_bytes()));
        let mut headers = HeaderMap::new();
        headers.insert("x-hub-signature-256", sig.parse().unwrap());

        let (status_ok, _) = webhook_evolution(State(st.clone()), headers, corpo).await;
        assert_eq!(status_ok, StatusCode::OK);

        let evento = EventoCadastro {
            medico_id: Uuid::new_v4(),
            usuario_id: Uuid::new_v4(),
            telefone: "5511999990000".into(),
            eh_novo_usuario: true,
        };
        let (st_nao_auth, _) = evento_cadastro(State(st.clone()), HeaderMap::new(), Json(evento.clone())).await;
        assert_eq!(st_nao_auth, StatusCode::UNAUTHORIZED);

        let mut h_ev = HeaderMap::new();
        h_ev.insert("x-harness-token", "token-harness".parse().unwrap());
        let (st_ev_ok, _) = evento_cadastro(State(st), h_ev, Json(evento)).await;
        assert_eq!(st_ev_ok, StatusCode::OK);
    }
}
