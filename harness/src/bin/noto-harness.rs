//! Binário principal do Harness Noto:
//! inicializa pool Postgres, aplica migrações, sobe servidor HTTP Axum (webhook + health)
//! e executa as faixas de conversa (fechamento de lotes + chat) e execução (ordens).

use std::sync::Arc;
use std::time::Duration;

use sqlx::postgres::PgPoolOptions;
use sqlx::Row;
use tokio::net::TcpListener;
use tracing::{error, info, warn};
use uuid::Uuid;

use noto_harness::config::{ConfiguracaoHarness, LimitesOperacionais};
use noto_harness::dominio::autoridade::ContextoAutoridade;
use noto_harness::dominio::disjuntor::{ConsumoAtual, EstadoKillSwitch};
use noto_harness::dominio::tipos::{AcaoFiscal, PapelRemetente};
use noto_harness::infra::config_env::ConfigEnv;
use noto_harness::infra::evolution_client::EvolutionClient;
use noto_harness::infra::http_servidor::{criar_roteador, EstadoHttp};
use noto_harness::infra::ia_client::IaClient;
use noto_harness::infra::postgres::RepositorioPostgres;
use noto_harness::infra::servico_fiscal_client::ServicoFiscalClient;
use noto_harness::plano_conversa::agente_chat::processar_lote_fechado_com_validador;
use noto_harness::plano_execucao::orquestrador::{executar_ordem, ParametrosExecucao};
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

    let ia = Arc::new(IaClient::novo(
        &env.ia_base_url,
        &env.ia_api_key,
        &env.ia_modelo_compreensao,
        &env.ia_modelo_chat,
        &env.ia_modelo_validador,
    ));
    let evolution = Arc::new(EvolutionClient::novo(
        &env.evolution_api_url,
        &env.evolution_api_key,
        pool.clone(),
    ));
    let fiscal = Arc::new(ServicoFiscalClient::novo(
        &env.servico_fiscal_url,
        &env.servico_fiscal_token,
    ));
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

    // Worker da faixa de execução (consome ordens pendentes).
    {
        let pool_w = pool.clone();
        let repo_w = Arc::clone(&repo);
        let fiscal_w = Arc::clone(&fiscal);
        let rel_w = Arc::clone(&relogio);
        let limites = cfg.limites.clone();
        let emissoes_autonomia = cfg.emissoes_para_autonomia;
        tokio::spawn(async move {
            loop {
                if let Err(err) =
                    processar_ordens_pendentes(&pool_w, repo_w.as_ref(), fiscal_w.as_ref(), rel_w.as_ref(), &limites, emissoes_autonomia).await
                {
                    warn!("erro no loop de execução: {err}");
                }
                tokio::time::sleep(Duration::from_millis(500)).await;
            }
        });
    }

    let app = criar_roteador(EstadoHttp {
        repo_conversa: Arc::clone(&repo),
        repo_execucao: Arc::clone(&repo),
        relogio,
        segredo_webhook: env.evolution_webhook_secret,
        exigir_assinatura: env.webhook_exigir_assinatura,
        cfg_debounce: cfg.debounce,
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
    repo: &RepositorioPostgres,
    fiscal: &ServicoFiscalClient,
    relogio: &RelogioSistema,
    limites: &LimitesOperacionais,
    emissoes_autonomia: u32,
) -> Result<(), String> {
    let rows = sqlx::query(
        "SELECT DISTINCT assinante_id FROM ordens WHERE status = 'pendente' LIMIT 20",
    )
    .fetch_all(pool)
    .await
    .map_err(|e| e.to_string())?;

    for r in rows {
        let assinante_id: Uuid = r.get("assinante_id");
        let n_emissoes: i32 = sqlx::query_scalar(
            "SELECT n_emissoes_confirmadas FROM assinantes WHERE id = $1",
        )
        .bind(assinante_id)
        .fetch_optional(pool)
        .await
        .map_err(|e| e.to_string())?
        .unwrap_or(0);

        let ordens = repo.listar_ordens_ativas(assinante_id).await.map_err(|e| e.to_string())?;
        for mut ordem in ordens {
            if ordem.status != noto_harness::dominio::tipos::StatusExecucao::Pendente {
                continue;
            }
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
                limites: limites.clone(),
            };
            if let Err(err) =
                executar_ordem(&mut ordem, &params, repo, fiscal, fiscal, fiscal, relogio).await
            {
                warn!(ordem_id = %ordem.id, "ordem interrompida: {err}");
            }
        }
    }
    Ok(())
}

async fn sinal_encerramento() {
    let _ = tokio::signal::ctrl_c().await;
    info!("sinal de encerramento recebido, finalizando noto-harness");
}
