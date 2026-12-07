//! Planejador: traduz uma `Ordem` em um `Plano` a partir do catálogo fixo de roteiros,
//! com dependências explícitas e chaves de trava por recurso (nota, paciente, agenda).

use uuid::Uuid;

use crate::dominio::tipos::{AcaoFiscal, Ordem, Passo, Plano, Roteiro, StatusExecucao};

pub fn planejar_ordem(ordem: &Ordem) -> Plano {
    let nota_ref = ordem
        .payload
        .get("nota_id")
        .or_else(|| ordem.payload.get("paciente"))
        .and_then(|v| v.as_str())
        .unwrap_or("padrao");

    let (roteiro, passos) = match ordem.acao {
        AcaoFiscal::Emitir => (
            Roteiro::CicloDeEmissao,
            vec![
                Passo {
                    id: "ler_agenda".into(),
                    tipo_executor: "agenda".into(),
                    depende_de: vec![],
                    status: StatusExecucao::Pendente,
                    recurso_trava: Some(format!("agenda:{}", ordem.assinante_id)),
                },
                Passo {
                    id: "ler_comprovantes".into(),
                    tipo_executor: "comprovantes".into(),
                    depende_de: vec![],
                    status: StatusExecucao::Pendente,
                    recurso_trava: None,
                },
                Passo {
                    id: "emitir_nfse".into(),
                    tipo_executor: "emissao".into(),
                    depende_de: vec!["ler_agenda".into(), "ler_comprovantes".into()],
                    status: StatusExecucao::Pendente,
                    recurso_trava: Some(format!("nota:{}:{}", ordem.assinante_id, nota_ref)),
                },
                Passo {
                    id: "enviar_nota".into(),
                    tipo_executor: "envio".into(),
                    depende_de: vec!["emitir_nfse".into()],
                    status: StatusExecucao::Pendente,
                    recurso_trava: Some(format!("nota:{}:{}", ordem.assinante_id, nota_ref)),
                },
            ],
        ),
        AcaoFiscal::Cancelar => (
            Roteiro::Cancelamento,
            vec![Passo {
                id: "cancelar_nfse".into(),
                tipo_executor: "emissao".into(),
                depende_de: vec![],
                status: StatusExecucao::Pendente,
                recurso_trava: Some(format!("nota:{}:{}", ordem.assinante_id, nota_ref)),
            }],
        ),
        AcaoFiscal::Reenviar => (
            Roteiro::Reenvio,
            vec![Passo {
                id: "reenviar_nfse".into(),
                tipo_executor: "envio".into(),
                depende_de: vec![],
                status: StatusExecucao::Pendente,
                recurso_trava: Some(format!("nota:{}:{}", ordem.assinante_id, nota_ref)),
            }],
        ),
        AcaoFiscal::Exportar => (
            Roteiro::Exportacao,
            vec![Passo {
                id: "exportar_lote".into(),
                tipo_executor: "fichas".into(),
                depende_de: vec![],
                status: StatusExecucao::Pendente,
                recurso_trava: None,
            }],
        ),
        AcaoFiscal::Ler | AcaoFiscal::Preparar | AcaoFiscal::Consultar | AcaoFiscal::EnviarTextoLivrePaciente => (
            Roteiro::Consulta,
            vec![Passo {
                id: "consultar_dados".into(),
                tipo_executor: "fichas".into(),
                depende_de: vec![],
                status: StatusExecucao::Pendente,
                recurso_trava: None,
            }],
        ),
    };

    Plano {
        id: Uuid::new_v4(),
        assinante_id: ordem.assinante_id,
        roteiro,
        status: StatusExecucao::Pendente,
        passos,
    }
}
