//! Orquestração do plano de conversa:
//! - Roda compreensão em paralelo com a leitura de contexto.
//! - Aplica travas determinísticas (aprovação sem pergunta pendente vira reação; segredo nunca é repetido).
//! - Interrompe e descarta o raciocínio se chegar mensagem nova antes do envio (substituição).
//! - Valida resposta (até 2 regenerações → fallback seguro) e grava ordens na ponte.

use thiserror::Error;
use uuid::Uuid;

use crate::config::ConfiguracaoHarness;
use crate::dominio::debounce::{avaliar_interrupcao_raciocinio, AcaoConcorrenciaRaciocinio};
use crate::dominio::maquina_plano::aplicar_modificacao_ordem;
use crate::dominio::tipos::{
    Compreensao, Lote, Obrigacao, Ordem, Resposta, RespostaDevida, StatusExecucao, TipoAto,
};
use crate::dominio::validador_resposta::{resposta_fallback_segura, validar_resposta};
use crate::plano_conversa::modelos::{
    CanalWhatsapp, EntradaChat, EntradaCompreensao, ErroModelo, ModeloChat, ModeloCompreensao,
    ValidadorModeloLeve,
};
use crate::portas::{ErroRepositorio, Relogio, RepositorioConversa, RepositorioExecucao};

#[derive(Debug, Error)]
pub enum ErroPlanoConversa {
    #[error("erro de repositório: {0}")]
    Repositorio(#[from] ErroRepositorio),
    #[error("erro de modelo: {0}")]
    Modelo(#[from] ErroModelo),
    #[error("erro no canal WhatsApp: {0}")]
    Canal(String),
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum DesfechoConversa {
    DescartadoPorNovaMensagem,
    SemRespostaNecessaria,
    Enviado {
        resposta: Resposta,
        regeneracoes: u8,
        usou_fallback: bool,
        ordens_criadas: Vec<Uuid>,
        ordens_modificadas: Vec<Uuid>,
    },
}

/// Normalização determinística pós-compreensão (seção 6):
/// - Aprovação/recusa sem pergunta pendente vira Reação (sem obrigação).
pub fn normalizar_compreensao(compreensao: &mut Compreensao, ha_pergunta_pendente: bool) {
    if ha_pergunta_pendente {
        return;
    }
    for ato in &mut compreensao.atos {
        if matches!(ato.tipo, TipoAto::Aprovacao | TipoAto::Recusa) {
            ato.tipo = TipoAto::Reacao;
            ato.obrigacao = Obrigacao::Nenhuma;
            ato.resposta_devida = RespostaDevida::Nenhuma;
            ato.depende_de = None;
        }
    }
}

pub async fn processar_lote_fechado<RC, RE, MC, MCh, CW>(
    lote: &Lote,
    repo_conversa: &RC,
    repo_execucao: &RE,
    modelo_compreensao: &MC,
    modelo_chat: &MCh,
    canal: &CW,
    relogio: &dyn Relogio,
    cfg: &ConfiguracaoHarness,
) -> Result<DesfechoConversa, ErroPlanoConversa>
where
    RC: RepositorioConversa,
    RE: RepositorioExecucao,
    MC: ModeloCompreensao,
    MCh: ModeloChat,
    CW: CanalWhatsapp,
{
    processar_lote_fechado_com_validador(
        lote,
        repo_conversa,
        repo_execucao,
        modelo_compreensao,
        modelo_chat,
        None,
        canal,
        relogio,
        cfg,
    )
    .await
}

pub async fn processar_lote_fechado_com_validador<RC, RE, MC, MCh, CW>(
    lote: &Lote,
    repo_conversa: &RC,
    repo_execucao: &RE,
    modelo_compreensao: &MC,
    modelo_chat: &MCh,
    validador_modelo: Option<&dyn ValidadorModeloLeve>,
    canal: &CW,
    relogio: &dyn Relogio,
    cfg: &ConfiguracaoHarness,
) -> Result<DesfechoConversa, ErroPlanoConversa>
where
    RC: RepositorioConversa,
    RE: RepositorioExecucao,
    MC: ModeloCompreensao,
    MCh: ModeloChat,
    CW: CanalWhatsapp,
{
    let agora = relogio.agora();
    let versao_inicio = lote.versao;

    // Leituras iniciais para compreensão + contexto em paralelo (seção 13).
    let (textos_res, perguntas_res, resultados_res, ordens_res, ultima_res) = tokio::join!(
        repo_conversa.listar_textos_do_lote(lote.id),
        repo_conversa.listar_perguntas_pendentes(lote.assinante_id, agora),
        repo_execucao.listar_resultados_elegiveis(lote.assinante_id, agora),
        repo_execucao.listar_ordens_ativas(lote.assinante_id),
        repo_conversa.ultima_resposta_enviada(lote.assinante_id),
    );

    let textos = textos_res?;
    let perguntas = perguntas_res?;
    let resultados = resultados_res?;
    let mut ordens_ativas = ordens_res?;
    let ultima_resposta = ultima_res?;

    let entrada_comp = EntradaCompreensao {
        lote_id: lote.id,
        mensagens: textos,
        perguntas_pendentes: perguntas.clone(),
    };
    let mut compreensao = modelo_compreensao.compreender(&entrada_comp).await?;
    normalizar_compreensao(&mut compreensao, !perguntas.is_empty());

    // Checagem 1 de interrupção: chegou mensagem nova durante a compreensão?
    if deve_interromper(repo_conversa, lote.assinante_id, lote.id, versao_inicio).await? {
        return Ok(DesfechoConversa::DescartadoPorNovaMensagem);
    }

    repo_conversa
        .salvar_compreensao(lote.assinante_id, &compreensao)
        .await?;

    let exige_resposta = compreensao
        .atos
        .iter()
        .any(|a| a.obrigacao != Obrigacao::Nenhuma)
        || !resultados.is_empty();

    if !exige_resposta && compreensao.pedidos.is_empty() {
        return Ok(DesfechoConversa::SemRespostaNecessaria);
    }

    let tem_saudacao = compreensao
        .atos
        .iter()
        .any(|a| matches!(a.tipo, TipoAto::Saudacao | TipoAto::Cortesia));

    // Loop de composição + validação determinística (até max_regeneracoes_resposta).
    let mut violacoes = Vec::new();
    let mut regeneracoes = 0u8;
    let mut resposta_final = None;
    let mut usou_fallback = false;

    for tentativa in 0..=cfg.limites.max_regeneracoes_resposta {
        if deve_interromper(repo_conversa, lote.assinante_id, lote.id, versao_inicio).await? {
            return Ok(DesfechoConversa::DescartadoPorNovaMensagem);
        }
        let entrada_chat = EntradaChat {
            tom: cfg.tom_padrao.clone(),
            lote_id: lote.id,
            compreensao: compreensao.clone(),
            resultados_elegiveis: resultados.clone(),
            ordens_ativas: ordens_ativas.clone(),
            ultima_resposta: ultima_resposta.clone(),
            violacoes_anteriores: violacoes.clone(),
        };
        let candidata = modelo_chat.compor(&entrada_chat).await?;
        violacoes = validar_resposta(
            &candidata,
            &compreensao.atos,
            &resultados,
            ultima_resposta.as_deref(),
        );
        if violacoes.is_empty() {
            if let Some(vm) = validador_modelo {
                violacoes = vm.avaliar(&entrada_chat, &candidata).await?;
            }
        }
        if violacoes.is_empty() {
            resposta_final = Some(candidata);
            regeneracoes = tentativa;
            break;
        }
        regeneracoes = tentativa;
    }

    let resposta = match resposta_final {
        Some(r) => r,
        None => {
            usou_fallback = true;
            resposta_fallback_segura(tem_saudacao)
        }
    };

    // Checagem 2 de interrupção (última barreira antes de enviar ao WhatsApp).
    if deve_interromper(repo_conversa, lote.assinante_id, lote.id, versao_inicio).await? {
        return Ok(DesfechoConversa::DescartadoPorNovaMensagem);
    }

    // Envio reativo direto (seção 7.6): marcar lida -> digitando -> bolhas.
    if !resposta.bolhas.is_empty() {
        canal
            .marcar_lida(lote.assinante_id, &lote.msg_ids)
            .await
            .map_err(ErroPlanoConversa::Canal)?;
        canal
            .enviar_digitando(lote.assinante_id)
            .await
            .map_err(ErroPlanoConversa::Canal)?;
        for bolha in &resposta.bolhas {
            canal
                .enviar_bolha(lote.assinante_id, bolha)
                .await
                .map_err(ErroPlanoConversa::Canal)?;
        }
    }

    repo_conversa
        .registrar_resposta_enviada(lote.assinante_id, lote.id, &resposta, relogio.agora())
        .await?;

    if !resposta.resultados_contados.is_empty() {
        repo_execucao
            .marcar_resultados_contados(
                lote.assinante_id,
                &resposta.resultados_contados,
                relogio.agora(),
            )
            .await?;
    }

    // Ponte conversa -> execução: cria novas ordens ou modifica ordem ativa.
    let mut ordens_criadas = Vec::new();
    let mut ordens_modificadas = Vec::new();
    for pedido in &compreensao.pedidos {
        if let Some(ref_id) = pedido.referencia_ordem_id {
            if let Some(ordem) = ordens_ativas.iter_mut().find(|o| o.id == ref_id) {
                if aplicar_modificacao_ordem(ordem, &pedido.parametros).is_ok() {
                    repo_execucao.atualizar_ordem(ordem).await?;
                    ordens_modificadas.push(ordem.id);
                    continue;
                }
            }
        }
        let nova = Ordem {
            id: Uuid::new_v4(),
            assinante_id: lote.assinante_id,
            lote_id: Some(lote.id),
            acao: pedido.acao,
            status: StatusExecucao::Pendente,
            payload: pedido.parametros.clone(),
            versao: 1,
        };
        repo_execucao.criar_ordem(&nova).await?;
        ordens_criadas.push(nova.id);
    }

    Ok(DesfechoConversa::Enviado {
        resposta,
        regeneracoes,
        usou_fallback,
        ordens_criadas,
        ordens_modificadas,
    })
}

async fn deve_interromper<RC: RepositorioConversa>(
    repo_conversa: &RC,
    assinante_id: Uuid,
    lote_id: Uuid,
    versao_inicio: u64,
) -> Result<bool, ErroRepositorio> {
    let (versao_atual, novo_aberto) = repo_conversa
        .buscar_versao_lote_e_novo_aberto(assinante_id, lote_id)
        .await?;
    Ok(avaliar_interrupcao_raciocinio(versao_inicio, versao_atual, novo_aberto, false)
        == AcaoConcorrenciaRaciocinio::InterromperEFundir)
}

#[cfg(test)]
mod tests {
    use std::sync::{Arc, Mutex};

    use async_trait::async_trait;
    use chrono::{Duration, Utc};
    use serde_json::json;

    use super::*;
    use crate::dominio::tipos::{
        AcaoFiscal, Ato, CoberturaAto, PedidoEstruturado, RiscoCompreensao, StatusLote,
    };
    use crate::infra::memoria::RepositorioMemoria;
    use crate::portas::RelogioSistema;

    struct FakeCompreensao(Compreensao);
    #[async_trait]
    impl ModeloCompreensao for FakeCompreensao {
        async fn compreender(&self, _e: &EntradaCompreensao) -> Result<Compreensao, ErroModelo> {
            Ok(self.0.clone())
        }
    }

    struct FakeChat {
        respostas: Mutex<Vec<Resposta>>,
        ao_compor: Option<Box<dyn Fn() + Send + Sync>>,
    }
    #[async_trait]
    impl ModeloChat for FakeChat {
        async fn compor(&self, _e: &EntradaChat) -> Result<Resposta, ErroModelo> {
            if let Some(cb) = &self.ao_compor {
                cb();
            }
            let mut fila = self.respostas.lock().unwrap();
            if fila.len() > 1 {
                Ok(fila.remove(0))
            } else {
                Ok(fila[0].clone())
            }
        }
    }

    #[derive(Default)]
    struct FakeCanal {
        enviadas: Mutex<Vec<String>>,
    }
    #[async_trait]
    impl CanalWhatsapp for FakeCanal {
        async fn marcar_lida(&self, _: Uuid, _: &[String]) -> Result<(), String> {
            Ok(())
        }
        async fn enviar_digitando(&self, _: Uuid) -> Result<(), String> {
            Ok(())
        }
        async fn enviar_bolha(&self, _: Uuid, texto: &str) -> Result<(), String> {
            self.enviadas.lock().unwrap().push(texto.to_string());
            Ok(())
        }
    }

    #[tokio::test]
    async fn criterio_9_ok_sem_pergunta_pendente_vira_reacao_sem_resposta() {
        let repo = RepositorioMemoria::default();
        let assinante = Uuid::new_v4();
        let agora = Utc::now();
        let lote = repo
            .anexar_ou_abrir_lote(assinante, "m1", agora, agora)
            .await
            .unwrap();
        let _ = repo.fechar_lotes_vencidos(agora).await.unwrap();

        let comp = FakeCompreensao(Compreensao {
            lote_id: lote.id,
            atos: vec![Ato {
                id: "a1".into(),
                msg_ids: vec!["m1".into()],
                tipo: TipoAto::Aprovacao,
                obrigacao: Obrigacao::Responder,
                resposta_devida: RespostaDevida::ConfirmarMinimo,
                depende_de: None,
            }],
            pedidos: vec![],
            duvidas: vec![],
            risco: RiscoCompreensao::Nenhum,
        });
        let chat = FakeChat {
            respostas: Mutex::new(vec![Resposta {
                bolhas: vec!["nao deveria enviar".into()],
                cobre: vec![],
                resultados_contados: vec![],
            }]),
            ao_compor: None,
        };
        let canal = FakeCanal::default();

        let desfecho = processar_lote_fechado(
            &lote,
            &repo,
            &repo,
            &comp,
            &chat,
            &canal,
            &RelogioSistema,
            &ConfiguracaoHarness::default(),
        )
        .await
        .unwrap();

        assert_eq!(desfecho, DesfechoConversa::SemRespostaNecessaria);
        assert!(canal.enviadas.lock().unwrap().is_empty());
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn criterio_10_mensagem_nova_durante_composicao_descarta_resposta() {
        let repo = Arc::new(RepositorioMemoria::default());
        let assinante = Uuid::new_v4();
        let agora = Utc::now();
        let mut lote = repo
            .anexar_ou_abrir_lote(assinante, "m1", agora, agora)
            .await
            .unwrap();
        let _ = repo.fechar_lotes_vencidos(agora).await.unwrap();
        lote.status = StatusLote::Fechado;

        let comp = FakeCompreensao(Compreensao {
            lote_id: lote.id,
            atos: vec![Ato {
                id: "a1".into(),
                msg_ids: vec!["m1".into()],
                tipo: TipoAto::Pergunta,
                obrigacao: Obrigacao::Responder,
                resposta_devida: RespostaDevida::Responder,
                depende_de: None,
            }],
            pedidos: vec![],
            duvidas: vec![],
            risco: RiscoCompreensao::Nenhum,
        });

        let repo_clone = Arc::clone(&repo);
        let chat = FakeChat {
            respostas: Mutex::new(vec![Resposta {
                bolhas: vec!["Resposta antiga que deve ser descartada.".into()],
                cobre: vec![CoberturaAto {
                    ato_id: "a1".into(),
                    como: "respondeu".into(),
                }],
                resultados_contados: vec![],
            }]),
            ao_compor: Some(Box::new(move || {
                // Simula chegada de mensagem nova enquanto o chat compõe.
                let r = Arc::clone(&repo_clone);
                tokio::task::block_in_place(move || {
                    tokio::runtime::Handle::current().block_on(async move {
                        let _ = r
                            .anexar_ou_abrir_lote(assinante, "m2", Utc::now(), Utc::now() + Duration::seconds(2))
                            .await;
                    });
                });
            })),
        };
        let canal = FakeCanal::default();

        let desfecho = processar_lote_fechado(
            &lote,
            repo.as_ref(),
            repo.as_ref(),
            &comp,
            &chat,
            &canal,
            &RelogioSistema,
            &ConfiguracaoHarness::default(),
        )
        .await
        .unwrap();

        assert_eq!(desfecho, DesfechoConversa::DescartadoPorNovaMensagem);
        assert!(canal.enviadas.lock().unwrap().is_empty());
    }

    #[tokio::test]
    async fn criterio_1_e_6_regenera_jargao_e_modifica_ordem_em_andamento() {
        let repo = RepositorioMemoria::default();
        let assinante = Uuid::new_v4();
        let agora = Utc::now();
        let ordem_id = Uuid::new_v4();
        repo.criar_ordem(&Ordem {
            id: ordem_id,
            assinante_id: assinante,
            lote_id: None,
            acao: AcaoFiscal::Emitir,
            status: StatusExecucao::Rodando,
            payload: json!({ "paciente": "Maria", "valor_centavos": 35000 }),
            versao: 1,
        })
        .await
        .unwrap();

        let lote = repo
            .anexar_ou_abrir_lote(assinante, "m1", agora, agora)
            .await
            .unwrap();
        let _ = repo.fechar_lotes_vencidos(agora).await.unwrap();

        let comp = FakeCompreensao(Compreensao {
            lote_id: lote.id,
            atos: vec![Ato {
                id: "a1".into(),
                msg_ids: vec!["m1".into()],
                tipo: TipoAto::Correcao,
                obrigacao: Obrigacao::Responder,
                resposta_devida: RespostaDevida::ConfirmarEAgir,
                depende_de: None,
            }],
            pedidos: vec![PedidoEstruturado {
                id: "p1".into(),
                acao: AcaoFiscal::Emitir,
                parametros: json!({ "valor_centavos": 20000 }),
                referencia_ordem_id: Some(ordem_id),
            }],
            duvidas: vec![],
            risco: RiscoCompreensao::Nenhum,
        });

        // 1ª tentativa tem jargão ("worker"), 2ª passa limpa.
        let chat = FakeChat {
            respostas: Mutex::new(vec![
                Resposta {
                    bolhas: vec!["Atualizei no worker para 200.".into()],
                    cobre: vec![CoberturaAto {
                        ato_id: "a1".into(),
                        como: "confirmou".into(),
                    }],
                    resultados_contados: vec![],
                },
                Resposta {
                    bolhas: vec!["Anotado — ajustei o valor da nota da Maria para R$ 200,00.".into()],
                    cobre: vec![CoberturaAto {
                        ato_id: "a1".into(),
                        como: "confirmou ajuste".into(),
                    }],
                    resultados_contados: vec![],
                },
            ]),
            ao_compor: None,
        };
        let canal = FakeCanal::default();

        let desfecho = processar_lote_fechado(
            &lote,
            &repo,
            &repo,
            &comp,
            &chat,
            &canal,
            &RelogioSistema,
            &ConfiguracaoHarness::default(),
        )
        .await
        .unwrap();

        match desfecho {
            DesfechoConversa::Enviado {
                regeneracoes,
                usou_fallback,
                ordens_modificadas,
                ..
            } => {
                assert_eq!(regeneracoes, 1);
                assert!(!usou_fallback);
                assert_eq!(ordens_modificadas, vec![ordem_id]);
            }
            outro => panic!("esperava Enviado, veio {outro:?}"),
        }
        let ordens = repo.listar_ordens_ativas(assinante).await.unwrap();
        assert_eq!(ordens[0].payload["valor_centavos"], 20000);
        assert_eq!(ordens[0].versao, 2);
    }

    struct FakeValidadorLeve;
    #[async_trait]
    impl ValidadorModeloLeve for FakeValidadorLeve {
        async fn avaliar(
            &self,
            _: &EntradaChat,
            candidata: &Resposta,
        ) -> Result<Vec<crate::dominio::validador_resposta::ViolacaoResposta>, ErroModelo> {
            if candidata.bolhas[0].contains("formulário") {
                Ok(vec![
                    crate::dominio::validador_resposta::ViolacaoResposta::ReprovadoModeloLeve(
                        "soou robotizado".into(),
                    ),
                ])
            } else {
                Ok(vec![])
            }
        }
    }

    #[tokio::test]
    async fn validador_modelo_leve_reprova_e_regenera() {
        let repo = RepositorioMemoria::default();
        let assinante = Uuid::new_v4();
        let agora = Utc::now();
        let lote = repo.anexar_ou_abrir_lote(assinante, "m1", agora, agora).await.unwrap();
        let _ = repo.fechar_lotes_vencidos(agora).await.unwrap();

        let comp = FakeCompreensao(Compreensao {
            lote_id: lote.id,
            atos: vec![Ato {
                id: "a1".into(),
                msg_ids: vec!["m1".into()],
                tipo: TipoAto::Pergunta,
                obrigacao: Obrigacao::Responder,
                resposta_devida: RespostaDevida::Responder,
                depende_de: None,
            }],
            pedidos: vec![],
            duvidas: vec![],
            risco: RiscoCompreensao::Nenhum,
        });
        let chat = FakeChat {
            respostas: Mutex::new(vec![
                Resposta {
                    bolhas: vec!["Resposta em formato de formulário.".into()],
                    cobre: vec![CoberturaAto { ato_id: "a1".into(), como: "respondeu".into() }],
                    resultados_contados: vec![],
                },
                Resposta {
                    bolhas: vec!["A nota da Maria já está em R$ 350,00.".into()],
                    cobre: vec![CoberturaAto { ato_id: "a1".into(), como: "respondeu natural".into() }],
                    resultados_contados: vec![],
                },
            ]),
            ao_compor: None,
        };
        let canal = FakeCanal::default();

        let desfecho = processar_lote_fechado_com_validador(
            &lote,
            &repo,
            &repo,
            &comp,
            &chat,
            Some(&FakeValidadorLeve),
            &canal,
            &RelogioSistema,
            &ConfiguracaoHarness::default(),
        )
        .await
        .unwrap();

        assert!(matches!(
            desfecho,
            DesfechoConversa::Enviado { regeneracoes: 1, usou_fallback: false, .. }
        ));
    }
}
