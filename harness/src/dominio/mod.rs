//! Camada de domínio puro: regras determinísticas sem acesso a banco ou rede.

pub mod autoridade;
pub mod debounce;
pub mod disjuntor;
pub mod maquina_plano;
pub mod onboarding;
pub mod porta_regras;
pub mod tipos;
pub mod validador_resposta;
