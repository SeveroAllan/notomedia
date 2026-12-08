//! Leitura de variáveis de ambiente para o binário do harness.
//! Isolado em `infra/` para nunca vazar `std::env` para o domínio.

use thiserror::Error;

#[derive(Debug, Error)]
pub enum ErroConfigEnv {
    #[error("variável de ambiente obrigatória ausente: {0}")]
    Ausente(&'static str),
}

#[derive(Debug, Clone)]
pub struct ConfigEnv {
    pub database_url: String,
    pub port: u16,
    pub evolution_api_url: String,
    pub evolution_api_key: String,
    pub evolution_webhook_secret: String,
    pub evolution_assistant_instance: String,
    pub webhook_exigir_assinatura: bool,
    pub ia_base_url: String,
    pub ia_api_key: String,
    pub ia_modelo_compreensao: String,
    pub ia_modelo_chat: String,
    pub ia_modelo_validador: String,
    pub servico_fiscal_url: String,
    pub servico_fiscal_token: String,
}

impl ConfigEnv {
    pub fn carregar() -> Result<Self, ErroConfigEnv> {
        let _ = dotenvy::dotenv();
        let req = |k: &'static str| -> Result<String, ErroConfigEnv> {
            std::env::var(k)
                .ok()
                .map(|v| v.trim().to_string())
                .filter(|v| !v.is_empty())
                .ok_or(ErroConfigEnv::Ausente(k))
        };
        let opt = |k: &str, default: &str| -> String {
            std::env::var(k)
                .ok()
                .map(|v| v.trim().to_string())
                .filter(|v| !v.is_empty())
                .unwrap_or_else(|| default.to_string())
        };

        let openai_key = opt("OPENAI_API_KEY", "");
        let (ia_base_url, ia_api_key, modelo_padrao) = if !openai_key.is_empty() {
            (
                opt("OPENAI_BASE_URL", "https://api.openai.com/v1"),
                openai_key,
                "gpt-4o-mini",
            )
        } else {
            (
                opt("NVIDIA_BASE_URL", "https://integrate.api.nvidia.com/v1"),
                req("NVIDIA_API_KEY")?,
                "meta/llama-3.1-70b-instruct",
            )
        };

        let port = opt("HARNESS_PORT", "8080").parse::<u16>().unwrap_or(8080);

        Ok(Self {
            database_url: req("DATABASE_URL")?,
            port,
            evolution_api_url: req("EVOLUTION_API_URL")?,
            evolution_api_key: req("EVOLUTION_GLOBAL_API_KEY")?,
            evolution_webhook_secret: req("EVOLUTION_WEBHOOK_SECRET")?,
            evolution_assistant_instance: opt("EVOLUTION_ASSISTANT_INSTANCE_NAME", "notomed_assistente"),
            webhook_exigir_assinatura: opt("WEBHOOK_EXIGIR_ASSINATURA", "true") != "false",
            ia_base_url,
            ia_api_key,
            ia_modelo_compreensao: opt("IA_MODELO_COMPREENSAO", modelo_padrao),
            ia_modelo_chat: opt("IA_MODELO_CHAT", modelo_padrao),
            ia_modelo_validador: opt("IA_MODELO_VALIDADOR", modelo_padrao),
            servico_fiscal_url: opt("SERVICO_FISCAL_URL", "http://127.0.0.1:3000"),
            servico_fiscal_token: opt("SERVICO_FISCAL_TOKEN", ""),
        })
    }
}
