//! Orquestrador do plano de execução:
//! - Aplica autoridade, limites/disjuntor e saúde do cofre em CÓDIGO.
//! - Executa passos independentes em paralelo e serializa conflitos via trava de recurso.
//! - Valida saídas de forma independente antes de gravar `Resultado` para o chat.

use async_trait::async_trait;
use chrono::Duration;
use serde_json::{json, Value};
use thiserror::Error;
use uuid::Uuid;

use crate::config::LimitesOperacionais;
use crate::dominio::autoridade::{avaliar_autoridade, ContextoAutoridade, DecisaoAutoridade};
use crate::dominio::disjuntor::{
    verificar_limites_e_kill_switch, ConsumoAtual, EstadoKillSwitch, MotivoBloqueio,
};
use crate::dominio::maquina_plano::{passos_prontos_para_execucao, transicionar_status};
use crate::dominio::tipos::{
    Ordem, Passo, Resultado, StatusExecucao, TipoResultado, Urgencia,
};
use crate::plano_execucao::planejador::planejar_ordem;
use crate::portas::{ErroRepositorio, Relogio, RepositorioExecucao};

#[derive(Debug, Error)]
pub enum ErroExecucao {
    #[error("erro de repositório: {0}")]
    Repositorio(#[from] ErroRepositorio),
    #[error("bloqueado pelo disjuntor/kill switch: {0:?}")]
    Bloqueado(MotivoBloqueio),
    #[error("recurso ocupado por outra execução: {0}")]
    RecursoOcupado(String),
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum SaidaExecutor {
    Concluido(Value),
    PrecisaPergunta { resumo: String, fatos: Value },
    Falhou(String),
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ProvaValidacao {
    pub validado: bool,
    pub fatos_confirmados: Value,
}

#[async_trait]
pub trait ExecutorPasso: Send + Sync {
    async fn executar(&self, ordem: &Ordem, passo: &Passo) -> SaidaExecutor;
}

#[async_trait]
pub trait ValidadorPasso: Send + Sync {
    async fn validar(&self, ordem: &Ordem, passo: &Passo, fatos: &Value) -> ProvaValidacao;
}

/// O cofre nunca expõe o segredo aos agentes/executores — apenas metadados de disponibilidade.
#[async_trait]
pub trait CofreMetadados: Send + Sync {
    async fn credencial_disponivel(&self, assinante_id: Uuid) -> bool;
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum DesfechoExecucao {
    Proibido,
    AguardandoAval { resultado_id: Uuid },
    SemCredencial { resultado_id: Option<Uuid> },
    Concluido { resultado_id: Uuid, validado: bool },
    Falhou { resultado_id: Uuid },
}

pub struct ParametrosExecucao<'a> {
    pub worker_id: &'a str,
    pub autoridade: ContextoAutoridade,
    pub kill_switch: EstadoKillSwitch,
    pub consumo: ConsumoAtual,
    pub limites: LimitesOperacionais,
}

pub async fn executar_ordem<RE, EX, VL, CF>(
    ordem: &mut Ordem,
    params: &ParametrosExecucao<'_>,
    repo: &RE,
    executor: &EX,
    validador: &VL,
    cofre: &CF,
    relogio: &dyn Relogio,
) -> Result<DesfechoExecucao, ErroExecucao>
where
    RE: RepositorioExecucao,
    EX: ExecutorPasso,
    VL: ValidadorPasso,
    CF: CofreMetadados,
{
    verificar_limites_e_kill_switch(
        ordem.acao,
        &params.kill_switch,
        &params.consumo,
        &params.limites,
    )
    .map_err(ErroExecucao::Bloqueado)?;

    let agora = relogio.agora();

    // 1. Autoridade em código (seção 10).
    match avaliar_autoridade(&params.autoridade) {
        DecisaoAutoridade::Proibido => {
            ordem.status = StatusExecucao::Cancelado;
            repo.atualizar_ordem(ordem).await?;
            return Ok(DesfechoExecucao::Proibido);
        }
        DecisaoAutoridade::PedirAval => {
            ordem.status = StatusExecucao::AguardandoUsuario;
            repo.atualizar_ordem(ordem).await?;
            let res_id = Uuid::new_v4();
            repo.gravar_resultado(&Resultado {
                id: res_id,
                assinante_id: ordem.assinante_id,
                tipo: TipoResultado::PrecisaAval,
                urgencia: Urgencia::Normal,
                validade: agora + Duration::hours(24),
                validado: true,
                fatos: json!({ "ordem_id": ordem.id, "acao": ordem.acao, "payload": ordem.payload }),
                contado_em: None,
            })
            .await?;
            return Ok(DesfechoExecucao::AguardandoAval {
                resultado_id: res_id,
            });
        }
        DecisaoAutoridade::Autonomo | DecisaoAutoridade::AvisarDepois => {}
    }

    // 2. Saúde do cofre (seção 11 e critério 12): se revogado, marca "sem_credencial" e avisa 1 vez.
    if !cofre.credencial_disponivel(ordem.assinante_id).await {
        ordem.status = StatusExecucao::AguardandoUsuario;
        if let Some(obj) = ordem.payload.as_object_mut() {
            obj.insert("estado_credencial".into(), json!("sem_credencial"));
        }
        repo.atualizar_ordem(ordem).await?;

        let existentes = repo.listar_resultados_elegiveis(ordem.assinante_id, agora).await?;
        let ja_avisou = existentes
            .iter()
            .any(|r| r.fatos.get("motivo").and_then(|v| v.as_str()) == Some("sem_credencial"));
        if ja_avisou {
            return Ok(DesfechoExecucao::SemCredencial { resultado_id: None });
        }
        let res_id = Uuid::new_v4();
        repo.gravar_resultado(&Resultado {
            id: res_id,
            assinante_id: ordem.assinante_id,
            tipo: TipoResultado::PrecisaAval,
            urgencia: Urgencia::Alta,
            validade: agora + Duration::hours(48),
            validado: true,
            fatos: json!({ "motivo": "sem_credencial", "ordem_id": ordem.id }),
            contado_em: None,
        })
        .await?;
        return Ok(DesfechoExecucao::SemCredencial {
            resultado_id: Some(res_id),
        });
    }

    // 3. Instancia o plano e executa passos respeitando dependências e travas de recurso.
    let mut plano = planejar_ordem(ordem);
    plano.status = transicionar_status(plano.status, StatusExecucao::Rodando)
        .unwrap_or(StatusExecucao::Rodando);
    ordem.status = StatusExecucao::Rodando;
    repo.salvar_plano(&plano).await?;
    repo.atualizar_ordem(ordem).await?;

    let mut ultimo_fatos = json!({});
    let mut tudo_validado = true;

    loop {
        let prontos = passos_prontos_para_execucao(&plano);
        if prontos.is_empty() {
            break;
        }

        for passo_id in prontos {
            let idx = plano.passos.iter().position(|p| p.id == passo_id).unwrap();
            let passo_snapshot = plano.passos[idx].clone();

            if let Some(recurso) = &passo_snapshot.recurso_trava {
                let adquiriu = repo
                    .adquirir_trava(
                        recurso,
                        ordem.assinante_id,
                        params.worker_id,
                        relogio.agora(),
                        relogio.agora() + Duration::seconds(30),
                    )
                    .await?;
                if !adquiriu {
                    return Err(ErroExecucao::RecursoOcupado(recurso.clone()));
                }
            }

            plano.passos[idx].status = StatusExecucao::Rodando;
            let saida = executor.executar(ordem, &passo_snapshot).await;

            if let Some(recurso) = &passo_snapshot.recurso_trava {
                let _ = repo.liberar_trava(recurso, params.worker_id).await;
            }

            match saida {
                SaidaExecutor::Concluido(fatos) => {
                    let prova = validador.validar(ordem, &passo_snapshot, &fatos).await;
                    tudo_validado &= prova.validado;
                    ultimo_fatos = prova.fatos_confirmados;
                    plano.passos[idx].status = StatusExecucao::Validado;
                }
                SaidaExecutor::PrecisaPergunta { resumo, fatos } => {
                    plano.passos[idx].status = StatusExecucao::AguardandoUsuario;
                    plano.status = StatusExecucao::AguardandoUsuario;
                    ordem.status = StatusExecucao::AguardandoUsuario;
                    repo.salvar_plano(&plano).await?;
                    repo.atualizar_ordem(ordem).await?;

                    let res_id = Uuid::new_v4();
                    repo.gravar_resultado(&Resultado {
                        id: res_id,
                        assinante_id: ordem.assinante_id,
                        tipo: TipoResultado::Pergunta,
                        urgencia: Urgencia::Normal,
                        validade: relogio.agora() + Duration::hours(24),
                        validado: true,
                        fatos: json!({ "resumo": resumo, "detalhes": fatos }),
                        contado_em: None,
                    })
                    .await?;
                    return Ok(DesfechoExecucao::AguardandoAval {
                        resultado_id: res_id,
                    });
                }
                SaidaExecutor::Falhou(motivo) => {
                    plano.passos[idx].status = StatusExecucao::Falhou;
                    plano.status = StatusExecucao::Falhou;
                    ordem.status = StatusExecucao::Falhou;
                    repo.salvar_plano(&plano).await?;
                    repo.atualizar_ordem(ordem).await?;

                    let res_id = Uuid::new_v4();
                    repo.gravar_resultado(&Resultado {
                        id: res_id,
                        assinante_id: ordem.assinante_id,
                        tipo: TipoResultado::Falhou,
                        urgencia: Urgencia::Alta,
                        validade: relogio.agora() + Duration::hours(24),
                        validado: true,
                        fatos: json!({ "ordem_id": ordem.id, "motivo": motivo }),
                        contado_em: None,
                    })
                    .await?;
                    return Ok(DesfechoExecucao::Falhou {
                        resultado_id: res_id,
                    });
                }
            }
        }
    }

    plano.status = StatusExecucao::Validado;
    ordem.status = StatusExecucao::Validado;
    repo.salvar_plano(&plano).await?;
    repo.atualizar_ordem(ordem).await?;

    let res_id = Uuid::new_v4();
    repo.gravar_resultado(&Resultado {
        id: res_id,
        assinante_id: ordem.assinante_id,
        tipo: if tudo_validado {
            TipoResultado::Concluido
        } else {
            TipoResultado::Achado
        },
        urgencia: Urgencia::Normal,
        validade: relogio.agora() + Duration::hours(24),
        validado: tudo_validado,
        fatos: ultimo_fatos,
        contado_em: None,
    })
    .await?;

    Ok(DesfechoExecucao::Concluido {
        resultado_id: res_id,
        validado: tudo_validado,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::dominio::tipos::{AcaoFiscal, PapelRemetente};
    use crate::infra::memoria::RepositorioMemoria;
    use crate::portas::RelogioSistema;

    struct ExecOk;
    #[async_trait]
    impl ExecutorPasso for ExecOk {
        async fn executar(&self, ordem: &Ordem, passo: &Passo) -> SaidaExecutor {
            SaidaExecutor::Concluido(json!({ "passo": passo.id, "ordem": ordem.id }))
        }
    }

    struct ValidadorOk(bool);
    #[async_trait]
    impl ValidadorPasso for ValidadorOk {
        async fn validar(&self, _: &Ordem, _: &Passo, fatos: &Value) -> ProvaValidacao {
            ProvaValidacao {
                validado: self.0,
                fatos_confirmados: fatos.clone(),
            }
        }
    }

    struct CofreFixo(bool);
    #[async_trait]
    impl CofreMetadados for CofreFixo {
        async fn credencial_disponivel(&self, _: Uuid) -> bool {
            self.0
        }
    }

    fn params_com_emissoes(acao: AcaoFiscal, confirmadas: u32) -> ParametrosExecucao<'static> {
        ParametrosExecucao {
            worker_id: "w-1",
            autoridade: ContextoAutoridade {
                acao,
                origem: PapelRemetente::Assinante,
                emissoes_confirmadas_sem_correcao: confirmadas,
                limite_emissoes_autonomia: 3,
                caso_novo_ou_ambiguo: false,
                possui_regra_permanente_correspondente: false,
            },
            kill_switch: EstadoKillSwitch::default(),
            consumo: ConsumoAtual::default(),
            limites: LimitesOperacionais::default(),
        }
    }

    #[tokio::test]
    async fn criterio_5_emissao_autonoma_apos_3_e_cancelamento_pede_aval() {
        let repo = RepositorioMemoria::default();
        let assinante = Uuid::new_v4();

        let mut ordem_emitir = Ordem {
            id: Uuid::new_v4(),
            assinante_id: assinante,
            lote_id: None,
            acao: AcaoFiscal::Emitir,
            status: StatusExecucao::Pendente,
            payload: json!({ "paciente": "Maria" }),
            versao: 1,
        };
        repo.criar_ordem(&ordem_emitir).await.unwrap();
        let d1 = executar_ordem(
            &mut ordem_emitir,
            &params_com_emissoes(AcaoFiscal::Emitir, 3),
            &repo,
            &ExecOk,
            &ValidadorOk(true),
            &CofreFixo(true),
            &RelogioSistema,
        )
        .await
        .unwrap();
        assert!(matches!(d1, DesfechoExecucao::Concluido { validado: true, .. }));

        let mut ordem_cancelar = Ordem {
            id: Uuid::new_v4(),
            assinante_id: assinante,
            lote_id: None,
            acao: AcaoFiscal::Cancelar,
            status: StatusExecucao::Pendente,
            payload: json!({ "nota_id": "n-ontem" }),
            versao: 1,
        };
        repo.criar_ordem(&ordem_cancelar).await.unwrap();
        let d2 = executar_ordem(
            &mut ordem_cancelar,
            &params_com_emissoes(AcaoFiscal::Cancelar, 10),
            &repo,
            &ExecOk,
            &ValidadorOk(true),
            &CofreFixo(true),
            &RelogioSistema,
        )
        .await
        .unwrap();
        assert!(matches!(d2, DesfechoExecucao::AguardandoAval { .. }));
    }

    #[tokio::test]
    async fn criterio_12_cofre_apagado_marca_sem_credencial_e_avisa_uma_vez() {
        let repo = RepositorioMemoria::default();
        let assinante = Uuid::new_v4();

        let mut o1 = Ordem {
            id: Uuid::new_v4(),
            assinante_id: assinante,
            lote_id: None,
            acao: AcaoFiscal::Emitir,
            status: StatusExecucao::Pendente,
            payload: json!({ "paciente": "Maria" }),
            versao: 1,
        };
        let mut o2 = Ordem {
            id: Uuid::new_v4(),
            assinante_id: assinante,
            lote_id: None,
            acao: AcaoFiscal::Emitir,
            status: StatusExecucao::Pendente,
            payload: json!({ "paciente": "Joana" }),
            versao: 1,
        };
        repo.criar_ordem(&o1).await.unwrap();
        repo.criar_ordem(&o2).await.unwrap();

        let p = params_com_emissoes(AcaoFiscal::Emitir, 3);
        let d1 = executar_ordem(&mut o1, &p, &repo, &ExecOk, &ValidadorOk(true), &CofreFixo(false), &RelogioSistema)
            .await
            .unwrap();
        let d2 = executar_ordem(&mut o2, &p, &repo, &ExecOk, &ValidadorOk(true), &CofreFixo(false), &RelogioSistema)
            .await
            .unwrap();

        assert!(matches!(d1, DesfechoExecucao::SemCredencial { resultado_id: Some(_) }));
        assert!(matches!(d2, DesfechoExecucao::SemCredencial { resultado_id: None }));
        assert_eq!(o1.payload["estado_credencial"], "sem_credencial");
        assert_eq!(o2.payload["estado_credencial"], "sem_credencial");
    }

    #[tokio::test]
    async fn criterio_11_serializa_mesma_nota_quando_trava_esta_ocupada() {
        let repo = RepositorioMemoria::default();
        let assinante = Uuid::new_v4();
        let agora = chrono::Utc::now();

        // Outro worker já detém a trava da mesma nota.
        let chave = format!("nota:{assinante}:maria");
        assert!(repo
            .adquirir_trava(&chave, assinante, "outro-worker", agora, agora + Duration::seconds(30))
            .await
            .unwrap());

        let mut ordem = Ordem {
            id: Uuid::new_v4(),
            assinante_id: assinante,
            lote_id: None,
            acao: AcaoFiscal::Reenviar,
            status: StatusExecucao::Pendente,
            payload: json!({ "nota_id": "maria" }),
            versao: 1,
        };
        repo.criar_ordem(&ordem).await.unwrap();

        let err = executar_ordem(
            &mut ordem,
            &params_com_emissoes(AcaoFiscal::Reenviar, 3),
            &repo,
            &ExecOk,
            &ValidadorOk(true),
            &CofreFixo(true),
            &RelogioSistema,
        )
        .await
        .unwrap_err();
        assert!(matches!(err, ErroExecucao::RecursoOcupado(_)));
    }
}
