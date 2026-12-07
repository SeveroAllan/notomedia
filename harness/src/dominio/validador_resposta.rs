//! Validador determinístico da resposta composta pelo agente de chat.
//! Garante cobertura de atos obrigatórios, limite de bolhas, ausência de jargão
//! técnico, ausência de segredos e proíbe promessa de resultado não validado.

use std::collections::HashSet;

use crate::dominio::porta_regras::contem_segredo_colado;
use crate::dominio::tipos::{Ato, Obrigacao, Resposta, Resultado};

const JARGOES_PROIBIDOS: &[&str] = &[
    "erro 500",
    "http 500",
    "http 422",
    "job",
    "worker",
    "webhook",
    "api ",
    "stacktrace",
    "exception",
    "null pointer",
    "timeout de api",
    "banco de dados",
    "sql",
];

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ViolacaoResposta {
    QuantidadeBolhasInvalida(usize),
    BolhaVazia,
    AtoObrigatorioNaoCoberto(String),
    JargaoTecnico(String),
    SegredoVazado,
    ResultadoNaoValidadoComoConcluido(String),
    RepeticaoIdenticaAnterior,
    ReprovadoModeloLeve(String),
}

pub fn validar_resposta(
    resposta: &Resposta,
    atos: &[Ato],
    resultados_disponiveis: &[Resultado],
    ultima_resposta_enviada: Option<&str>,
) -> Vec<ViolacaoResposta> {
    let mut violacoes = Vec::new();
    let exige_resposta = atos.iter().any(|a| a.obrigacao != Obrigacao::Nenhuma);

    if exige_resposta && (resposta.bolhas.is_empty() || resposta.bolhas.len() > 3) {
        violacoes.push(ViolacaoResposta::QuantidadeBolhasInvalida(
            resposta.bolhas.len(),
        ));
    }
    if !exige_resposta && resposta.bolhas.len() > 3 {
        violacoes.push(ViolacaoResposta::QuantidadeBolhasInvalida(
            resposta.bolhas.len(),
        ));
    }

    let texto_completo = resposta.bolhas.join("\n");
    if resposta.bolhas.iter().any(|b| b.trim().is_empty()) {
        violacoes.push(ViolacaoResposta::BolhaVazia);
    }

    if let Some(anterior) = ultima_resposta_enviada {
        if !texto_completo.trim().is_empty()
            && texto_completo.trim().eq_ignore_ascii_case(anterior.trim())
        {
            violacoes.push(ViolacaoResposta::RepeticaoIdenticaAnterior);
        }
    }

    let cobertos: HashSet<&str> = resposta.cobre.iter().map(|c| c.ato_id.as_str()).collect();
    for ato in atos {
        if ato.obrigacao != Obrigacao::Nenhuma && !cobertos.contains(ato.id.as_str()) {
            violacoes.push(ViolacaoResposta::AtoObrigatorioNaoCoberto(ato.id.clone()));
        }
    }

    let lower = texto_completo.to_lowercase();
    for jargao in JARGOES_PROIBIDOS {
        if lower.contains(jargao) {
            violacoes.push(ViolacaoResposta::JargaoTecnico((*jargao).to_string()));
        }
    }

    if contem_segredo_colado(&texto_completo) {
        violacoes.push(ViolacaoResposta::SegredoVazado);
    }

    // Não pode marcar como "contado" um resultado inexistente ou ainda não validado
    // se a mensagem o apresentar como concluído sem ressalva.
    let texto_conclusivo = lower.contains("já emiti")
        || lower.contains("ja emiti")
        || lower.contains("nota emitida")
        || lower.contains("já enviei")
        || lower.contains("ja enviei");
    for res_id in &resposta.resultados_contados {
        if let Some(r) = resultados_disponiveis.iter().find(|r| &r.id == res_id) {
            if !r.validado && texto_conclusivo {
                violacoes.push(ViolacaoResposta::ResultadoNaoValidadoComoConcluido(
                    res_id.to_string(),
                ));
            }
        }
    }

    violacoes
}

pub fn resposta_fallback_segura(tem_saudacao: bool) -> Resposta {
    let texto = if tem_saudacao {
        "Oi! Já estou olhando isso e te respondo em seguida."
    } else {
        "Recebi aqui — já te respondo certinho."
    };
    Resposta {
        bolhas: vec![texto.to_string()],
        cobre: vec![],
        resultados_contados: vec![],
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::dominio::tipos::{RespostaDevida, TipoAto, TipoResultado, Urgencia};
    use chrono::Utc;
    use serde_json::json;
    use uuid::Uuid;

    fn ato(id: &str, tipo: TipoAto, obrigacao: Obrigacao) -> Ato {
        Ato {
            id: id.into(),
            msg_ids: vec!["m1".into()],
            tipo,
            obrigacao,
            resposta_devida: RespostaDevida::Responder,
            depende_de: None,
        }
    }

    #[test]
    fn detecta_ato_obrigatorio_esquecido_e_jargao() {
        let atos = vec![
            ato("a1", TipoAto::Cortesia, Obrigacao::CortesiaBreve),
            ato("a2", TipoAto::Pergunta, Obrigacao::Responder),
        ];
        let resp = Resposta {
            bolhas: vec!["Deu erro 500 na API ao consultar o valor.".into()],
            cobre: vec![crate::dominio::tipos::CoberturaAto {
                ato_id: "a2".into(),
                como: "respondeu valor".into(),
            }],
            resultados_contados: vec![],
        };
        let violacoes = validar_resposta(&resp, &atos, &[], None);
        assert!(violacoes.contains(&ViolacaoResposta::AtoObrigatorioNaoCoberto("a1".into())));
        assert!(violacoes
            .iter()
            .any(|v| matches!(v, ViolacaoResposta::JargaoTecnico(_))));
    }

    #[test]
    fn bloqueia_promessa_de_emissao_sem_resultado_validado() {
        let res_id = Uuid::new_v4();
        let res = Resultado {
            id: res_id,
            assinante_id: Uuid::new_v4(),
            tipo: TipoResultado::Achado,
            urgencia: Urgencia::Normal,
            validade: Utc::now(),
            validado: false,
            fatos: json!({ "paciente": "Maria" }),
            contado_em: None,
        };
        let atos = vec![ato("a1", TipoAto::Pedido, Obrigacao::Responder)];
        let resp = Resposta {
            bolhas: vec!["Pronto, já emiti a nota da Maria!".into()],
            cobre: vec![crate::dominio::tipos::CoberturaAto {
                ato_id: "a1".into(),
                como: "confirmou".into(),
            }],
            resultados_contados: vec![res_id],
        };
        let violacoes = validar_resposta(&resp, &atos, &[res], None);
        assert!(violacoes
            .iter()
            .any(|v| matches!(v, ViolacaoResposta::ResultadoNaoValidadoComoConcluido(_))));
    }

    #[test]
    fn aprova_resposta_natural_cobrindo_todos_os_atos() {
        let atos = vec![
            ato("a1", TipoAto::Saudacao, Obrigacao::CortesiaBreve),
            ato("a2", TipoAto::Pergunta, Obrigacao::Responder),
        ];
        let resp = Resposta {
            bolhas: vec!["Oi! Tudo ótimo por aqui. A nota da Maria ficou em R$ 350,00.".into()],
            cobre: vec![
                crate::dominio::tipos::CoberturaAto {
                    ato_id: "a1".into(),
                    como: "cumprimentou".into(),
                },
                crate::dominio::tipos::CoberturaAto {
                    ato_id: "a2".into(),
                    como: "informou valor".into(),
                },
            ],
            resultados_contados: vec![],
        };
        assert!(validar_resposta(&resp, &atos, &[], None).is_empty());
    }
}
