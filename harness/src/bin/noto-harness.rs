//! Binário principal do Harness Noto:
//! inicializa pool Postgres, aplica migrações, sobe servidor HTTP Axum (webhook + health)
//! e executa as faixas de conversa (fechamento de lotes + chat) e execução (ordens).

use std::collections::HashMap;
use std::sync::Arc;
use std::time::Duration;

use sqlx::postgres::PgPoolOptions;
use sqlx::Row;
use tokio::net::TcpListener;
use tokio::sync::Semaphore;
use tracing::{error, info, warn};
use uuid::Uuid;

use noto_harness::config::{ConfiguracaoHarness, LimitesOperacionais};
use noto_harness::dominio::autoridade::{avaliar_autoridade, ContextoAutoridade, DecisaoAutoridade};
use noto_harness::dominio::disjuntor::{verificar_limites_e_kill_switch, ConsumoAtual, EstadoKillSwitch};
use noto_harness::dominio::tipos::{
    AcaoFiscal, Compreensao, Ordem, PapelRemetente, Resultado, RiscoCompreensao, StatusExecucao,
    TipoResultado, Urgencia,
};
use noto_harness::infra::config_env::ConfigEnv;
use noto_harness::infra::evolution_client::EvolutionClient;
use noto_harness::infra::http_servidor::{criar_roteador, EstadoHttp, EventoCadastro};
use noto_harness::infra::ia_client::IaClient;
use noto_harness::infra::postgres::RepositorioPostgres;
use noto_harness::infra::servico_fiscal_client::ServicoFiscalClient;
use noto_harness::plano_conversa::agente_chat::processar_lote_fechado_com_validador;
use noto_harness::plano_conversa::modelos::{CanalWhatsapp, EntradaChat, ModeloChat};
use noto_harness::plano_execucao::agente_tarefas::{
    eh_pendencia_do_usuario, executar_tarefa_com_rubrica, DesfechoTarefaAgente,
};
use noto_harness::plano_execucao::orquestrador::{executar_ordem, ParametrosExecucao};
use noto_harness::plano_execucao::proatividade::{
    aplicar_regra_silencio, avaliar_onboarding_rapido, converter_decisao_ia, AvaliadorProativoIa,
    DecisaoProativa, TarefaAgendada,
};
use noto_harness::portas::{Relogio, RelogioSistema, RepositorioConversa, RepositorioExecucao};

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    tracing_subscriber::fmt()
        .with_env_filter(std::env::var("RUST_LOG").unwrap_or_else(|_| "info".into()))
        .init();

    let env = ConfigEnv::carregar()?;
    let cfg = ConfiguracaoHarness::default();

    let pool = PgPoolOptions::new()
        .max_connections(15)
        .connect(&env.database_url)
        .await?;

    let repo = Arc::new(RepositorioPostgres::novo(pool.clone()));
    repo.executar_migracoes().await?;
    info!("migrações aplicadas com sucesso");

    let ia = Arc::new(
        IaClient::novo(
            &env.ia_base_url,
            &env.ia_api_key,
            &env.ia_modelo_compreensao,
            &env.ia_modelo_chat,
            &env.ia_modelo_validador,
        )
        .com_observabilidade(pool.clone()),
    );
    let evolution = Arc::new(EvolutionClient::novo(
        &env.evolution_api_url,
        &env.evolution_api_key,
        pool.clone(),
    ));
    let fiscal = Arc::new(
        ServicoFiscalClient::novo(&env.servico_fiscal_url, &env.servico_fiscal_token)
            .com_observabilidade(pool.clone()),
    );
    let relogio = Arc::new(RelogioSistema);

    // Worker da faixa de conversa (fecha lotes vencidos e processa em paralelo por assinante).
    {
        let repo_w = Arc::clone(&repo);
        let ia_w = Arc::clone(&ia);
        let evo_w = Arc::clone(&evolution);
        let rel_w = Arc::clone(&relogio);
        let cfg_w = cfg.clone();
        tokio::spawn(async move {
            loop {
                match repo_w.fechar_lotes_vencidos(rel_w.agora()).await {
                    Ok(lotes) => {
                        for lote in lotes {
                            let (r, i, e, rl, c) = (
                                Arc::clone(&repo_w),
                                Arc::clone(&ia_w),
                                Arc::clone(&evo_w),
                                Arc::clone(&rel_w),
                                cfg_w.clone(),
                            );
                            tokio::spawn(async move {
                                if let Err(err) = processar_lote_fechado_com_validador(
                                    &lote,
                                    r.as_ref(),
                                    r.as_ref(),
                                    i.as_ref(),
                                    i.as_ref(),
                                    Some(i.as_ref()),
                                    e.as_ref(),
                                    rl.as_ref(),
                                    &c,
                                )
                                .await
                                {
                                    warn!(lote_id = %lote.id, "erro ao processar lote: {err}");
                                }
                            });
                        }
                    }
                    Err(err) => error!("erro ao fechar lotes vencidos: {err}"),
                }
                tokio::time::sleep(Duration::from_millis(300)).await;
            }
        });
    }

    // Worker da faixa de execução (consome ordens pendentes e entrega resultados no WhatsApp em paralelo).
    {
        let pool_w = pool.clone();
        let repo_w = Arc::clone(&repo);
        let fiscal_w = Arc::clone(&fiscal);
        let ia_w = Arc::clone(&ia);
        let evo_w = Arc::clone(&evolution);
        let rel_w = Arc::clone(&relogio);
        let semaforo = Arc::new(Semaphore::new(8));
        let limites = cfg.limites.clone();
        let emissoes_autonomia = cfg.emissoes_para_autonomia;
        tokio::spawn(async move {
            loop {
                if let Err(err) = processar_ordens_pendentes(
                    &pool_w,
                    &repo_w,
                    &fiscal_w,
                    &ia_w,
                    &rel_w,
                    &semaforo,
                    &limites,
                    emissoes_autonomia,
                )
                .await
                {
                    warn!("erro no loop de execução: {err}");
                }
                if let Err(err) =
                    entregar_resultados_pendentes(&pool_w, &ia_w, &evo_w, &rel_w, &semaforo).await
                {
                    warn!("erro ao entregar resultados proativos: {err}");
                }
                if let Err(err) =
                    processar_tarefas_proativas(&pool_w, &repo_w, &fiscal_w, &ia_w, &rel_w, &semaforo).await
                {
                    warn!("erro no loop de proatividade: {err}");
                }
                tokio::time::sleep(Duration::from_millis(500)).await;
            }
        });
    }

    let pool_cad = pool.clone();
    let evo_cad = Arc::clone(&evolution);
    let inst_assistente = env.evolution_assistant_instance.clone();
    let ao_cadastrar: noto_harness::infra::http_servidor::CallbackCadastro = Arc::new(move |ev: EventoCadastro| {
        let pool_c = pool_cad.clone();
        let evo_c = Arc::clone(&evo_cad);
        let inst = inst_assistente.clone();
        Box::pin(async move {
            sqlx::query(
                "INSERT INTO assinantes (id, nome) VALUES ($1, 'Médico(a)') ON CONFLICT (id) DO NOTHING",
            )
            .bind(ev.medico_id)
            .execute(&pool_c)
            .await
            .map_err(|e| e.to_string())?;

            sqlx::query(
                "INSERT INTO instancias_whatsapp (assinante_id, instancia_nome, numero_assinante, status_saude)
                 VALUES ($1, $2, $3, 'conectado')
                 ON CONFLICT DO NOTHING",
            )
            .bind(ev.medico_id)
            .bind(&inst)
            .bind(&ev.telefone)
            .execute(&pool_c)
            .await
            .map_err(|e| e.to_string())?;

            sqlx::query(
                "INSERT INTO estado_conversa (assinante_id, etapa_onboarding)
                 VALUES ($1, 'aguardando_nome')
                 ON CONFLICT (assinante_id) DO NOTHING",
            )
            .bind(ev.medico_id)
            .execute(&pool_c)
            .await
            .map_err(|e| e.to_string())?;

            sqlx::query(
                "INSERT INTO tarefas_agendadas (assinante_id, tipo, regras, proxima_checagem_em)
                 VALUES ($1, 'acompanhar_onboarding', '{\"janela_silencio_horas\": 12}'::jsonb, now() + interval '4 hours')
                 ON CONFLICT (assinante_id, tipo) DO NOTHING",
            )
            .bind(ev.medico_id)
            .execute(&pool_c)
            .await
            .map_err(|e| e.to_string())?;

            if ev.eh_novo_usuario {
                for bolha in noto_harness::dominio::onboarding::mensagens_boas_vindas() {
                    let _ = evo_c.enviar_digitando(ev.medico_id).await;
                    evo_c.enviar_bolha(ev.medico_id, bolha).await?;
                }
            } else {
                let _ = evo_c.enviar_digitando(ev.medico_id).await;
                evo_c
                    .enviar_bolha(ev.medico_id, "Oi, Noto aqui! Que bom ter você de volta. Como posso te ajudar hoje?")
                    .await?;
            }
            Ok(())
        })
    });

    let app = criar_roteador(EstadoHttp {
        repo_conversa: Arc::clone(&repo),
        repo_execucao: Arc::clone(&repo),
        relogio,
        segredo_webhook: env.evolution_webhook_secret,
        exigir_assinatura: env.webhook_exigir_assinatura,
        cfg_debounce: cfg.debounce,
        harness_token: env.servico_fiscal_token,
        ao_cadastrar: Some(ao_cadastrar),
    });

    let addr = format!("0.0.0.0:{}", env.port);
    let listener = TcpListener::bind(&addr).await?;
    info!("noto-harness ouvindo em {addr}");

    axum::serve(listener, app)
        .with_graceful_shutdown(sinal_encerramento())
        .await?;

    Ok(())
}

async fn processar_ordens_pendentes(
    pool: &sqlx::PgPool,
    repo: &Arc<RepositorioPostgres>,
    fiscal: &Arc<ServicoFiscalClient>,
    ia: &Arc<IaClient>,
    relogio: &Arc<RelogioSistema>,
    semaforo: &Arc<Semaphore>,
    limites: &LimitesOperacionais,
    emissoes_autonomia: u32,
) -> Result<(), String> {
    let rows = sqlx::query(
        "UPDATE ordens
         SET status = 'rodando', atualizado_em = now()
         WHERE id IN (
             SELECT id FROM ordens
             WHERE status = 'pendente'
             ORDER BY criado_em ASC
             LIMIT 20
             FOR UPDATE SKIP LOCKED
         )
         RETURNING id, assinante_id, lote_id, acao, payload, versao",
    )
    .fetch_all(pool)
    .await
    .map_err(|e| e.to_string())?;

    for r in rows {
        let ordem_id: Uuid = r.get("id");
        let assinante_id: Uuid = r.get("assinante_id");
        let lote_id: Option<Uuid> = r.get("lote_id");
        let acao_str: String = r.get("acao");
        let acao: AcaoFiscal = serde_json::from_value(serde_json::Value::String(acao_str))
            .unwrap_or(AcaoFiscal::Consultar);
        let payload: serde_json::Value = r.get("payload");
        let versao: i64 = r.get("versao");

        let mut ordem = Ordem {
            id: ordem_id,
            assinante_id,
            lote_id,
            acao,
            status: StatusExecucao::Pendente,
            payload,
            versao: versao.max(1) as u64,
        };

        let permit = Arc::clone(semaforo).acquire_owned().await.map_err(|e| e.to_string())?;
        let pool_t = pool.clone();
        let repo_t = Arc::clone(repo);
        let fiscal_t = Arc::clone(fiscal);
        let ia_t = Arc::clone(ia);
        let rel_t = Arc::clone(relogio);
        let limites_t = limites.clone();

        tokio::spawn(async move {
            let _permit = permit;
            let n_emissoes: i32 = sqlx::query_scalar(
                "SELECT n_emissoes_confirmadas FROM assinantes WHERE id = $1",
            )
            .bind(assinante_id)
            .fetch_optional(&pool_t)
            .await
            .ok()
            .flatten()
            .unwrap_or(0);

            let params = ParametrosExecucao {
                worker_id: "worker-principal",
                autoridade: ContextoAutoridade {
                    acao: ordem.acao,
                    origem: PapelRemetente::Assinante,
                    emissoes_confirmadas_sem_correcao: n_emissoes.max(0) as u32,
                    limite_emissoes_autonomia: emissoes_autonomia,
                    caso_novo_ou_ambiguo: ordem.acao == AcaoFiscal::Cancelar,
                    possui_regra_permanente_correspondente: false,
                },
                kill_switch: EstadoKillSwitch::default(),
                consumo: ConsumoAtual::default(),
                limites: limites_t,
            };

            if ordem.payload.get("modo_agente").and_then(|v| v.as_bool()).unwrap_or(false) {
                if verificar_limites_e_kill_switch(ordem.acao, &params.kill_switch, &params.consumo, &params.limites).is_err()
                    || matches!(avaliar_autoridade(&params.autoridade), DecisaoAutoridade::Proibido)
                {
                    ordem.status = StatusExecucao::Cancelado;
                    let _ = repo_t.atualizar_ordem(&ordem).await;
                    return;
                }
                let agora = rel_t.agora();
                match executar_tarefa_com_rubrica(&ordem, ia_t.as_ref(), ia_t.as_ref(), ia_t.as_ref(), fiscal_t.as_ref(), 2).await {
                    Ok(DesfechoTarefaAgente::Aprovado { plano, entregas, avaliacao, tentativas }) => {
                        let _ = sqlx::query(
                            "INSERT INTO obs_eventos (harness_slug, assinante_id, tipo, nome, status, detalhe)
                             VALUES ('noto-fiscal', $1, 'eval', $2, $3, $4)",
                        )
                        .bind(ordem.assinante_id)
                        .bind(&plano.meta)
                        .bind(if tentativas > 1 { "follow_up" } else { "ok" })
                        .bind(serde_json::json!({ "tentativas": tentativas, "criterios": avaliacao.criterios_atendidos }))
                        .execute(&pool_t)
                        .await;
                        ordem.status = StatusExecucao::Validado;
                        let _ = repo_t.atualizar_ordem(&ordem).await;
                        let _ = repo_t.gravar_resultado(&Resultado {
                            id: Uuid::new_v4(),
                            assinante_id: ordem.assinante_id,
                            tipo: TipoResultado::Concluido,
                            urgencia: Urgencia::Normal,
                            validade: agora + chrono::Duration::hours(24),
                            validado: true,
                            fatos: serde_json::json!({
                                "ordem_id": ordem.id,
                                "meta": plano.meta,
                                "rubrica": plano.rubrica,
                                "criterios_atendidos": avaliacao.criterios_atendidos,
                                "entregas": entregas,
                                "tentativas": tentativas
                            }),
                            contado_em: None,
                        }).await;
                    }
                    Ok(DesfechoTarefaAgente::FollowUpEsgotado { plano, entregas, ultimo_follow_up, tentativas }) => {
                        if eh_pendencia_do_usuario(&ultimo_follow_up) {
                            ordem.status = StatusExecucao::AguardandoUsuario;
                            let _ = repo_t.atualizar_ordem(&ordem).await;
                            let _ = repo_t.gravar_resultado(&Resultado {
                                id: Uuid::new_v4(),
                                assinante_id: ordem.assinante_id,
                                tipo: TipoResultado::PrecisaAval,
                                urgencia: Urgencia::Alta,
                                validade: agora + chrono::Duration::hours(24),
                                validado: false,
                                fatos: serde_json::json!({
                                    "ordem_id": ordem.id,
                                    "meta": plano.meta,
                                    "follow_up_pendente": ultimo_follow_up,
                                    "entregas": entregas,
                                    "tentativas": tentativas
                                }),
                                contado_em: None,
                            }).await;
                        } else {
                            // Falha interna após alternativas: envia só para observabilidade silenciosa sem incomodar o médico.
                            ordem.status = StatusExecucao::Falhou;
                            let _ = repo_t.atualizar_ordem(&ordem).await;
                            let _ = sqlx::query(
                                "INSERT INTO obs_eventos (harness_slug, assinante_id, tipo, nome, status, detalhe)
                                 VALUES ('noto-fiscal', $1, 'erro', $2, 'erro', $3)",
                            )
                            .bind(ordem.assinante_id)
                            .bind(&plano.meta)
                            .bind(serde_json::json!({ "tentativas": tentativas, "detalhe": ultimo_follow_up }))
                            .execute(&pool_t)
                            .await;
                            error!(
                                ordem_id = %ordem.id,
                                assinante_id = %ordem.assinante_id,
                                meta = %plano.meta,
                                tentativas = tentativas,
                                detalhe = %ultimo_follow_up,
                                "[OBSERVABILIDADE_NOTO] Tarefa falhou após alternativas; conversa mantida fluida"
                            );
                        }
                    }
                    Err(err) => {
                        ordem.status = StatusExecucao::Falhou;
                        let _ = repo_t.atualizar_ordem(&ordem).await;
                        warn!(ordem_id = %ordem.id, "falha na tarefa agêntica: {err}");
                    }
                }
                return;
            }

            if let Err(err) = executar_ordem(
                &mut ordem,
                &params,
                repo_t.as_ref(),
                fiscal_t.as_ref(),
                fiscal_t.as_ref(),
                fiscal_t.as_ref(),
                rel_t.as_ref(),
            )
            .await
            {
                warn!(ordem_id = %ordem.id, "ordem interrompida: {err}");
            }
        });
    }
    Ok(())
}

async fn entregar_resultados_pendentes(
    pool: &sqlx::PgPool,
    ia: &Arc<IaClient>,
    evo: &Arc<EvolutionClient>,
    relogio: &Arc<RelogioSistema>,
    semaforo: &Arc<Semaphore>,
) -> Result<(), String> {
    let agora = relogio.agora();
    let rows = sqlx::query(
        "UPDATE resultados
         SET contado_em = $1
         WHERE id IN (
             SELECT id FROM resultados
             WHERE contado_em IS NULL AND validade > $1
             ORDER BY urgencia DESC, criado_em ASC
             LIMIT 20
             FOR UPDATE SKIP LOCKED
         )
         RETURNING id, assinante_id, tipo, urgencia, validade, validado, fatos, contado_em",
    )
    .bind(agora)
    .fetch_all(pool)
    .await
    .map_err(|e| e.to_string())?;

    let mut por_assinante: HashMap<Uuid, Vec<Resultado>> = HashMap::new();
    for r in rows {
        let assinante_id: Uuid = r.get("assinante_id");
        let tipo_str: String = r.get("tipo");
        let urg_str: String = r.get("urgencia");
        let tipo = serde_json::from_value(serde_json::Value::String(tipo_str))
            .unwrap_or(TipoResultado::Concluido);
        let urgencia = serde_json::from_value(serde_json::Value::String(urg_str))
            .unwrap_or(Urgencia::Normal);
        por_assinante.entry(assinante_id).or_default().push(Resultado {
            id: r.get("id"),
            assinante_id,
            tipo,
            urgencia,
            validade: r.get("validade"),
            validado: r.get("validado"),
            fatos: r.get("fatos"),
            contado_em: r.get("contado_em"),
        });
    }

    for (assinante_id, resultados) in por_assinante {
        let permit = Arc::clone(semaforo).acquire_owned().await.map_err(|e| e.to_string())?;
        let pool_t = pool.clone();
        let ia_t = Arc::clone(ia);
        let evo_t = Arc::clone(evo);

        tokio::spawn(async move {
            let _permit = permit;
            let ids: Vec<Uuid> = resultados.iter().map(|r| r.id).collect();
            let lote_id = Uuid::new_v4();
            let entrada = EntradaChat {
                tom: "atencioso, simpático, direto e prestativo".into(),
                lote_id,
                compreensao: Compreensao {
                    lote_id,
                    atos: vec![],
                    pedidos: vec![],
                    duvidas: vec![],
                    risco: RiscoCompreensao::Nenhum,
                },
                resultados_elegiveis: resultados,
                ordens_ativas: vec![],
                ultima_resposta: None,
                violacoes_anteriores: vec![],
            };

            let mut enviou_alguma = false;
            if let Ok(resposta) = ia_t.compor(&entrada).await {
                for bolha in resposta.bolhas {
                    if !bolha.trim().is_empty() && evo_t.enviar_bolha(assinante_id, &bolha).await.is_ok() {
                        enviou_alguma = true;
                    }
                }
            }
            if !enviou_alguma {
                // Libera para nova tentativa caso IA ou WhatsApp falhem.
                let _ = sqlx::query("UPDATE resultados SET contado_em = NULL WHERE id = ANY($1)")
                    .bind(&ids)
                    .execute(&pool_t)
                    .await;
            }
        });
    }
    Ok(())
}

async fn processar_tarefas_proativas(
    pool: &sqlx::PgPool,
    repo: &Arc<RepositorioPostgres>,
    fiscal: &Arc<ServicoFiscalClient>,
    ia: &Arc<IaClient>,
    relogio: &Arc<RelogioSistema>,
    semaforo: &Arc<Semaphore>,
) -> Result<(), String> {
    let agora = relogio.agora();
    let rows = sqlx::query(
        "UPDATE tarefas_agendadas
         SET proxima_checagem_em = $1 + interval '15 minutes', atualizado_em = now()
         WHERE id IN (
             SELECT id FROM tarefas_agendadas
             WHERE ativo = true AND proxima_checagem_em <= $1
             ORDER BY proxima_checagem_em ASC
             LIMIT 20
             FOR UPDATE SKIP LOCKED
         )
         RETURNING id, assinante_id, tipo, regras, estado_entrega, proxima_checagem_em, ultimo_aviso_em, ativo",
    )
    .bind(agora)
    .fetch_all(pool)
    .await
    .map_err(|e| e.to_string())?;

    for r in rows {
        let tarefa = TarefaAgendada {
            id: r.get("id"),
            assinante_id: r.get("assinante_id"),
            tipo: r.get("tipo"),
            regras: r.get("regras"),
            estado_entrega: r.get("estado_entrega"),
            proxima_checagem_em: r.get("proxima_checagem_em"),
            ultimo_aviso_em: r.get("ultimo_aviso_em"),
            ativo: r.get("ativo"),
        };

        let permit = Arc::clone(semaforo).acquire_owned().await.map_err(|e| e.to_string())?;
        let pool_t = pool.clone();
        let repo_t = Arc::clone(repo);
        let fiscal_t = Arc::clone(fiscal);
        let ia_t = Arc::clone(ia);
        let rel_t = Arc::clone(relogio);

        tokio::spawn(async move {
            let _permit = permit;
            let agora_t = rel_t.agora();
            let status_json = match fiscal_t
                .chamar_mcp(tarefa.assinante_id, "onboarding_status", &serde_json::json!({}))
                .await
            {
                Ok(v) => v,
                Err(_) => return,
            };
            let agendas_json = fiscal_t
                .chamar_mcp(tarefa.assinante_id, "cofre_status_agendas", &serde_json::json!({}))
                .await
                .unwrap_or_else(|_| serde_json::json!({}));

            let fatos_atuais = serde_json::json!({
                "onboarding": status_json,
                "agendas": agendas_json
            });

            let decisao_bruta = match ia_t.avaliar_proatividade(&tarefa, &fatos_atuais, agora_t).await {
                Ok(ia_decisao) => converter_decisao_ia(ia_decisao, agora_t),
                Err(_) => avaliar_onboarding_rapido(&status_json, agora_t),
            };
            let decisao = aplicar_regra_silencio(&tarefa, decisao_bruta, agora_t);

            match decisao {
                DecisaoProativa::FicarQuieto { motivo, proxima_checagem } => {
                    let _ = sqlx::query(
                        "UPDATE tarefas_agendadas
                         SET proxima_checagem_em = $2,
                             estado_entrega = jsonb_build_object('ultima_checagem', $3::text, 'motivo', $4::text),
                             atualizado_em = now()
                         WHERE id = $1",
                    )
                    .bind(tarefa.id)
                    .bind(proxima_checagem)
                    .bind(agora_t.to_rfc3339())
                    .bind(motivo)
                    .execute(&pool_t)
                    .await;
                }
                DecisaoProativa::ExecutarNosBastidores { acao, payload, proxima_checagem } => {
                    let _ = repo_t
                        .criar_ordem(&Ordem {
                            id: Uuid::new_v4(),
                            assinante_id: tarefa.assinante_id,
                            lote_id: None,
                            acao,
                            status: StatusExecucao::Pendente,
                            payload,
                            versao: 1,
                        })
                        .await;
                    let _ = sqlx::query(
                        "UPDATE tarefas_agendadas
                         SET proxima_checagem_em = $2,
                             estado_entrega = jsonb_build_object('ultima_checagem', $3::text, 'acao', 'ordem_bastidores'),
                             atualizado_em = now()
                         WHERE id = $1",
                    )
                    .bind(tarefa.id)
                    .bind(proxima_checagem)
                    .bind(agora_t.to_rfc3339())
                    .execute(&pool_t)
                    .await;
                }
                DecisaoProativa::AvisarOuPerguntar { tipo, urgencia, fatos, proxima_checagem } => {
                    let _ = repo_t
                        .gravar_resultado(&Resultado {
                            id: Uuid::new_v4(),
                            assinante_id: tarefa.assinante_id,
                            tipo,
                            urgencia,
                            validade: agora_t + chrono::Duration::hours(24),
                            validado: true,
                            fatos,
                            contado_em: None,
                        })
                        .await;
                    let _ = sqlx::query(
                        "UPDATE tarefas_agendadas
                         SET proxima_checagem_em = $2,
                             ultimo_aviso_em = $3,
                             estado_entrega = jsonb_build_object('ultima_checagem', $3::text, 'acao', 'aviso_enviado'),
                             atualizado_em = now()
                         WHERE id = $1",
                    )
                    .bind(tarefa.id)
                    .bind(proxima_checagem)
                    .bind(agora_t)
                    .execute(&pool_t)
                    .await;
                }
            }
        });
    }
    Ok(())
}

async fn sinal_encerramento() {
    let _ = tokio::signal::ctrl_c().await;
    info!("sinal de encerramento recebido, finalizando noto-harness");
}
