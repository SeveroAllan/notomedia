//! Cliente HTTP para Evolution API (`CanalWhatsapp`):
//! marca mensagens como lidas, envia presença "digitando" com atraso natural
//! proporcional ao tamanho da mensagem e dispara bolhas de texto.

use std::time::Duration;

use async_trait::async_trait;
use reqwest::{redirect::Policy, Client};
use serde_json::json;
use sqlx::{PgPool, Row};
use uuid::Uuid;

use crate::dominio::porta_regras::calcular_atraso_digitacao_ms;
use crate::plano_conversa::modelos::CanalWhatsapp;

#[derive(Clone)]
pub struct EvolutionClient {
    http: Client,
    base_url: String,
    api_key: String,
    pool: PgPool,
}

impl EvolutionClient {
    pub fn novo(base_url: impl Into<String>, api_key: impl Into<String>, pool: PgPool) -> Self {
        let http = Client::builder()
            .redirect(Policy::none())
            .timeout(Duration::from_secs(15))
            .build()
            .expect("falha ao construir cliente HTTP Evolution");
        Self {
            http,
            base_url: base_url.into().trim_end_matches('/').to_string(),
            api_key: api_key.into(),
            pool,
        }
    }

    async fn resolver_destino(&self, assinante_id: Uuid) -> Result<(String, String), String> {
        let row = sqlx::query(
            "SELECT instancia_nome, numero_assinante FROM instancias_whatsapp WHERE assinante_id = $1 LIMIT 1",
        )
        .bind(assinante_id)
        .fetch_optional(&self.pool)
        .await
        .map_err(|e| format!("erro ao consultar instância: {e}"))?
        .ok_or_else(|| format!("instância WhatsApp não encontrada para assinante {assinante_id}"))?;

        Ok((row.get("instancia_nome"), row.get("numero_assinante")))
    }
}

#[async_trait]
impl CanalWhatsapp for EvolutionClient {
    async fn marcar_lida(&self, assinante_id: Uuid, msg_ids: &[String]) -> Result<(), String> {
        if msg_ids.is_empty() {
            return Ok(());
        }
        let (instancia, numero) = self.resolver_destino(assinante_id).await?;
        let url = format!("{}/chat/markMessageAsRead/{instancia}", self.base_url);
        let leituras: Vec<_> = msg_ids
            .iter()
            .map(|id| json!({ "remoteJid": format!("{numero}@s.whatsapp.net"), "id": id, "fromMe": false }))
            .collect();
        let resp = self
            .http
            .post(url)
            .header("apikey", &self.api_key)
            .json(&json!({ "readMessages": leituras }))
            .send()
            .await
            .map_err(|e| format!("falha ao marcar lida: {e}"))?;
        if !resp.status().is_success() {
            return Err(format!("Evolution markMessageAsRead retornou {}", resp.status()));
        }
        Ok(())
    }

    async fn enviar_digitando(&self, assinante_id: Uuid) -> Result<(), String> {
        let (instancia, numero) = self.resolver_destino(assinante_id).await?;
        let url = format!("{}/chat/sendPresence/{instancia}", self.base_url);
        let resp = self
            .http
            .post(url)
            .header("apikey", &self.api_key)
            .json(&json!({
                "number": numero,
                "presence": "composing",
                "delay": 1200
            }))
            .send()
            .await
            .map_err(|e| format!("falha ao enviar digitando: {e}"))?;
        if !resp.status().is_success() {
            return Err(format!("Evolution sendPresence retornou {}", resp.status()));
        }
        Ok(())
    }

    async fn enviar_bolha(&self, assinante_id: Uuid, texto: &str) -> Result<(), String> {
        let atraso = calcular_atraso_digitacao_ms(texto);
        tokio::time::sleep(Duration::from_millis(atraso)).await;

        let (instancia, numero) = self.resolver_destino(assinante_id).await?;
        let url = format!("{}/message/sendText/{instancia}", self.base_url);
        let resp = self
            .http
            .post(url)
            .header("apikey", &self.api_key)
            .json(&json!({
                "number": numero,
                "text": texto
            }))
            .send()
            .await
            .map_err(|e| format!("falha ao enviar texto: {e}"))?;
        if !resp.status().is_success() {
            return Err(format!("Evolution sendText retornou {}", resp.status()));
        }
        Ok(())
    }
}
