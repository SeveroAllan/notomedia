//! Testes de comportamento ponta a ponta cobrindo os critérios de aceite da seção 19.

use std::sync::Mutex;

use async_trait::async_trait;
use chrono::{Duration, Utc};
use serde_json::json;
use uuid::Uuid;

use noto_harness::config::ConfiguracaoHarness;
use noto_harness::dominio::tipos::{
    AcaoFiscal, Ato, CoberturaAto, Compreensao, Obrigacao, PedidoEstruturado, PerguntaPendente,
    Resposta, RespostaDevida, Resultado, RiscoCompreensao, TipoAto, TipoResultado, Urgencia,
};
use noto_harness::infra::memoria::RepositorioMemoria;
use noto_harness::plano_conversa::agente_chat::{processar_lote_fechado, DesfechoConversa};
use noto_harness::plano_conversa::modelos::{
    CanalWhatsapp, EntradaChat, EntradaCompreensao, ErroModelo, ModeloChat, ModeloCompreensao,
};
use noto_harness::portas::{RelogioSistema, RepositorioConversa, RepositorioExecucao};

struct CompFixa(Compreensao);
#[async_trait]
impl ModeloCompreensao for CompFixa {
    async fn compreender(&self, _: &EntradaCompreensao) -> Result<Compreensao, ErroModelo> {
        Ok(self.0.clone())
    }
}

struct ChatFixo(Resposta);
#[async_trait]
impl ModeloChat for ChatFixo {
    async fn compor(&self, _: &EntradaChat) -> Result<Resposta, ErroModelo> {
        Ok(self.0.clone())
    }
}

#[derive(Default)]
struct CanalCaptura(Mutex<Vec<(Uuid, String)>>);
#[async_trait]
impl CanalWhatsapp for CanalCaptura {
    async fn marcar_lida(&self, _: Uuid, _: &[String]) -> Result<(), String> {
        Ok(())
    }
    async fn enviar_digitando(&self, _: Uuid) -> Result<(), String> {
        Ok(())
    }
    async fn enviar_bolha(&self, assinante_id: Uuid, texto: &str) -> Result<(), String> {
        self.0.lock().unwrap().push((assinante_id, texto.to_string()));
        Ok(())
    }
}

#[tokio::test]
async fn criterio_1_lote_saudacao_cortesia_e_pergunta_cobre_todos_os_atos() {
    let repo = RepositorioMemoria::default();
    let assinante = Uuid::new_v4();
    let agora = Utc::now();
    let lote = repo.anexar_ou_abrir_lote(assinante, "m1", agora, agora).await.unwrap();
    let _ = repo.fechar_lotes_vencidos(agora).await.unwrap();

    let comp = CompFixa(Compreensao {
        lote_id: lote.id,
        atos: vec![
            Ato { id: "a1".into(), msg_ids: vec!["m1".into()], tipo: TipoAto::Saudacao, obrigacao: Obrigacao::CortesiaBreve, resposta_devida: RespostaDevida::CumprimentoBreve, depende_de: None },
            Ato { id: "a2".into(), msg_ids: vec!["m2".into()], tipo: TipoAto::Cortesia, obrigacao: Obrigacao::CortesiaBreve, resposta_devida: RespostaDevida::RetribuirCortesia, depende_de: None },
            Ato { id: "a3".into(), msg_ids: vec!["m3".into()], tipo: TipoAto::Pergunta, obrigacao: Obrigacao::Responder, resposta_devida: RespostaDevida::Responder, depende_de: None },
        ],
        pedidos: vec![],
        duvidas: vec![],
        risco: RiscoCompreensao::Nenhum,
    });
    let chat = ChatFixo(Resposta {
        bolhas: vec!["Oi! Tudo certo por aqui, e com você? A nota da Maria ficou em R$ 350,00.".into()],
        cobre: vec![
            CoberturaAto { ato_id: "a1".into(), como: "cumprimento".into() },
            CoberturaAto { ato_id: "a2".into(), como: "cortesia".into() },
            CoberturaAto { ato_id: "a3".into(), como: "valor da Maria".into() },
        ],
        resultados_contados: vec![],
    });
    let canal = CanalCaptura::default();

    let res = processar_lote_fechado(&lote, &repo, &repo, &comp, &chat, &canal, &RelogioSistema, &ConfiguracaoHarness::default())
        .await
        .unwrap();
    assert!(matches!(res, DesfechoConversa::Enviado { usou_fallback: false, .. }));
}

#[tokio::test]
async fn criterio_2_e_8_bom_dia_entrega_resultado_pronto_uma_unica_vez() {
    let repo = RepositorioMemoria::default();
    let assinante = Uuid::new_v4();
    let agora = Utc::now();
    let res_id = Uuid::new_v4();
    repo.gravar_resultado(&Resultado {
        id: res_id,
        assinante_id: assinante,
        tipo: TipoResultado::Concluido,
        urgencia: Urgencia::Normal,
        validade: agora + Duration::hours(6),
        validado: true,
        fatos: json!({ "paciente": "Maria", "valor_centavos": 35000 }),
        contado_em: None,
    })
    .await
    .unwrap();

    let lote = repo.anexar_ou_abrir_lote(assinante, "m1", agora, agora).await.unwrap();
    let _ = repo.fechar_lotes_vencidos(agora).await.unwrap();

    let comp = CompFixa(Compreensao {
        lote_id: lote.id,
        atos: vec![Ato { id: "a1".into(), msg_ids: vec!["m1".into()], tipo: TipoAto::Saudacao, obrigacao: Obrigacao::CortesiaBreve, resposta_devida: RespostaDevida::CumprimentoBreve, depende_de: None }],
        pedidos: vec![],
        duvidas: vec![],
        risco: RiscoCompreensao::Nenhum,
    });
    let chat = ChatFixo(Resposta {
        bolhas: vec!["Bom dia! Aproveito para avisar que a nota da Maria (R$ 350,00) já foi emitida.".into()],
        cobre: vec![CoberturaAto { ato_id: "a1".into(), como: "bom dia".into() }],
        resultados_contados: vec![res_id],
    });
    let canal = CanalCaptura::default();

    let _ = processar_lote_fechado(&lote, &repo, &repo, &comp, &chat, &canal, &RelogioSistema, &ConfiguracaoHarness::default())
        .await
        .unwrap();

    // Entrega única: resultado não volta a ser elegível.
    assert!(repo.listar_resultados_elegiveis(assinante, Utc::now()).await.unwrap().is_empty());
}

#[tokio::test]
async fn criterio_3_sim_com_pergunta_pendente_e_novo_pedido_em_paralelo() {
    let repo = RepositorioMemoria::default();
    let assinante = Uuid::new_v4();
    let agora = Utc::now();
    let pergunta_id = Uuid::new_v4();
    repo.adicionar_pergunta_pendente(PerguntaPendente {
        id: pergunta_id,
        assinante_id: assinante,
        ordem_id: None,
        tipo_sim_nao: true,
        resumo: "Emitir nota da Marcela?".into(),
        expira_em: agora + Duration::hours(2),
    });

    let lote = repo.anexar_ou_abrir_lote(assinante, "m1", agora, agora).await.unwrap();
    let _ = repo.fechar_lotes_vencidos(agora).await.unwrap();

    let comp = CompFixa(Compreensao {
        lote_id: lote.id,
        atos: vec![
            Ato { id: "a1".into(), msg_ids: vec!["m1".into()], tipo: TipoAto::Aprovacao, obrigacao: Obrigacao::Responder, resposta_devida: RespostaDevida::ConfirmarMinimo, depende_de: Some(pergunta_id.to_string()) },
            Ato { id: "a2".into(), msg_ids: vec!["m2".into()], tipo: TipoAto::Pedido, obrigacao: Obrigacao::Responder, resposta_devida: RespostaDevida::ConfirmarEAgir, depende_de: None },
        ],
        pedidos: vec![PedidoEstruturado {
            id: "p-joana".into(),
            acao: AcaoFiscal::Consultar,
            parametros: json!({ "paciente": "Joana" }),
            referencia_ordem_id: None,
        }],
        duvidas: vec![],
        risco: RiscoCompreensao::Nenhum,
    });
    let chat = ChatFixo(Resposta {
        bolhas: vec!["Combinado, sigo com a da Marcela. E já estou olhando a da Joana pra você.".into()],
        cobre: vec![
            CoberturaAto { ato_id: "a1".into(), como: "confirmou Marcela".into() },
            CoberturaAto { ato_id: "a2".into(), como: "abriu consulta Joana".into() },
        ],
        resultados_contados: vec![],
    });
    let canal = CanalCaptura::default();

    let res = processar_lote_fechado(&lote, &repo, &repo, &comp, &chat, &canal, &RelogioSistema, &ConfiguracaoHarness::default())
        .await
        .unwrap();
    match res {
        DesfechoConversa::Enviado { ordens_criadas, .. } => assert_eq!(ordens_criadas.len(), 1),
        outro => panic!("esperava Enviado, veio {outro:?}"),
    }
}

#[tokio::test]
async fn criterio_4_obrigado_sem_obrigacao_evita_loop_de_gentilezas() {
    let repo = RepositorioMemoria::default();
    let assinante = Uuid::new_v4();
    let agora = Utc::now();
    let lote = repo.anexar_ou_abrir_lote(assinante, "m1", agora, agora).await.unwrap();
    let _ = repo.fechar_lotes_vencidos(agora).await.unwrap();

    let comp = CompFixa(Compreensao {
        lote_id: lote.id,
        atos: vec![Ato { id: "a1".into(), msg_ids: vec!["m1".into()], tipo: TipoAto::Agradecimento, obrigacao: Obrigacao::Nenhuma, resposta_devida: RespostaDevida::Nenhuma, depende_de: None }],
        pedidos: vec![],
        duvidas: vec![],
        risco: RiscoCompreensao::Nenhum,
    });
    let chat = ChatFixo(Resposta { bolhas: vec![], cobre: vec![], resultados_contados: vec![] });
    let canal = CanalCaptura::default();

    let res = processar_lote_fechado(&lote, &repo, &repo, &comp, &chat, &canal, &RelogioSistema, &ConfiguracaoHarness::default())
        .await
        .unwrap();
    assert_eq!(res, DesfechoConversa::SemRespostaNecessaria);
    assert!(canal.0.lock().unwrap().is_empty());
}

#[tokio::test]
async fn criterio_11_dois_assinantes_simultaneos_sem_bloqueio_mutuo() {
    let repo = RepositorioMemoria::default();
    let a1 = Uuid::new_v4();
    let a2 = Uuid::new_v4();
    let agora = Utc::now();

    let l1 = repo.anexar_ou_abrir_lote(a1, "m1", agora, agora).await.unwrap();
    let l2 = repo.anexar_ou_abrir_lote(a2, "m2", agora, agora).await.unwrap();
    let _ = repo.fechar_lotes_vencidos(agora).await.unwrap();

    let mk_comp = |lote_id| CompFixa(Compreensao {
        lote_id,
        atos: vec![Ato { id: "a1".into(), msg_ids: vec!["m".into()], tipo: TipoAto::Saudacao, obrigacao: Obrigacao::CortesiaBreve, resposta_devida: RespostaDevida::CumprimentoBreve, depende_de: None }],
        pedidos: vec![],
        duvidas: vec![],
        risco: RiscoCompreensao::Nenhum,
    });
    let mk_chat = || ChatFixo(Resposta {
        bolhas: vec!["Oi!".into()],
        cobre: vec![CoberturaAto { ato_id: "a1".into(), como: "cumprimento".into() }],
        resultados_contados: vec![],
    });
    let canal = CanalCaptura::default();
    let cfg = ConfiguracaoHarness::default();
    let (c1, c2) = (mk_comp(l1.id), mk_comp(l2.id));
    let (ch1, ch2) = (mk_chat(), mk_chat());

    let (r1, r2) = tokio::join!(
        processar_lote_fechado(&l1, &repo, &repo, &c1, &ch1, &canal, &RelogioSistema, &cfg),
        processar_lote_fechado(&l2, &repo, &repo, &c2, &ch2, &canal, &RelogioSistema, &cfg),
    );
    assert!(matches!(r1.unwrap(), DesfechoConversa::Enviado { .. }));
    assert!(matches!(r2.unwrap(), DesfechoConversa::Enviado { .. }));
    assert_eq!(canal.0.lock().unwrap().len(), 2);
}
