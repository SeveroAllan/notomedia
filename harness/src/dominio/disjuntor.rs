//! Disjuntor, limites operacionais e kill switch (global, assinante e ação).
//! Por padrão, bloqueio retém sem descartar.

use std::collections::HashSet;

use crate::config::LimitesOperacionais;
use crate::dominio::tipos::AcaoFiscal;

#[derive(Debug, Clone, Default)]
pub struct EstadoKillSwitch {
    pub global_retido: bool,
    pub assinante_retido: bool,
    pub acoes_bloqueadas: HashSet<AcaoFiscal>,
}

#[derive(Debug, Clone, Default)]
pub struct ConsumoAtual {
    pub passos_executados: u32,
    pub tokens_consumidos: u32,
    pub notas_na_execucao: u32,
    pub mensagens_proativas_hoje: u32,
    pub falhas_seguidas_assinante: u32,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum MotivoBloqueio {
    KillSwitchGlobal,
    KillSwitchAssinante,
    KillSwitchAcao(AcaoFiscal),
    DisjuntorFalhasSeguidas,
    LimitePassos,
    LimiteTokens,
    LimiteNotasPorExecucao,
    LimiteMensagensProativasDia,
}

pub fn verificar_limites_e_kill_switch(
    acao: AcaoFiscal,
    ks: &EstadoKillSwitch,
    consumo: &ConsumoAtual,
    limites: &LimitesOperacionais,
) -> Result<(), MotivoBloqueio> {
    if ks.global_retido {
        return Err(MotivoBloqueio::KillSwitchGlobal);
    }
    if ks.assinante_retido {
        return Err(MotivoBloqueio::KillSwitchAssinante);
    }
    if ks.acoes_bloqueadas.contains(&acao) {
        return Err(MotivoBloqueio::KillSwitchAcao(acao));
    }
    if consumo.falhas_seguidas_assinante >= limites.max_falhas_seguidas_disjuntor {
        return Err(MotivoBloqueio::DisjuntorFalhasSeguidas);
    }
    if consumo.passos_executados >= limites.max_passos_por_plano {
        return Err(MotivoBloqueio::LimitePassos);
    }
    if consumo.tokens_consumidos >= limites.max_tokens_por_execucao {
        return Err(MotivoBloqueio::LimiteTokens);
    }
    if acao == AcaoFiscal::Emitir && consumo.notas_na_execucao >= limites.max_notas_por_execucao {
        return Err(MotivoBloqueio::LimiteNotasPorExecucao);
    }
    if consumo.mensagens_proativas_hoje >= limites.max_mensagens_proativas_dia {
        return Err(MotivoBloqueio::LimiteMensagensProativasDia);
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pausa_assinante_em_falhas_seguidas_ou_kill_switch() {
        let limites = LimitesOperacionais::default();
        let mut ks = EstadoKillSwitch::default();
        let mut consumo = ConsumoAtual::default();

        assert!(verificar_limites_e_kill_switch(AcaoFiscal::Emitir, &ks, &consumo, &limites).is_ok());

        consumo.falhas_seguidas_assinante = limites.max_falhas_seguidas_disjuntor;
        assert_eq!(
            verificar_limites_e_kill_switch(AcaoFiscal::Emitir, &ks, &consumo, &limites),
            Err(MotivoBloqueio::DisjuntorFalhasSeguidas)
        );

        consumo.falhas_seguidas_assinante = 0;
        ks.acoes_bloqueadas.insert(AcaoFiscal::Cancelar);
        assert_eq!(
            verificar_limites_e_kill_switch(AcaoFiscal::Cancelar, &ks, &consumo, &limites),
            Err(MotivoBloqueio::KillSwitchAcao(AcaoFiscal::Cancelar))
        );
    }
}
