//! Constantes e configuração de negócio do harness.
//! Não lê variáveis de ambiente diretamente para manter os testes puros.

use serde::{Deserialize, Serialize};

pub const TOM_PADRAO_CONSTITUICAO: &str =
    "atencioso, simpático, humor seco, direto e prestativo";

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ConfiguracaoDebounce {
    pub silencio_normal_ms: u64,
    pub silencio_pergunta_sim_nao_ms: u64,
    pub teto_maximo_ms: u64,
}

impl Default for ConfiguracaoDebounce {
    fn default() -> Self {
        Self {
            silencio_normal_ms: 2_500,
            silencio_pergunta_sim_nao_ms: 1_000,
            teto_maximo_ms: 10_000,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct LimitesOperacionais {
    pub max_passos_por_plano: u32,
    pub max_tokens_por_execucao: u32,
    pub max_notas_por_execucao: u32,
    pub max_mensagens_proativas_dia: u32,
    pub max_regeneracoes_resposta: u8,
    pub max_falhas_seguidas_disjuntor: u32,
    pub max_jobs_simultaneos_por_assinante: u32,
    pub max_navegadores_simultaneos: u32,
}

impl Default for LimitesOperacionais {
    fn default() -> Self {
        Self {
            max_passos_por_plano: 20,
            max_tokens_por_execucao: 40_000,
            max_notas_por_execucao: 50,
            max_mensagens_proativas_dia: 20,
            max_regeneracoes_resposta: 2,
            max_falhas_seguidas_disjuntor: 5,
            max_jobs_simultaneos_por_assinante: 3,
            max_navegadores_simultaneos: 3,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ConfiguracaoHarness {
    pub debounce: ConfiguracaoDebounce,
    pub emissoes_para_autonomia: u32,
    pub retencao_operacional_dias: u32,
    pub tom_padrao: String,
    pub limites: LimitesOperacionais,
}

impl Default for ConfiguracaoHarness {
    fn default() -> Self {
        Self {
            debounce: ConfiguracaoDebounce::default(),
            emissoes_para_autonomia: 3,
            retencao_operacional_dias: 90,
            tom_padrao: TOM_PADRAO_CONSTITUICAO.to_string(),
            limites: LimitesOperacionais::default(),
        }
    }
}
