//! Regras puras de debounce, buffer e interrupção do raciocínio.
//! Regra do produto: se chegar nova mensagem enquanto o raciocínio/envio ainda não
//! terminou, interrompe o raciocínio atual, junta a mensagem no lote e só conclui
//! quando as mensagens pararem.

use chrono::{DateTime, Duration, Utc};

use crate::config::ConfiguracaoDebounce;
use crate::dominio::tipos::{Lote, StatusLote};

/// Calcula o novo `fecha_em` ao abrir ou renovar um lote, respeitando o teto
/// desde `aberto_em`.
pub fn calcular_fecha_em(
    aberto_em: DateTime<Utc>,
    agora: DateTime<Utc>,
    tem_pergunta_sim_nao: bool,
    cfg: &ConfiguracaoDebounce,
) -> DateTime<Utc> {
    let janela_ms = if tem_pergunta_sim_nao {
        cfg.silencio_pergunta_sim_nao_ms
    } else {
        cfg.silencio_normal_ms
    };
    let candidato = agora + Duration::milliseconds(janela_ms as i64);
    let teto = aberto_em + Duration::milliseconds(cfg.teto_maximo_ms as i64);
    if candidato < teto {
        candidato
    } else {
        teto
    }
}

/// Junta uma nova mensagem ao lote aberto, incrementando `versao` e renovando `fecha_em`.
pub fn anexar_mensagem_no_lote(
    lote: &mut Lote,
    msg_id: String,
    agora: DateTime<Utc>,
    tem_pergunta_sim_nao: bool,
    cfg: &ConfiguracaoDebounce,
) {
    if !lote.msg_ids.contains(&msg_id) {
        lote.msg_ids.push(msg_id);
        lote.versao += 1;
    }
    lote.status = StatusLote::Aberto;
    lote.fecha_em = calcular_fecha_em(lote.aberto_em, agora, tem_pergunta_sim_nao, cfg);
}

/// Renova a janela quando o Evolution envia presença "digitando", sem ultrapassar o teto.
pub fn renovar_por_digitando(
    lote: &mut Lote,
    agora: DateTime<Utc>,
    tem_pergunta_sim_nao: bool,
    cfg: &ConfiguracaoDebounce,
) {
    if lote.status != StatusLote::Aberto {
        return;
    }
    lote.fecha_em = calcular_fecha_em(lote.aberto_em, agora, tem_pergunta_sim_nao, cfg);
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum AcaoConcorrenciaRaciocinio {
    Continuar,
    InterromperEFundir,
}

/// Se a versão do lote (ou a chegada de um novo lote aberto para o mesmo assinante)
/// mudou desde o início do raciocínio e o envio ainda não aconteceu, interrompe e funde.
pub fn avaliar_interrupcao_raciocinio(
    versao_no_inicio: u64,
    versao_atual: u64,
    ha_novo_lote_aberto: bool,
    ja_enviado: bool,
) -> AcaoConcorrenciaRaciocinio {
    if ja_enviado {
        return AcaoConcorrenciaRaciocinio::Continuar;
    }
    if versao_atual > versao_no_inicio || ha_novo_lote_aberto {
        return AcaoConcorrenciaRaciocinio::InterromperEFundir;
    }
    AcaoConcorrenciaRaciocinio::Continuar
}

#[cfg(test)]
mod tests {
    use super::*;
    use uuid::Uuid;

    fn lote_base(agora: DateTime<Utc>) -> Lote {
        Lote {
            id: Uuid::new_v4(),
            assinante_id: Uuid::new_v4(),
            status: StatusLote::Aberto,
            aberto_em: agora,
            fecha_em: agora,
            versao: 0,
            msg_ids: vec![],
        }
    }

    #[test]
    fn respeita_silencio_normal_pergunta_sim_nao_e_teto() {
        let cfg = ConfiguracaoDebounce::default();
        let t0 = Utc::now();

        assert_eq!(
            calcular_fecha_em(t0, t0, false, &cfg),
            t0 + Duration::milliseconds(2_500)
        );
        assert_eq!(
            calcular_fecha_em(t0, t0, true, &cfg),
            t0 + Duration::milliseconds(1_000)
        );
        let t9 = t0 + Duration::milliseconds(9_000);
        assert_eq!(
            calcular_fecha_em(t0, t9, false, &cfg),
            t0 + Duration::milliseconds(10_000)
        );
    }

    #[test]
    fn chegada_de_mensagem_interrompe_raciocinio_antes_do_envio() {
        let cfg = ConfiguracaoDebounce::default();
        let t0 = Utc::now();
        let mut lote = lote_base(t0);
        anexar_mensagem_no_lote(&mut lote, "m1".into(), t0, false, &cfg);
        let versao_inicio = lote.versao;

        anexar_mensagem_no_lote(
            &mut lote,
            "m2".into(),
            t0 + Duration::milliseconds(500),
            false,
            &cfg,
        );

        assert_eq!(
            avaliar_interrupcao_raciocinio(versao_inicio, lote.versao, false, false),
            AcaoConcorrenciaRaciocinio::InterromperEFundir
        );
        assert_eq!(
            avaliar_interrupcao_raciocinio(versao_inicio, lote.versao, false, true),
            AcaoConcorrenciaRaciocinio::Continuar
        );
    }
}
