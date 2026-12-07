//! Portas estreitas de IA e envio direto do plano de conversa.
//! O modelo de compreensão nunca tem canal de envio; o agente de chat é o único com voz.

use async_trait::async_trait;
use thiserror::Error;
use uuid::Uuid;

use crate::dominio::tipos::{Compreensao, Ordem, PerguntaPendente, Resposta, Resultado};
use crate::dominio::validador_resposta::ViolacaoResposta;

#[derive(Debug, Error)]
pub enum ErroModelo {
    #[error("falha no provedor de IA: {0}")]
    Provedor(String),
    #[error("saída estruturada inválida: {0}")]
    SaidaInvalida(String),
}

#[derive(Debug, Clone)]
pub struct EntradaCompreensao {
    pub lote_id: Uuid,
    pub mensagens: Vec<(String, String)>,
    pub perguntas_pendentes: Vec<PerguntaPendente>,
}

#[derive(Debug, Clone)]
pub struct EntradaChat {
    pub tom: String,
    pub lote_id: Uuid,
    pub compreensao: Compreensao,
    pub resultados_elegiveis: Vec<Resultado>,
    pub ordens_ativas: Vec<Ordem>,
    pub ultima_resposta: Option<String>,
    pub violacoes_anteriores: Vec<ViolacaoResposta>,
}

#[async_trait]
pub trait ModeloCompreensao: Send + Sync {
    async fn compreender(&self, entrada: &EntradaCompreensao) -> Result<Compreensao, ErroModelo>;
}

#[async_trait]
pub trait ModeloChat: Send + Sync {
    async fn compor(&self, entrada: &EntradaChat) -> Result<Resposta, ErroModelo>;
}

/// Validador com modelo leve (seção 7.3): roda após as regras determinísticas
/// para checar naturalidade, proporcionalidade e ausência de repetição semântica.
#[async_trait]
pub trait ValidadorModeloLeve: Send + Sync {
    async fn avaliar(
        &self,
        entrada: &EntradaChat,
        candidata: &Resposta,
    ) -> Result<Vec<ViolacaoResposta>, ErroModelo>;
}

#[async_trait]
pub trait CanalWhatsapp: Send + Sync {
    async fn marcar_lida(&self, assinante_id: Uuid, msg_ids: &[String]) -> Result<(), String>;
    async fn enviar_digitando(&self, assinante_id: Uuid) -> Result<(), String>;
    async fn enviar_bolha(&self, assinante_id: Uuid, texto: &str) -> Result<(), String>;
}
