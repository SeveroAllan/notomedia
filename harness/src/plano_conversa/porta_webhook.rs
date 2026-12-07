//! Porta de entrada (webhook Evolution):
//! 1. Autentica o segredo em tempo constante sobre o corpo bruto ANTES de ler JSON.
//! 2. Resolve assinante e papel pela instância/número (nunca por texto).
//! 3. Ignora grupos, status, reações e protocolo; aplica válvula por assinante.
//! 4. Grava com idempotência; paciente vai direto como evidência; assinante/secretária
//!    entra no lote aberto (buffer no banco) renovando `fecha_em` e incrementando `versao`
//!    para interromper qualquer raciocínio em andamento.

use hmac::{Hmac, Mac};
use serde::Deserialize;
use sha2::Sha256;
use subtle::ConstantTimeEq;
use uuid::Uuid;

use crate::config::ConfiguracaoDebounce;
use crate::dominio::debounce::calcular_fecha_em;
use crate::dominio::porta_regras::{
    contem_segredo_colado, decidir_destino_entrada, DestinoEntrada, TipoEventoEntrada,
};
use crate::dominio::tipos::{AcaoFiscal, Ordem, PapelRemetente, StatusExecucao};
use crate::portas::{
    ErroRepositorio, MensagemEntradaRegistro, RegistroInstancia, Relogio, RepositorioConversa,
    RepositorioExecucao,
};

type HmacSha256 = Hmac<Sha256>;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ResultadoWebhook {
    NaoAutorizado,
    JsonInvalido,
    InstanciaDesconhecida,
    Ignorado,
    Duplicata,
    RetidoPorValvula,
    RejeitadoValvulaFechada,
    PresencaRenovada,
    SegredoRecusado { assinante_id: Uuid },
    EnfileiradoNoLote { assinante_id: Uuid, lote_id: Uuid, versao: u64 },
    EvidenciaEncaminhada { assinante_id: Uuid, ordem_id: Uuid },
}

#[derive(Debug, Deserialize)]
pub struct PayloadWebhookEvolution {
    pub instance: String,
    pub event: String,
    pub msg_id: String,
    pub remote_jid: String,
    pub sender_phone: Option<String>,
    pub text: Option<String>,
    pub has_media: Option<bool>,
    #[serde(default)]
    pub from_me: bool,
}

/// Aceita tanto o formato simplificado (testes) quanto o payload real da Evolution API v2.
pub fn parse_payload_evolution(corpo_bruto: &[u8]) -> Option<PayloadWebhookEvolution> {
    if let Ok(direto) = serde_json::from_slice::<PayloadWebhookEvolution>(corpo_bruto) {
        return Some(direto);
    }
    let val: serde_json::Value = serde_json::from_slice(corpo_bruto).ok()?;
    let instance = val.get("instance")?.as_str()?.to_string();
    let event = val
        .get("event")
        .and_then(|v| v.as_str())
        .unwrap_or("messages.upsert")
        .to_lowercase();
    let data = val.get("data")?;

    if event == "presence.update" {
        let remote_jid = data.get("id").and_then(|v| v.as_str()).unwrap_or("").to_string();
        let composing = data
            .get("presences")
            .and_then(|p| p.as_object())
            .map(|map| {
                map.values().any(|v| {
                    v.get("lastKnownPresence").and_then(|s| s.as_str()) == Some("composing")
                })
            })
            .unwrap_or(false);
        return Some(PayloadWebhookEvolution {
            instance,
            event: if composing { "presence.update".into() } else { "messages.protocol".into() },
            msg_id: format!("pres-{}", remote_jid),
            remote_jid,
            sender_phone: None,
            text: None,
            has_media: Some(false),
            from_me: false,
        });
    }

    let key = data.get("key")?;
    let from_me = key.get("fromMe").and_then(|v| v.as_bool()).unwrap_or(false);
    let msg_id = key.get("id").and_then(|v| v.as_str())?.to_string();
    let remote_jid = key.get("remoteJid").and_then(|v| v.as_str())?.to_string();
    let msg = data.get("message");
    let text = msg.and_then(|m| {
        m.get("conversation")
            .or_else(|| m.get("extendedTextMessage").and_then(|e| e.get("text")))
            .or_else(|| m.get("imageMessage").and_then(|e| e.get("caption")))
            .or_else(|| m.get("documentMessage").and_then(|e| e.get("caption")))
            .and_then(|v| v.as_str())
            .map(|s| s.to_string())
    });
    let has_media = msg
        .map(|m| {
            m.get("imageMessage").is_some()
                || m.get("documentMessage").is_some()
                || m.get("audioMessage").is_some()
                || m.get("videoMessage").is_some()
        })
        .unwrap_or(false);

    Some(PayloadWebhookEvolution {
        instance,
        event,
        msg_id,
        remote_jid,
        sender_phone: None,
        text,
        has_media: Some(has_media),
        from_me,
    })
}

/// Verifica assinatura HMAC-SHA256 (em hex, com ou sem prefixo `sha256=`) em tempo constante
/// sobre os bytes brutos recebidos no webhook.
pub fn autenticar_assinatura_bruta(
    corpo_bruto: &[u8],
    assinatura_header: Option<&str>,
    segredo: &str,
) -> bool {
    let Some(assinatura_raw) = assinatura_header else {
        return false;
    };
    let assinatura_hex = assinatura_raw
        .strip_prefix("sha256=")
        .unwrap_or(assinatura_raw)
        .trim();
    let Ok(assinatura_bytes) = hex::decode(assinatura_hex) else {
        return false;
    };
    let Ok(mut mac) = HmacSha256::new_from_slice(segredo.as_bytes()) else {
        return false;
    };
    mac.update(corpo_bruto);
    let esperado = mac.finalize().into_bytes();
    esperado.as_slice().ct_eq(assinatura_bytes.as_slice()).into()
}

pub fn resolver_papel_por_origem(inst: &RegistroInstancia, remote_jid: &str, sender_phone: Option<&str>) -> PapelRemetente {
    let numero = sender_phone
        .unwrap_or_else(|| remote_jid.split('@').next().unwrap_or(""))
        .chars()
        .filter(|c| c.is_ascii_digit())
        .collect::<String>();

    let norm = |s: &str| s.chars().filter(|c| c.is_ascii_digit()).collect::<String>();

    if !numero.is_empty() && numero == norm(&inst.numero_assinante) {
        return PapelRemetente::Assinante;
    }
    if !numero.is_empty() && inst.numeros_secretaria.iter().any(|n| norm(n) == numero) {
        return PapelRemetente::Secretaria;
    }
    if !numero.is_empty() {
        return PapelRemetente::Paciente;
    }
    PapelRemetente::Desconhecido
}

fn classificar_tipo_evento(event: &str, has_media: bool) -> TipoEventoEntrada {
    match event {
        "presence.update" | "composing" => TipoEventoEntrada::PresencaDigitando,
        "messages.reaction" => TipoEventoEntrada::Reacao,
        "messages.protocol" | "messages.update" => TipoEventoEntrada::Protocolo,
        _ if has_media => TipoEventoEntrada::MensagemMidia,
        _ => TipoEventoEntrada::MensagemTexto,
    }
}

pub async fn processar_webhook_bruto<RC, RE>(
    corpo_bruto: &[u8],
    assinatura_header: Option<&str>,
    segredo_webhook: &str,
    repo_conversa: &RC,
    repo_execucao: &RE,
    relogio: &dyn Relogio,
    cfg_debounce: &ConfiguracaoDebounce,
) -> Result<ResultadoWebhook, ErroRepositorio>
where
    RC: RepositorioConversa,
    RE: RepositorioExecucao,
{
    processar_webhook_com_opcoes(
        corpo_bruto,
        assinatura_header,
        segredo_webhook,
        true,
        repo_conversa,
        repo_execucao,
        relogio,
        cfg_debounce,
    )
    .await
}

pub async fn processar_webhook_com_opcoes<RC, RE>(
    corpo_bruto: &[u8],
    assinatura_header: Option<&str>,
    segredo_webhook: &str,
    exigir_assinatura: bool,
    repo_conversa: &RC,
    repo_execucao: &RE,
    relogio: &dyn Relogio,
    cfg_debounce: &ConfiguracaoDebounce,
) -> Result<ResultadoWebhook, ErroRepositorio>
where
    RC: RepositorioConversa,
    RE: RepositorioExecucao,
{
    if exigir_assinatura && !autenticar_assinatura_bruta(corpo_bruto, assinatura_header, segredo_webhook) {
        return Ok(ResultadoWebhook::NaoAutorizado);
    }
    let Some(payload) = parse_payload_evolution(corpo_bruto) else {
        return Ok(ResultadoWebhook::JsonInvalido);
    };
    if payload.from_me {
        return Ok(ResultadoWebhook::Ignorado);
    }

    let Some(inst) = repo_conversa
        .buscar_instancia_por_nome(&payload.instance)
        .await?
    else {
        return Ok(ResultadoWebhook::InstanciaDesconhecida);
    };

    let tipo_evento = classificar_tipo_evento(&payload.event, payload.has_media.unwrap_or(false));
    let papel = resolver_papel_por_origem(&inst, &payload.remote_jid, payload.sender_phone.as_deref());
    let destino = decidir_destino_entrada(tipo_evento, &payload.remote_jid, papel, inst.valvula);
    let agora = relogio.agora();

    match destino {
        DestinoEntrada::Ignorar => Ok(ResultadoWebhook::Ignorado),
        DestinoEntrada::RejeitarValvulaFechada => Ok(ResultadoWebhook::RejeitadoValvulaFechada),
        DestinoEntrada::ReterPorValvula => {
            let reg = montar_registro(&inst, &payload, papel, true, false, agora);
            let inseriu = repo_conversa.gravar_mensagem_idempotente(&reg, None).await?;
            if !inseriu {
                return Ok(ResultadoWebhook::Duplicata);
            }
            Ok(ResultadoWebhook::RetidoPorValvula)
        }
        DestinoEntrada::RenovarPresenca => {
            let tem_sim_nao = !repo_conversa
                .listar_perguntas_pendentes(inst.assinante_id, agora)
                .await?
                .is_empty();
            let novo_fecha = calcular_fecha_em(agora, agora, tem_sim_nao, cfg_debounce);
            let _ = repo_conversa
                .renovar_lote_por_digitando(inst.assinante_id, novo_fecha)
                .await?;
            Ok(ResultadoWebhook::PresencaRenovada)
        }
        DestinoEntrada::EvidenciaPlanejador => {
            let reg = montar_registro(&inst, &payload, papel, false, false, agora);
            let inseriu = repo_conversa.gravar_mensagem_idempotente(&reg, None).await?;
            if !inseriu {
                return Ok(ResultadoWebhook::Duplicata);
            }
            let ordem_id = Uuid::new_v4();
            let ordem = Ordem {
                id: ordem_id,
                assinante_id: inst.assinante_id,
                lote_id: None,
                acao: AcaoFiscal::Preparar,
                status: StatusExecucao::Pendente,
                payload: serde_json::json!({
                    "origem": "evidencia_paciente",
                    "msg_externa_id": payload.msg_id,
                    "remote_jid": payload.remote_jid,
                }),
                versao: 1,
            };
            repo_execucao.criar_ordem(&ordem).await?;
            Ok(ResultadoWebhook::EvidenciaEncaminhada {
                assinante_id: inst.assinante_id,
                ordem_id,
            })
        }
        DestinoEntrada::BufferChat => {
            let eh_segredo = payload
                .text
                .as_deref()
                .map(contem_segredo_colado)
                .unwrap_or(false);
            if eh_segredo {
                // Nunca persiste o segredo em texto puro no banco.
                let reg = montar_registro(&inst, &payload, papel, false, true, agora);
                let inseriu = repo_conversa.gravar_mensagem_idempotente(&reg, None).await?;
                if !inseriu {
                    return Ok(ResultadoWebhook::Duplicata);
                }
                return Ok(ResultadoWebhook::SegredoRecusado {
                    assinante_id: inst.assinante_id,
                });
            }

            let perguntas = repo_conversa
                .listar_perguntas_pendentes(inst.assinante_id, agora)
                .await?;
            let tem_sim_nao = perguntas.iter().any(|p| p.tipo_sim_nao);
            let fecha_em = calcular_fecha_em(agora, agora, tem_sim_nao, cfg_debounce);
            let lote = repo_conversa
                .anexar_ou_abrir_lote(inst.assinante_id, &payload.msg_id, agora, fecha_em)
                .await?;
            let reg = montar_registro(&inst, &payload, papel, false, false, agora);
            let inseriu = repo_conversa
                .gravar_mensagem_idempotente(&reg, Some(lote.id))
                .await?;
            if !inseriu {
                return Ok(ResultadoWebhook::Duplicata);
            }
            Ok(ResultadoWebhook::EnfileiradoNoLote {
                assinante_id: inst.assinante_id,
                lote_id: lote.id,
                versao: lote.versao,
            })
        }
    }
}

fn montar_registro(
    inst: &RegistroInstancia,
    payload: &PayloadWebhookEvolution,
    papel: PapelRemetente,
    retida: bool,
    segredo_removido: bool,
    agora: chrono::DateTime<chrono::Utc>,
) -> MensagemEntradaRegistro {
    MensagemEntradaRegistro {
        assinante_id: inst.assinante_id,
        instancia_id: inst.instancia_id,
        msg_externa_id: payload.msg_id.clone(),
        tipo: payload.event.clone(),
        papel_remetente: papel,
        remote_jid: payload.remote_jid.clone(),
        conteudo_texto: if segredo_removido {
            None
        } else {
            payload.text.clone()
        },
        retida_por_valvula: retida,
        segredo_removido,
        recebida_em: agora,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::dominio::tipos::Valvula;
    use crate::infra::memoria::RepositorioMemoria;
    use crate::portas::RelogioSistema;

    fn assinar(corpo: &[u8], segredo: &str) -> String {
        let mut mac = HmacSha256::new_from_slice(segredo.as_bytes()).unwrap();
        mac.update(corpo);
        format!("sha256={}", hex::encode(mac.finalize().into_bytes()))
    }

    fn setup_repo(valvula: Valvula) -> (RepositorioMemoria, Uuid) {
        let repo = RepositorioMemoria::default();
        let assinante_id = Uuid::new_v4();
        repo.registrar_instancia(
            "noto-1",
            RegistroInstancia {
                instancia_id: Uuid::new_v4(),
                assinante_id,
                valvula,
                numero_assinante: "5511999990000".into(),
                numeros_secretaria: vec!["5511988880000".into()],
            },
        );
        (repo, assinante_id)
    }

    #[tokio::test]
    async fn rejeita_assinatura_invalida_antes_de_ler_json() {
        let (repo, _) = setup_repo(Valvula::Aberta);
        let res = processar_webhook_bruto(
            b"nao-e-json",
            Some("sha256=deadbeef"),
            "segredo",
            &repo,
            &repo,
            &RelogioSistema,
            &ConfiguracaoDebounce::default(),
        )
        .await
        .unwrap();
        assert_eq!(res, ResultadoWebhook::NaoAutorizado);
    }

    #[tokio::test]
    async fn idempotencia_e_juncao_de_mensagens_no_mesmo_lote() {
        let (repo, _) = setup_repo(Valvula::Aberta);
        let segredo = "segredo-webhook";
        let cfg = ConfiguracaoDebounce::default();

        let body1 = br#"{"instance":"noto-1","event":"messages.upsert","msg_id":"m1","remote_jid":"5511999990000@s.whatsapp.net","text":"oi"}"#;
        let sig1 = assinar(body1, segredo);
        let r1 = processar_webhook_bruto(body1, Some(&sig1), segredo, &repo, &repo, &RelogioSistema, &cfg)
            .await
            .unwrap();
        let (lote1, v1) = match r1 {
            ResultadoWebhook::EnfileiradoNoLote { lote_id, versao, .. } => (lote_id, versao),
            outro => panic!("esperava EnfileiradoNoLote, veio {outro:?}"),
        };

        // Duplicata exata retorna Duplicata sem duplicar
        let r1_dup = processar_webhook_bruto(body1, Some(&sig1), segredo, &repo, &repo, &RelogioSistema, &cfg)
            .await
            .unwrap();
        assert_eq!(r1_dup, ResultadoWebhook::Duplicata);

        // Segunda mensagem junta no mesmo lote e incrementa versão (sinal de interrupção)
        let body2 = br#"{"instance":"noto-1","event":"messages.upsert","msg_id":"m2","remote_jid":"5511999990000@s.whatsapp.net","text":"tudo bem?"}"#;
        let sig2 = assinar(body2, segredo);
        let r2 = processar_webhook_bruto(body2, Some(&sig2), segredo, &repo, &repo, &RelogioSistema, &cfg)
            .await
            .unwrap();
        match r2 {
            ResultadoWebhook::EnfileiradoNoLote { lote_id, versao, .. } => {
                assert_eq!(lote_id, lote1);
                assert!(versao > v1);
            }
            outro => panic!("esperava EnfileiradoNoLote, veio {outro:?}"),
        }
    }

    #[tokio::test]
    async fn segredo_colado_nao_e_gravado_em_texto_puro() {
        let (repo, assinante_id) = setup_repo(Valvula::Aberta);
        let segredo = "segredo-webhook";
        let body = r#"{"instance":"noto-1","event":"messages.upsert","msg_id":"m-sec","remote_jid":"5511999990000@s.whatsapp.net","text":"minha senha do certificado é supersecreta123"}"#.as_bytes();
        let sig = assinar(body, segredo);

        let r = processar_webhook_bruto(
            body,
            Some(&sig),
            segredo,
            &repo,
            &repo,
            &RelogioSistema,
            &ConfiguracaoDebounce::default(),
        )
        .await
        .unwrap();
        assert_eq!(r, ResultadoWebhook::SegredoRecusado { assinante_id });
        let msgs = repo.mensagens_gravadas();
        assert_eq!(msgs.len(), 1);
        assert!(msgs[0].segredo_removido);
        assert!(msgs[0].conteudo_texto.is_none());
    }

    #[tokio::test]
    async fn paciente_vai_para_planejador_como_evidencia_sem_abrir_lote() {
        let (repo, assinante_id) = setup_repo(Valvula::Aberta);
        let segredo = "segredo-webhook";
        let body = br#"{"instance":"noto-1","event":"messages.upsert","msg_id":"m-pac","remote_jid":"5511777770000@s.whatsapp.net","has_media":true}"#;
        let sig = assinar(body, segredo);

        let r = processar_webhook_bruto(
            body,
            Some(&sig),
            segredo,
            &repo,
            &repo,
            &RelogioSistema,
            &ConfiguracaoDebounce::default(),
        )
        .await
        .unwrap();
        assert!(matches!(
            r,
            ResultadoWebhook::EvidenciaEncaminhada { assinante_id: id, .. } if id == assinante_id
        ));
        assert_eq!(repo.listar_ordens_ativas(assinante_id).await.unwrap().len(), 1);
    }

    #[tokio::test]
    async fn aceita_payload_real_evolution_v2_e_ignora_from_me() {
        let (repo, _) = setup_repo(Valvula::Aberta);
        let body_real = br#"{"event":"messages.upsert","instance":"noto-1","data":{"key":{"remoteJid":"5511999990000@s.whatsapp.net","fromMe":false,"id":"EVO-1"},"message":{"conversation":"oi"}}}"#;
        let r1 = processar_webhook_com_opcoes(
            body_real,
            None,
            "seg",
            false,
            &repo,
            &repo,
            &RelogioSistema,
            &ConfiguracaoDebounce::default(),
        )
        .await
        .unwrap();
        assert!(matches!(r1, ResultadoWebhook::EnfileiradoNoLote { .. }));

        let body_propria = br#"{"event":"messages.upsert","instance":"noto-1","data":{"key":{"remoteJid":"5511999990000@s.whatsapp.net","fromMe":true,"id":"EVO-2"},"message":{"conversation":"minha resposta"}}}"#;
        let r2 = processar_webhook_com_opcoes(
            body_propria,
            None,
            "seg",
            false,
            &repo,
            &repo,
            &RelogioSistema,
            &ConfiguracaoDebounce::default(),
        )
        .await
        .unwrap();
        assert_eq!(r2, ResultadoWebhook::Ignorado);
    }
}
