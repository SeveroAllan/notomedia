//! Máquina de estados determinística de Planos, Passos e Ordens.
//! Garante transições válidas, paralelismo de passos independentes e modificação
//! segura de ordem em andamento.

use std::collections::HashSet;

use serde_json::Value;
use thiserror::Error;

use crate::dominio::tipos::{Ordem, Passo, Plano, StatusExecucao};

#[derive(Debug, Error, PartialEq, Eq)]
pub enum ErroTransicao {
    #[error("transição inválida de {atual:?} para {destino:?}")]
    TransicaoInvalida {
        atual: StatusExecucao,
        destino: StatusExecucao,
    },
    #[error("ordem em estado terminal ({0:?}) não aceita modificação")]
    OrdemTerminal(StatusExecucao),
}

pub fn transicao_valida(atual: StatusExecucao, destino: StatusExecucao) -> bool {
    use StatusExecucao::*;
    matches!(
        (atual, destino),
        (Pendente, Rodando | Cancelado)
            | (Rodando, AguardandoUsuario | Validado | Falhou | Cancelado)
            | (AguardandoUsuario, Rodando | Cancelado | Falhou)
    )
}

pub fn transicionar_status(
    atual: StatusExecucao,
    destino: StatusExecucao,
) -> Result<StatusExecucao, ErroTransicao> {
    if !transicao_valida(atual, destino) {
        return Err(ErroTransicao::TransicaoInvalida { atual, destino });
    }
    Ok(destino)
}

/// Retorna os IDs dos passos pendentes cujas dependências já estão todas `Validado`.
/// Permite rodar passos independentes em paralelo (ex.: agenda e comprovantes).
pub fn passos_prontos_para_execucao(plano: &Plano) -> Vec<String> {
    if matches!(
        plano.status,
        StatusExecucao::Cancelado | StatusExecucao::Falhou | StatusExecucao::Validado
    ) {
        return vec![];
    }
    let validados: HashSet<&str> = plano
        .passos
        .iter()
        .filter(|p| p.status == StatusExecucao::Validado)
        .map(|p| p.id.as_str())
        .collect();

    plano
        .passos
        .iter()
        .filter(|p| {
            p.status == StatusExecucao::Pendente
                && p.depende_de
                    .iter()
                    .all(|dep| validados.contains(dep.as_str()))
        })
        .map(|p| p.id.clone())
        .collect()
}

/// Aplica modificação enviada pelo assinante sobre uma ordem ainda ativa
/// (ex.: "na verdade o valor é 200").
pub fn aplicar_modificacao_ordem(
    ordem: &mut Ordem,
    patch: &Value,
) -> Result<(), ErroTransicao> {
    if matches!(
        ordem.status,
        StatusExecucao::Validado | StatusExecucao::Falhou | StatusExecucao::Cancelado
    ) {
        return Err(ErroTransicao::OrdemTerminal(ordem.status));
    }
    if let (Some(destino), Some(origem)) = (ordem.payload.as_object_mut(), patch.as_object()) {
        for (k, v) in origem {
            destino.insert(k.clone(), v.clone());
        }
    } else {
        ordem.payload = patch.clone();
    }
    ordem.versao += 1;
    Ok(())
}

pub fn passo_tem_conflito_recurso(passos_rodando: &[&Passo], candidato: &Passo) -> bool {
    let Some(recurso) = candidato.recurso_trava.as_deref() else {
        return false;
    };
    passos_rodando
        .iter()
        .any(|p| p.recurso_trava.as_deref() == Some(recurso))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::dominio::tipos::{AcaoFiscal, Roteiro};
    use serde_json::json;
    use uuid::Uuid;

    #[test]
    fn libera_passos_independentes_em_paralelo_e_bloqueia_dependente() {
        let plano = Plano {
            id: Uuid::new_v4(),
            assinante_id: Uuid::new_v4(),
            roteiro: Roteiro::CicloDeEmissao,
            status: StatusExecucao::Rodando,
            passos: vec![
                Passo {
                    id: "ler_agenda".into(),
                    tipo_executor: "agenda".into(),
                    depende_de: vec![],
                    status: StatusExecucao::Pendente,
                    recurso_trava: Some("agenda:1".into()),
                },
                Passo {
                    id: "ler_comprovantes".into(),
                    tipo_executor: "comprovantes".into(),
                    depende_de: vec![],
                    status: StatusExecucao::Pendente,
                    recurso_trava: None,
                },
                Passo {
                    id: "emitir".into(),
                    tipo_executor: "emissao".into(),
                    depende_de: vec!["ler_agenda".into(), "ler_comprovantes".into()],
                    status: StatusExecucao::Pendente,
                    recurso_trava: Some("nota:maria".into()),
                },
            ],
        };
        assert_eq!(
            passos_prontos_para_execucao(&plano),
            vec!["ler_agenda".to_string(), "ler_comprovantes".to_string()]
        );
    }

    #[test]
    fn modifica_ordem_em_andamento_e_recusa_terminal() {
        let mut ordem = Ordem {
            id: Uuid::new_v4(),
            assinante_id: Uuid::new_v4(),
            lote_id: None,
            acao: AcaoFiscal::Emitir,
            status: StatusExecucao::Rodando,
            payload: json!({ "paciente": "Maria", "valor_centavos": 35000 }),
            versao: 1,
        };
        aplicar_modificacao_ordem(&mut ordem, &json!({ "valor_centavos": 20000 })).unwrap();
        assert_eq!(ordem.payload["valor_centavos"], 20000);
        assert_eq!(ordem.payload["paciente"], "Maria");
        assert_eq!(ordem.versao, 2);

        ordem.status = StatusExecucao::Validado;
        assert_eq!(
            aplicar_modificacao_ordem(&mut ordem, &json!({ "valor_centavos": 10000 })),
            Err(ErroTransicao::OrdemTerminal(StatusExecucao::Validado))
        );
    }
}
