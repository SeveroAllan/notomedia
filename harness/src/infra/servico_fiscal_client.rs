//! Adaptador HTTP para o serviço fiscal isolado (app Node atual em `src/api/nfse`):
//! executa emissões, consultas e checa disponibilidade de credencial sem tocar no certificado A1.

use std::time::{Duration, Instant};

use async_trait::async_trait;
use reqwest::{redirect::Policy, Client};
use serde_json::{json, Value};
use sqlx::PgPool;
use uuid::Uuid;

use crate::dominio::tipos::{AcaoFiscal, Ordem, Passo};
use crate::plano_execucao::agente_tarefas::ExecutorMcp;
use crate::plano_execucao::orquestrador::{
    CofreMetadados, ExecutorPasso, ProvaValidacao, SaidaExecutor, ValidadorPasso,
};

#[derive(Clone)]
pub struct ServicoFiscalClient {
    http: Client,
    base_url: String,
    token: String,
    obs_pool: Option<PgPool>,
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
            obs_pool: None,
        }
    }

    pub fn com_observabilidade(mut self, pool: PgPool) -> Self {
        self.obs_pool = Some(pool);
        self
    }

    fn registrar_evento_mcp(&self, medico_id: Uuid, tool: &str, status: &str, duracao_ms: i32) {
        let Some(pool) = self.obs_pool.clone() else { return };
        let tool_s = tool.to_string();
        let status_s = status.to_string();
        tokio::spawn(async move {
            let _ = sqlx::query(
                "INSERT INTO obs_eventos (harness_slug, assinante_id, tipo, nome, status, duracao_ms)
                 VALUES ('noto-fiscal', $1, 'mcp_call', $2, $3, $4)",
            )
            .bind(medico_id)
            .bind(tool_s)
            .bind(status_s)
            .bind(duracao_ms)
            .execute(&pool)
            .await;
        });
    }

    pub async fn chamar_mcp(
        &self,
        medico_id: Uuid,
        tool_name: &str,
        arguments: &Value,
    ) -> Result<Value, String> {
        let inicio = Instant::now();
        let url = format!("{}/mcp", self.base_url);
        let mut req = self
            .http
            .post(url)
            .header("accept", "application/json, text/event-stream")
            .header("x-noto-medico-id", medico_id.to_string())
            .json(&json!({
                "jsonrpc": "2.0",
                "id": 1,
                "method": "tools/call",
                "params": { "name": tool_name, "arguments": arguments }
            }));
        if !self.token.is_empty() {
            req = req.bearer_auth(&self.token);
        }

        let resp = match req.send().await {
            Ok(r) => r,
            Err(e) => {
                self.registrar_evento_mcp(medico_id, tool_name, "erro", inicio.elapsed().as_millis() as i32);
                return Err(format!("falha de conexão com /mcp: {e}"));
            }
        };
        let duracao_ms = inicio.elapsed().as_millis() as i32;
        let status = resp.status();
        let corpo_texto = resp
            .text()
            .await
            .map_err(|e| format!("erro ao ler resposta /mcp: {e}"))?;

        if !status.is_success() {
            self.registrar_evento_mcp(medico_id, tool_name, "erro", duracao_ms);
            return Err(format!("/mcp retornou {status}: {corpo_texto}"));
        }

        let json_rpc: Value = if let Some(linha) = corpo_texto.lines().find(|l| l.starts_with("data: ")) {
            serde_json::from_str(&linha[6..]).map_err(|e| format!("SSE JSON inválido do /mcp: {e}"))?
        } else {
            serde_json::from_str(&corpo_texto).map_err(|e| format!("JSON inválido do /mcp: {e}"))?
        };

        if let Some(err) = json_rpc.get("error") {
            self.registrar_evento_mcp(medico_id, tool_name, "erro", duracao_ms);
            return Err(format!("erro JSON-RPC /mcp: {err}"));
        }

        let result = json_rpc.get("result").cloned().unwrap_or(Value::Null);
        let texto = result
            .get("content")
            .and_then(|c| c.get(0))
            .and_then(|item| item.get("text"))
            .and_then(|t| t.as_str())
            .unwrap_or("{}");
        let parsed = serde_json::from_str::<Value>(texto).unwrap_or_else(|_| json!({ "texto": texto }));

        if result.get("isError").and_then(|v| v.as_bool()).unwrap_or(false) {
            self.registrar_evento_mcp(medico_id, tool_name, "erro", duracao_ms);
            return Err(parsed.to_string());
        }
        self.registrar_evento_mcp(medico_id, tool_name, "ok", duracao_ms);
        Ok(parsed)
    }
}

#[async_trait]
impl ExecutorPasso for ServicoFiscalClient {
    async fn executar(&self, ordem: &Ordem, passo: &Passo) -> SaidaExecutor {
        if let Some(tool) = ordem.payload.get("mcp_tool").and_then(|v| v.as_str()) {
            let args = ordem
                .payload
                .get("mcp_args")
                .cloned()
                .unwrap_or_else(|| json!({}));
            return match self.chamar_mcp(ordem.assinante_id, tool, &args).await {
                Ok(dados) => SaidaExecutor::Concluido(dados),
                Err(erro) => SaidaExecutor::Falhou(erro),
            };
        }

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
        match self.chamar_mcp(assinante_id, "onboarding_status", &json!({})).await {
            Ok(corpo) => corpo
                .pointer("/status/passos/passo3CertificadoValido")
                .and_then(|v| v.as_bool())
                .unwrap_or(false),
            Err(_) => false,
        }
    }
}

#[async_trait]
impl ExecutorMcp for ServicoFiscalClient {
    async fn chamar_tool(&self, assinante_id: Uuid, tool: &str, args: &Value) -> Result<Value, String> {
        self.chamar_mcp(assinante_id, tool, args).await
    }
}
