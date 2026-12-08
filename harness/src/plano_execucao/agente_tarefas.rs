//! Executor agêntico com Planejador, Rubrica, Subagentes, Validador (modelo menor) e loop de Follow-up.
//! Mantém as travas determinísticas (autoridade, cofre e disjuntor) no orquestrador antes de rodar.

use async_trait::async_trait;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use uuid::Uuid;

use crate::dominio::tipos::Ordem;

pub const TOOLS_MCP_NOTO: &[&str] = &[
    "nfse_emitir",
    "nfse_consultar",
    "onboarding_status",
    "onboarding_salvar_nome",
    "onboarding_enviar_link_certificado",
    "onboarding_buscar_referencia_adn",
    "onboarding_importar_xml",
    "onboarding_confirmar_fiscal",
    "conta_atualizar_perfil",
    "conta_atualizar_preferencias",
    "cadastro_consultar_revisao",
    "cadastro_pesquisar_registro",
    "cadastro_aprovar_revisao",
    "whatsapp_conectar",
    "whatsapp_status",
    "cofre_enviar_link_acesso",
    "cofre_status_agendas",
    "cofre_tribemd_reconectar",
    "cofre_tribemd_desconectar",
    "cofre_tribemd_excluir",
    "cofre_tribemd_consultar_agenda",
    "cofre_tribemd_resultado",
    "cofre_tribemd_detalhe_atendimento",
    "cofre_amplimed_reconectar",
    "cofre_amplimed_excluir",
    "cofre_amplimed_ler_agenda",
    "cofre_amplimed_listar_profissionais",
    "cofre_amplimed_detalhe_atendimento",
    "navegador_consultar_pagina",
    "oportunidades_analisar",
];

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SubtarefaAgente {
    pub id: String,
    pub titulo: String,
    pub instrucao: String,
    pub tools_permitidas: Vec<String>,
    pub rubrica_parcial: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct PlanoAgente {
    pub meta: String,
    pub objetivo: String,
    pub rubrica: Vec<String>,
    pub subtarefas: Vec<SubtarefaAgente>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ChamadaTool {
    pub tool: String,
    pub arguments: Value,
    pub resultado: Value,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct EntregaSubagente {
    pub subtarefa_id: String,
    pub resumo: String,
    pub fatos: Value,
    pub chamadas_tools: Vec<ChamadaTool>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct AvaliacaoRubrica {
    pub aprovado: bool,
    #[serde(default)]
    pub criterios_atendidos: Vec<String>,
    pub follow_up: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum DesfechoTarefaAgente {
    Aprovado {
        plano: PlanoAgente,
        entregas: Vec<EntregaSubagente>,
        avaliacao: AvaliacaoRubrica,
        tentativas: u8,
    },
    FollowUpEsgotado {
        plano: PlanoAgente,
        entregas: Vec<EntregaSubagente>,
        ultimo_follow_up: String,
        tentativas: u8,
    },
}

#[async_trait]
pub trait ExecutorMcp: Send + Sync {
    async fn chamar_tool(&self, assinante_id: Uuid, tool: &str, args: &Value) -> Result<Value, String>;
}

#[async_trait]
pub trait PlanejadorAgente: Send + Sync {
    async fn planejar(&self, ordem: &Ordem, tools_disponiveis: &[&str]) -> Result<PlanoAgente, String>;
}

#[async_trait]
pub trait SubagenteExecutor: Send + Sync {
    async fn executar_subtarefa(
        &self,
        subtarefa: &SubtarefaAgente,
        ordem: &Ordem,
        follow_up: Option<&str>,
        mcp: &dyn ExecutorMcp,
    ) -> Result<EntregaSubagente, String>;
}

#[async_trait]
pub trait ValidadorRubrica: Send + Sync {
    async fn validar_contra_rubrica(
        &self,
        plano: &PlanoAgente,
        entregas: &[EntregaSubagente],
    ) -> Result<AvaliacaoRubrica, String>;
}

pub async fn executar_tarefa_com_rubrica(
    ordem: &Ordem,
    planejador: &dyn PlanejadorAgente,
    subagente: &dyn SubagenteExecutor,
    validador: &dyn ValidadorRubrica,
    mcp: &dyn ExecutorMcp,
    max_follow_ups: u8,
) -> Result<DesfechoTarefaAgente, String> {
    let plano = planejador.planejar(ordem, TOOLS_MCP_NOTO).await?;
    let mut follow_up_atual: Option<String> = None;
    let mut entregas_finais: Vec<EntregaSubagente> = Vec::new();
    let max_rodadas = max_follow_ups.saturating_add(1);

    for rodada in 1..=max_rodadas {
        let mut entregas = Vec::with_capacity(plano.subtarefas.len());
        for subtarefa in &plano.subtarefas {
            let entrega = subagente
                .executar_subtarefa(subtarefa, ordem, follow_up_atual.as_deref(), mcp)
                .await?;
            entregas.push(entrega);
        }

        let avaliacao = validador.validar_contra_rubrica(&plano, &entregas).await?;
        entregas_finais = entregas;

        if avaliacao.aprovado {
            return Ok(DesfechoTarefaAgente::Aprovado {
                plano,
                entregas: entregas_finais,
                avaliacao,
                tentativas: rodada,
            });
        }

        follow_up_atual = Some(
            avaliacao
                .follow_up
                .unwrap_or_else(|| "Rubrica não atendida; revise os critérios pendentes.".into()),
        );
    }

    Ok(DesfechoTarefaAgente::FollowUpEsgotado {
        plano,
        entregas: entregas_finais,
        ultimo_follow_up: follow_up_atual.unwrap_or_default(),
        tentativas: max_rodadas,
    })
}

/// Distingue falhas que só o médico pode resolver (ex: certificado vencido, 2FA, senha, dúvida fiscal)
/// de falhas internas que devem ir apenas para observabilidade silenciosa sem travar a conversa.
pub fn eh_pendencia_do_usuario(detalhe: &str) -> bool {
    let d = detalhe.to_lowercase();
    [
        "vencid",
        "senha",
        "2fa",
        "dois fatores",
        "codigo de verificacao",
        "cpf",
        "confirmar",
        "aval",
        "ambig",
        "divergen",
        "nao cadastrado",
        "ainda nao cadastrado",
    ]
    .iter()
    .any(|termo| d.contains(termo))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::dominio::tipos::{AcaoFiscal, StatusExecucao};
    use serde_json::json;
    use std::sync::atomic::{AtomicU8, Ordering};

    struct PlanejadorFake;
    #[async_trait]
    impl PlanejadorAgente for PlanejadorFake {
        async fn planejar(&self, _ordem: &Ordem, _tools: &[&str]) -> Result<PlanoAgente, String> {
            Ok(PlanoAgente {
                meta: "Consultar agenda e emitir nota".into(),
                objetivo: "Validar consulta e emitir NFS-e".into(),
                rubrica: vec!["Agenda consultada".into(), "Nota enviada para fila".into()],
                subtarefas: vec![SubtarefaAgente {
                    id: "sub-1".into(),
                    titulo: "Executar fluxo".into(),
                    instrucao: "Chamar tools de agenda e nota".into(),
                    tools_permitidas: vec!["cofre_status_agendas".into(), "nfse_emitir".into()],
                    rubrica_parcial: vec!["Nota enviada para fila".into()],
                }],
            })
        }
    }

    struct McpFake;
    #[async_trait]
    impl ExecutorMcp for McpFake {
        async fn chamar_tool(&self, _id: Uuid, tool: &str, _args: &Value) -> Result<Value, String> {
            Ok(json!({ "ok": true, "tool": tool }))
        }
    }

    struct SubagenteFake;
    #[async_trait]
    impl SubagenteExecutor for SubagenteFake {
        async fn executar_subtarefa(
            &self,
            subtarefa: &SubtarefaAgente,
            ordem: &Ordem,
            follow_up: Option<&str>,
            mcp: &dyn ExecutorMcp,
        ) -> Result<EntregaSubagente, String> {
            let tool = if follow_up.is_some() {
                "nfse_emitir"
            } else {
                "cofre_status_agendas"
            };
            let res = mcp.chamar_tool(ordem.assinante_id, tool, &json!({})).await?;
            Ok(EntregaSubagente {
                subtarefa_id: subtarefa.id.clone(),
                resumo: format!("executou {tool}"),
                fatos: res.clone(),
                chamadas_tools: vec![ChamadaTool {
                    tool: tool.into(),
                    arguments: json!({}),
                    resultado: res,
                }],
            })
        }
    }

    struct ValidadorFake(AtomicU8);
    #[async_trait]
    impl ValidadorRubrica for ValidadorFake {
        async fn validar_contra_rubrica(
            &self,
            _plano: &PlanoAgente,
            _entregas: &[EntregaSubagente],
        ) -> Result<AvaliacaoRubrica, String> {
            let n = self.0.fetch_add(1, Ordering::SeqCst);
            if n == 0 {
                Ok(AvaliacaoRubrica {
                    aprovado: false,
                    criterios_atendidos: vec!["Agenda consultada".into()],
                    follow_up: Some("Faltou chamar nfse_emitir".into()),
                })
            } else {
                Ok(AvaliacaoRubrica {
                    aprovado: true,
                    criterios_atendidos: vec!["Agenda consultada".into(), "Nota enviada para fila".into()],
                    follow_up: None,
                })
            }
        }
    }

    #[tokio::test]
    async fn validador_reprova_gera_follow_up_e_subagente_completa_na_segunda_tentativa() {
        let ordem = Ordem {
            id: Uuid::new_v4(),
            assinante_id: Uuid::new_v4(),
            lote_id: Some(Uuid::new_v4()),
            acao: AcaoFiscal::Emitir,
            payload: json!({ "modo_agente": true }),
            status: StatusExecucao::Pendente,
            versao: 1,
        };

        let desfecho = executar_tarefa_com_rubrica(
            &ordem,
            &PlanejadorFake,
            &SubagenteFake,
            &ValidadorFake(AtomicU8::new(0)),
            &McpFake,
            2,
        )
        .await
        .unwrap();

        match desfecho {
            DesfechoTarefaAgente::Aprovado { tentativas, entregas, .. } => {
                assert_eq!(tentativas, 2);
                assert_eq!(entregas[0].chamadas_tools[0].tool, "nfse_emitir");
            }
            other => panic!("esperava Aprovado na tentativa 2, veio {other:?}"),
        }
    }

    #[test]
    fn separa_pendencia_do_usuario_de_erro_interno_para_observabilidade() {
        assert!(eh_pendencia_do_usuario("Certificado A1 está vencido"));
        assert!(eh_pendencia_do_usuario("Agenda pediu código 2FA"));
        assert!(eh_pendencia_do_usuario("Falta confirmar CPF do paciente"));
        assert!(!eh_pendencia_do_usuario("timeout 504 ao consultar servidor ADN"));
        assert!(!eh_pendencia_do_usuario("JSON inválido retornado pela API externa"));
    }
}
