//! Portas (traits) que isolam os planos de conversa e execução do I/O concreto.

use async_trait::async_trait;
use chrono::{DateTime, Utc};
use thiserror::Error;
use uuid::Uuid;

use crate::dominio::tipos::{
    Compreensao, Lote, Ordem, PapelRemetente, PerguntaPendente, Plano, Resposta, Resultado,
    StatusExecucao, Valvula,
};

#[derive(Debug, Error)]
pub enum ErroRepositorio {
    #[error("registro duplicado: {0}")]
    Duplicado(String),
    #[error("registro não encontrado: {0}")]
    NaoEncontrado(String),
    #[error("falha de persistência: {0}")]
    Interno(String),
}

#[derive(Debug, Clone)]
pub struct MensagemEntradaRegistro {
    pub assinante_id: Uuid,
    pub instancia_id: Uuid,
    pub msg_externa_id: String,
    pub tipo: String,
    pub papel_remetente: PapelRemetente,
    pub remote_jid: String,
    pub conteudo_texto: Option<String>,
    pub retida_por_valvula: bool,
    pub segredo_removido: bool,
    pub recebida_em: DateTime<Utc>,
}

#[derive(Debug, Clone)]
pub struct RegistroInstancia {
    pub instancia_id: Uuid,
    pub assinante_id: Uuid,
    pub valvula: Valvula,
    pub numero_assinante: String,
    pub numeros_secretaria: Vec<String>,
}

pub trait Relogio: Send + Sync {
    fn agora(&self) -> DateTime<Utc>;
}

pub struct RelogioSistema;
impl Relogio for RelogioSistema {
    fn agora(&self) -> DateTime<Utc> {
        Utc::now()
    }
}

#[async_trait]
pub trait RepositorioConversa: Send + Sync {
    async fn buscar_instancia_por_nome(
        &self,
        instancia_nome: &str,
    ) -> Result<Option<RegistroInstancia>, ErroRepositorio>;

    /// Grava mensagem de forma idempotente (instancia_id + msg_externa_id + tipo).
    /// Retorna `Ok(true)` se foi inserida agora, `Ok(false)` se já era duplicata.
    async fn gravar_mensagem_idempotente(
        &self,
        msg: &MensagemEntradaRegistro,
        lote_id: Option<Uuid>,
    ) -> Result<bool, ErroRepositorio>;

    /// Abre ou renova o lote aberto do assinante, retornando o lote atualizado.
    async fn anexar_ou_abrir_lote(
        &self,
        assinante_id: Uuid,
        msg_externa_id: &str,
        agora: DateTime<Utc>,
        fecha_em: DateTime<Utc>,
    ) -> Result<Lote, ErroRepositorio>;

    async fn renovar_lote_por_digitando(
        &self,
        assinante_id: Uuid,
        fecha_em: DateTime<Utc>,
    ) -> Result<Option<Lote>, ErroRepositorio>;

    /// Fecha atomicamente lotes cujo `fecha_em <= agora` (SKIP LOCKED no Postgres).
    async fn fechar_lotes_vencidos(
        &self,
        agora: DateTime<Utc>,
    ) -> Result<Vec<Lote>, ErroRepositorio>;

    async fn buscar_versao_lote_e_novo_aberto(
        &self,
        assinante_id: Uuid,
        lote_id: Uuid,
    ) -> Result<(u64, bool), ErroRepositorio>;

    async fn listar_textos_do_lote(&self, lote_id: Uuid) -> Result<Vec<(String, String)>, ErroRepositorio>;

    async fn listar_perguntas_pendentes(
        &self,
        assinante_id: Uuid,
        agora: DateTime<Utc>,
    ) -> Result<Vec<PerguntaPendente>, ErroRepositorio>;

    async fn salvar_compreensao(
        &self,
        assinante_id: Uuid,
        compreensao: &Compreensao,
    ) -> Result<(), ErroRepositorio>;

    async fn ultima_resposta_enviada(
        &self,
        assinante_id: Uuid,
    ) -> Result<Option<String>, ErroRepositorio>;

    async fn registrar_resposta_enviada(
        &self,
        assinante_id: Uuid,
        lote_id: Uuid,
        resposta: &Resposta,
        agora: DateTime<Utc>,
    ) -> Result<(), ErroRepositorio>;
}

#[async_trait]
pub trait RepositorioExecucao: Send + Sync {
    async fn criar_ordem(&self, ordem: &Ordem) -> Result<(), ErroRepositorio>;
    async fn atualizar_ordem(&self, ordem: &Ordem) -> Result<(), ErroRepositorio>;
    async fn listar_ordens_ativas(&self, assinante_id: Uuid) -> Result<Vec<Ordem>, ErroRepositorio>;

    async fn salvar_plano(&self, plano: &Plano) -> Result<(), ErroRepositorio>;
    async fn atualizar_status_plano(
        &self,
        plano_id: Uuid,
        status: StatusExecucao,
    ) -> Result<(), ErroRepositorio>;

    async fn gravar_resultado(&self, resultado: &Resultado) -> Result<(), ErroRepositorio>;
    async fn listar_resultados_elegiveis(
        &self,
        assinante_id: Uuid,
        agora: DateTime<Utc>,
    ) -> Result<Vec<Resultado>, ErroRepositorio>;
    async fn marcar_resultados_contados(
        &self,
        assinante_id: Uuid,
        ids: &[Uuid],
        agora: DateTime<Utc>,
    ) -> Result<(), ErroRepositorio>;

    /// Adquire trava de recurso com lease; retorna `true` se adquiriu.
    async fn adquirir_trava(
        &self,
        recurso_chave: &str,
        assinante_id: Uuid,
        dono_worker: &str,
        agora: DateTime<Utc>,
        lease_ate: DateTime<Utc>,
    ) -> Result<bool, ErroRepositorio>;

    async fn liberar_trava(
        &self,
        recurso_chave: &str,
        dono_worker: &str,
    ) -> Result<(), ErroRepositorio>;
}
