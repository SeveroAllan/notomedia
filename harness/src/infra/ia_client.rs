//! Cliente único de IA (OpenAI / NVIDIA compatível com `/chat/completions`):
//! implementa `ModeloCompreensao`, `ModeloChat` e `ValidadorModeloLeve` com prefixo
//! estático de prompt para cache e saída JSON validada.

use std::time::Duration;

use async_trait::async_trait;
use reqwest::{redirect::Policy, Client};
use serde::Deserialize;
use serde_json::json;

use crate::dominio::tipos::{Compreensao, Resposta};
use crate::dominio::validador_resposta::ViolacaoResposta;
use crate::plano_conversa::modelos::{
    EntradaChat, EntradaCompreensao, ErroModelo, ModeloChat, ModeloCompreensao,
    ValidadorModeloLeve,
};

const PROMPT_COMPREENSAO: &str = "Você é o módulo de compreensão do Noto. Classifique atos de fala do lote em JSON estrito no formato Compreensao (lote_id, atos, pedidos, duvidas, risco). Nunca execute ações nem responda ao usuário.";
const PROMPT_CHAT: &str = "Você é a voz do Noto: atencioso, simpático, humor seco, direto e prestativo. Responda em 1 a 3 bolhas naturais cobrindo todos os atos obrigatórios, sem jargão técnico, sem repetir saudação e sem prometer resultado não validado. Retorne JSON estrito no formato Resposta (bolhas, cobre, resultados_contados).";
const PROMPT_VALIDADOR: &str = "Você é o revisor leve do Noto. Verifique se a resposta soa humana, proporcional e sem repetição. Retorne JSON: {\"aprovado\": boolean, \"motivo\": string}.";

#[derive(Clone)]
pub struct IaClient {
    http: Client,
    base_url: String,
    api_key: String,
    modelo_compreensao: String,
    modelo_chat: String,
    modelo_validador: String,
}

impl IaClient {
    pub fn novo(
        base_url: impl Into<String>,
        api_key: impl Into<String>,
        modelo_compreensao: impl Into<String>,
        modelo_chat: impl Into<String>,
        modelo_validador: impl Into<String>,
    ) -> Self {
        let http = Client::builder()
            .redirect(Policy::none())
            .timeout(Duration::from_secs(60))
            .build()
            .expect("falha ao construir cliente HTTP IA");
        Self {
            http,
            base_url: base_url.into().trim_end_matches('/').to_string(),
            api_key: api_key.into(),
            modelo_compreensao: modelo_compreensao.into(),
            modelo_chat: modelo_chat.into(),
            modelo_validador: modelo_validador.into(),
        }
    }

    async fn completar_json(
        &self,
        modelo: &str,
        system_prompt: &str,
        user_payload: serde_json::Value,
        temperature: f32,
    ) -> Result<String, ErroModelo> {
        let url = format!("{}/chat/completions", self.base_url);
        let resp = self
            .http
            .post(url)
            .bearer_auth(&self.api_key)
            .json(&json!({
                "model": modelo,
                "temperature": temperature,
                "response_format": { "type": "json_object" },
                "messages": [
                    { "role": "system", "content": system_prompt },
                    { "role": "user", "content": user_payload.to_string() }
                ]
            }))
            .send()
            .await
            .map_err(|e| ErroModelo::Provedor(e.to_string()))?;

        if !resp.status().is_success() {
            return Err(ErroModelo::Provedor(format!("HTTP {}", resp.status())));
        }
        let body: ChatCompletionResponse = resp
            .json()
            .await
            .map_err(|e| ErroModelo::SaidaInvalida(e.to_string()))?;
        let escolha = body
            .choices
            .into_iter()
            .next()
            .ok_or_else(|| ErroModelo::SaidaInvalida("sem choices".into()))?;
        if escolha.finish_reason.as_deref() != Some("stop") {
            return Err(ErroModelo::SaidaInvalida("resposta truncada".into()));
        }
        let conteudo = escolha
            .message
            .content
            .filter(|s| !s.trim().is_empty() && s.len() <= 32_768)
            .ok_or_else(|| ErroModelo::SaidaInvalida("conteúdo vazio ou excedido".into()))?;
        Ok(conteudo)
    }
}

#[derive(Deserialize)]
struct ChatCompletionResponse {
    choices: Vec<ChatChoice>,
}

#[derive(Deserialize)]
struct ChatChoice {
    finish_reason: Option<String>,
    message: ChatMessage,
}

#[derive(Deserialize)]
struct ChatMessage {
    content: Option<String>,
}

#[derive(Deserialize)]
struct SaidaValidadorLeve {
    aprovado: bool,
    motivo: Option<String>,
}

#[async_trait]
impl ModeloCompreensao for IaClient {
    async fn compreender(&self, entrada: &EntradaCompreensao) -> Result<Compreensao, ErroModelo> {
        let json_str = self
            .completar_json(
                &self.modelo_compreensao,
                PROMPT_COMPREENSAO,
                json!({
                    "lote_id": entrada.lote_id,
                    "mensagens": entrada.mensagens,
                    "perguntas_pendentes": entrada.perguntas_pendentes,
                }),
                0.1,
            )
            .await?;
        serde_json::from_str::<Compreensao>(&json_str)
            .map_err(|e| ErroModelo::SaidaInvalida(format!("Compreensao inválida: {e}")))
    }
}

#[async_trait]
impl ModeloChat for IaClient {
    async fn compor(&self, entrada: &EntradaChat) -> Result<Resposta, ErroModelo> {
        let json_str = self
            .completar_json(
                &self.modelo_chat,
                PROMPT_CHAT,
                json!({
                    "tom": entrada.tom,
                    "lote_id": entrada.lote_id,
                    "compreensao": entrada.compreensao,
                    "resultados_elegiveis": entrada.resultados_elegiveis,
                    "ordens_ativas": entrada.ordens_ativas,
                    "ultima_resposta": entrada.ultima_resposta,
                    "violacoes_anteriores": format!("{:?}", entrada.violacoes_anteriores),
                }),
                0.4,
            )
            .await?;
        serde_json::from_str::<Resposta>(&json_str)
            .map_err(|e| ErroModelo::SaidaInvalida(format!("Resposta inválida: {e}")))
    }
}

#[async_trait]
impl ValidadorModeloLeve for IaClient {
    async fn avaliar(
        &self,
        entrada: &EntradaChat,
        candidata: &Resposta,
    ) -> Result<Vec<ViolacaoResposta>, ErroModelo> {
        let json_str = self
            .completar_json(
                &self.modelo_validador,
                PROMPT_VALIDADOR,
                json!({
                    "tom": entrada.tom,
                    "atos": entrada.compreensao.atos,
                    "candidata": candidata,
                    "ultima_resposta": entrada.ultima_resposta,
                }),
                0.0,
            )
            .await?;
        let parsed: SaidaValidadorLeve = serde_json::from_str(&json_str)
            .map_err(|e| ErroModelo::SaidaInvalida(format!("Validador inválido: {e}")))?;
        if parsed.aprovado {
            Ok(vec![])
        } else {
            Ok(vec![ViolacaoResposta::ReprovadoModeloLeve(
                parsed.motivo.unwrap_or_else(|| "reprovado pelo modelo leve".into()),
            )])
        }
    }
}
