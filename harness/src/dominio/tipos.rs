//! Tipos centrais do domínio usando exatamente os conceitos da especificação:
//! lote, ato, compreensão, ordem, plano, passo, resultado, resposta e válvula.

use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use uuid::Uuid;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Valvula {
    Aberta,
    Retida,
    Fechada,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum PapelRemetente {
    Assinante,
    Secretaria,
    Paciente,
    Desconhecido,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum StatusLote {
    Aberto,
    Fechado,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Lote {
    pub id: Uuid,
    pub assinante_id: Uuid,
    pub status: StatusLote,
    pub aberto_em: DateTime<Utc>,
    pub fecha_em: DateTime<Utc>,
    pub versao: u64,
    pub msg_ids: Vec<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum TipoAto {
    Saudacao,
    Cortesia,
    Pergunta,
    Pedido,
    Aprovacao,
    Recusa,
    Correcao,
    Informacao,
    Agradecimento,
    Reacao,
    SegredoColado,
    ForaDeEscopo,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Obrigacao {
    Responder,
    CortesiaBreve,
    Opcional,
    Nenhuma,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum RespostaDevida {
    CumprimentoBreve,
    RetribuirCortesia,
    Responder,
    ConfirmarEAgir,
    ConfirmarMinimo,
    AgradecerBreve,
    Nenhuma,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Ato {
    pub id: String,
    pub msg_ids: Vec<String>,
    pub tipo: TipoAto,
    pub obrigacao: Obrigacao,
    pub resposta_devida: RespostaDevida,
    pub depende_de: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum RiscoCompreensao {
    Nenhum,
    Segredo,
    Injecao,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum AcaoFiscal {
    Ler,
    Preparar,
    Consultar,
    Reenviar,
    Emitir,
    Cancelar,
    Exportar,
    EnviarTextoLivrePaciente,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct PedidoEstruturado {
    pub id: String,
    pub acao: AcaoFiscal,
    pub parametros: Value,
    pub referencia_ordem_id: Option<Uuid>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Compreensao {
    pub lote_id: Uuid,
    pub atos: Vec<Ato>,
    pub pedidos: Vec<PedidoEstruturado>,
    pub duvidas: Vec<String>,
    pub risco: RiscoCompreensao,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct PerguntaPendente {
    pub id: Uuid,
    pub assinante_id: Uuid,
    pub ordem_id: Option<Uuid>,
    pub tipo_sim_nao: bool,
    pub resumo: String,
    pub expira_em: DateTime<Utc>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct CoberturaAto {
    pub ato_id: String,
    pub como: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Resposta {
    pub bolhas: Vec<String>,
    pub cobre: Vec<CoberturaAto>,
    pub resultados_contados: Vec<Uuid>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum StatusExecucao {
    Pendente,
    Rodando,
    AguardandoUsuario,
    Validado,
    Falhou,
    Cancelado,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Roteiro {
    Onboarding,
    CicloDeEmissao,
    Reenvio,
    Cancelamento,
    Consulta,
    Exportacao,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Passo {
    pub id: String,
    pub tipo_executor: String,
    pub depende_de: Vec<String>,
    pub status: StatusExecucao,
    pub recurso_trava: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Plano {
    pub id: Uuid,
    pub assinante_id: Uuid,
    pub roteiro: Roteiro,
    pub status: StatusExecucao,
    pub passos: Vec<Passo>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Ordem {
    pub id: Uuid,
    pub assinante_id: Uuid,
    pub lote_id: Option<Uuid>,
    pub acao: AcaoFiscal,
    pub status: StatusExecucao,
    pub payload: Value,
    pub versao: u64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum TipoResultado {
    Achado,
    Pergunta,
    Concluido,
    Falhou,
    PrecisaAval,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Urgencia {
    Baixa,
    Normal,
    Alta,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Resultado {
    pub id: Uuid,
    pub assinante_id: Uuid,
    pub tipo: TipoResultado,
    pub urgencia: Urgencia,
    pub validade: DateTime<Utc>,
    pub validado: bool,
    pub fatos: Value,
    pub contado_em: Option<DateTime<Utc>>,
}
