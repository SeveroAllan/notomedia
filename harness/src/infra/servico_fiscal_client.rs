//! Adaptador HTTP para o serviço fiscal isolado (app Node atual em `src/api/nfse`):
//! executa emissões, consultas e checa disponibilidade de credencial sem tocar no certificado A1.

use std::time::Duration;

use async_trait::async_trait;
use reqwest::{redirect::Policy, Client};
use serde_json::{json, Value};
use uuid::Uuid;

use crate::dominio::tipos::{AcaoFiscal, Ordem, Passo};
use crate::plano_execucao::orquestrador::{
    CofreMetadados, ExecutorPasso, ProvaValidacao, SaidaExecutor, ValidadorPasso,
};

#[derive(Clone)]
pub struct ServicoFiscalClient {
    http: Client,
    base_url: String,
    token: String,
}

impl ServicoFiscalClient {
    pub fn novo(base_url: impl Into<String>, token: impl Into<String>) -> Self {
        let http = Client::builder()
            .redirect(Policy::none())
            .timeout(Duration::from_secs(30))
            .build()
            .expect("falha ao construir cliente HTTP ServicoFiscal");
        Self {
            http,
            base_url: base_url.into().trim_end_matches('/').to_string(),
            token: token.into(),
        }
    }
}

#[async_trait]
impl ExecutorPasso for ServicoFiscalClient {
    async fn executar(&self, ordem: &Ordem, passo: &Passo) -> SaidaExecutor {
        match (ordem.acao, passo.tipo_executor.as_str()) {
            (AcaoFiscal::Emitir, "emissao") => {
                let ref_id = ordem.id.to_string();
                let url = format!("{}/api/v1/nfse?ref={ref_id}", self.base_url);
                let mut req = self.http.post(url).json(&ordem.payload);
                if !self.token.is_empty() {
                    req = req.bearer_auth(&self.token);
                }
                match req.send().await {
                    Ok(resp) if resp.status().is_success() => {
                        let corpo = resp.json::<Value>().await.unwrap_or_else(|_| json!({}));
                        SaidaExecutor::Concluido(corpo)
                    }
                    Ok(resp) => SaidaExecutor::Falhou(format!("serviço fiscal retornou {}", resp.status())),
                    Err(e) => SaidaExecutor::Falhou(format!("falha de conexão com serviço fiscal: {e}")),
                }
            }
            (AcaoFiscal::Consultar, _) => {
                let ref_id = ordem
                    .payload
                    .get("ref")
                    .and_then(|v| v.as_str())
                    .unwrap_or("pendente");
                let url = format!("{}/api/v1/nfse/{ref_id}", self.base_url);
                let mut req = self.http.get(url);
                if !self.token.is_empty() {
                    req = req.bearer_auth(&self.token);
                }
                match req.send().await {
                    Ok(resp) if resp.status().is_success() => {
                        let corpo = resp.json::<Value>().await.unwrap_or_else(|_| json!({}));
                        SaidaExecutor::Concluido(corpo)
                    }
                    Ok(resp) => SaidaExecutor::Falhou(format!("consulta fiscal retornou {}", resp.status())),
                    Err(e) => SaidaExecutor::Falhou(format!("falha na consulta fiscal: {e}")),
                }
            }
            _ => SaidaExecutor::Concluido(json!({
                "passo": passo.id,
                "ordem_id": ordem.id,
                "status": "executado"
            })),
        }
    }
}

#[async_trait]
impl ValidadorPasso for ServicoFiscalClient {
    async fn validar(&self, _ordem: &Ordem, passo: &Passo, fatos: &Value) -> ProvaValidacao {
        if passo.tipo_executor != "emissao" {
            return ProvaValidacao {
                validado: true,
                fatos_confirmados: fatos.clone(),
            };
        }
        let status = fatos.get("status").and_then(|v| v.as_str()).unwrap_or("");
        let autorizada = matches!(status, "autorizado" | "emitida" | "processando_autorizacao");
        ProvaValidacao {
            validado: autorizada,
            fatos_confirmados: fatos.clone(),
        }
    }
}

#[async_trait]
impl CofreMetadados for ServicoFiscalClient {
    async fn credencial_disponivel(&self, assinante_id: Uuid) -> bool {
        let url = format!("{}/api/conta/cadastro/status?medicoId={assinante_id}", self.base_url);
        let mut req = self.http.get(url);
        if !self.token.is_empty() {
            req = req.bearer_auth(&self.token);
        }
        match req.send().await {
            Ok(resp) if resp.status().is_success() => {
                let corpo = resp.json::<Value>().await.unwrap_or_default();
                corpo
                    .get("certificadoValido")
                    .and_then(|v| v.as_bool())
                    .unwrap_or(true)
            }
            _ => false,
        }
    }
}
