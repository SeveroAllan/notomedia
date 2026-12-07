//! Implementação em memória das portas de persistência.
//! Permite testar os planos de conversa e execução (incluindo concorrência e
//! travas de recurso) sem subir Postgres.

use std::collections::{HashMap, HashSet};
use std::sync::Mutex;

use async_trait::async_trait;
use chrono::{DateTime, Utc};
use uuid::Uuid;

use crate::dominio::tipos::{
    Compreensao, Lote, Ordem, PerguntaPendente, Plano, Resposta, Resultado, StatusExecucao,
    StatusLote,
};
use crate::portas::{
    ErroRepositorio, MensagemEntradaRegistro, RegistroInstancia, RepositorioConversa,
    RepositorioExecucao,
};

#[derive(Default)]
struct EstadoMemoria {
    instancias: HashMap<String, RegistroInstancia>,
    chaves_mensagens: HashSet<(Uuid, String, String)>,
    mensagens: Vec<(Option<Uuid>, MensagemEntradaRegistro)>,
    lotes: HashMap<Uuid, Lote>,
    compreensoes: Vec<(Uuid, Compreensao)>,
    perguntas: Vec<PerguntaPendente>,
    ultima_resposta: HashMap<Uuid, String>,
    ordens: HashMap<Uuid, Ordem>,
    planos: HashMap<Uuid, Plano>,
    resultados: HashMap<Uuid, Resultado>,
    travas: HashMap<String, (Uuid, String, DateTime<Utc>)>,
}

#[derive(Default)]
pub struct RepositorioMemoria {
    estado: Mutex<EstadoMemoria>,
}

impl RepositorioMemoria {
    pub fn registrar_instancia(&self, nome: impl Into<String>, reg: RegistroInstancia) {
        self.estado
            .lock()
            .unwrap()
            .instancias
            .insert(nome.into(), reg);
    }

    pub fn adicionar_pergunta_pendente(&self, pergunta: PerguntaPendente) {
        self.estado.lock().unwrap().perguntas.push(pergunta);
    }

    pub fn mensagens_gravadas(&self) -> Vec<MensagemEntradaRegistro> {
        self.estado
            .lock()
            .unwrap()
            .mensagens
            .iter()
            .map(|(_, m)| m.clone())
            .collect()
    }
}

#[async_trait]
impl RepositorioConversa for RepositorioMemoria {
    async fn buscar_instancia_por_nome(
        &self,
        instancia_nome: &str,
    ) -> Result<Option<RegistroInstancia>, ErroRepositorio> {
        Ok(self
            .estado
            .lock()
            .unwrap()
            .instancias
            .get(instancia_nome)
            .cloned())
    }

    async fn gravar_mensagem_idempotente(
        &self,
        msg: &MensagemEntradaRegistro,
        lote_id: Option<Uuid>,
    ) -> Result<bool, ErroRepositorio> {
        let mut st = self.estado.lock().unwrap();
        let chave = (msg.instancia_id, msg.msg_externa_id.clone(), msg.tipo.clone());
        if !st.chaves_mensagens.insert(chave) {
            return Ok(false);
        }
        st.mensagens.push((lote_id, msg.clone()));
        Ok(true)
    }

    async fn anexar_ou_abrir_lote(
        &self,
        assinante_id: Uuid,
        msg_externa_id: &str,
        agora: DateTime<Utc>,
        fecha_em: DateTime<Utc>,
    ) -> Result<Lote, ErroRepositorio> {
        let mut st = self.estado.lock().unwrap();
        if let Some(lote) = st
            .lotes
            .values_mut()
            .find(|l| l.assinante_id == assinante_id && l.status == StatusLote::Aberto)
        {
            if !lote.msg_ids.iter().any(|m| m == msg_externa_id) {
                lote.msg_ids.push(msg_externa_id.to_string());
                lote.versao += 1;
            }
            lote.fecha_em = fecha_em;
            return Ok(lote.clone());
        }
        let lote = Lote {
            id: Uuid::new_v4(),
            assinante_id,
            status: StatusLote::Aberto,
            aberto_em: agora,
            fecha_em,
            versao: 1,
            msg_ids: vec![msg_externa_id.to_string()],
        };
        st.lotes.insert(lote.id, lote.clone());
        Ok(lote)
    }

    async fn renovar_lote_por_digitando(
        &self,
        assinante_id: Uuid,
        fecha_em: DateTime<Utc>,
    ) -> Result<Option<Lote>, ErroRepositorio> {
        let mut st = self.estado.lock().unwrap();
        let Some(lote) = st
            .lotes
            .values_mut()
            .find(|l| l.assinante_id == assinante_id && l.status == StatusLote::Aberto)
        else {
            return Ok(None);
        };
        lote.fecha_em = fecha_em;
        Ok(Some(lote.clone()))
    }

    async fn fechar_lotes_vencidos(
        &self,
        agora: DateTime<Utc>,
    ) -> Result<Vec<Lote>, ErroRepositorio> {
        let mut st = self.estado.lock().unwrap();
        let mut fechados = Vec::new();
        for lote in st.lotes.values_mut() {
            if lote.status == StatusLote::Aberto && lote.fecha_em <= agora {
                lote.status = StatusLote::Fechado;
                fechados.push(lote.clone());
            }
        }
        Ok(fechados)
    }

    async fn buscar_versao_lote_e_novo_aberto(
        &self,
        assinante_id: Uuid,
        lote_id: Uuid,
    ) -> Result<(u64, bool), ErroRepositorio> {
        let st = self.estado.lock().unwrap();
        let versao = st.lotes.get(&lote_id).map(|l| l.versao).unwrap_or(0);
        let novo_aberto = st
            .lotes
            .values()
            .any(|l| l.assinante_id == assinante_id && l.id != lote_id && l.status == StatusLote::Aberto);
        Ok((versao, novo_aberto))
    }

    async fn listar_textos_do_lote(
        &self,
        lote_id: Uuid,
    ) -> Result<Vec<(String, String)>, ErroRepositorio> {
        let st = self.estado.lock().unwrap();
        Ok(st
            .mensagens
            .iter()
            .filter(|(lid, _)| *lid == Some(lote_id))
            .filter_map(|(_, m)| {
                m.conteudo_texto
                    .as_ref()
                    .map(|t| (m.msg_externa_id.clone(), t.clone()))
            })
            .collect())
    }

    async fn listar_perguntas_pendentes(
        &self,
        assinante_id: Uuid,
        agora: DateTime<Utc>,
    ) -> Result<Vec<PerguntaPendente>, ErroRepositorio> {
        let st = self.estado.lock().unwrap();
        Ok(st
            .perguntas
            .iter()
            .filter(|p| p.assinante_id == assinante_id && p.expira_em > agora)
            .cloned()
            .collect())
    }

    async fn salvar_compreensao(
        &self,
        assinante_id: Uuid,
        compreensao: &Compreensao,
    ) -> Result<(), ErroRepositorio> {
        self.estado
            .lock()
            .unwrap()
            .compreensoes
            .push((assinante_id, compreensao.clone()));
        Ok(())
    }

    async fn ultima_resposta_enviada(
        &self,
        assinante_id: Uuid,
    ) -> Result<Option<String>, ErroRepositorio> {
        Ok(self
            .estado
            .lock()
            .unwrap()
            .ultima_resposta
            .get(&assinante_id)
            .cloned())
    }

    async fn registrar_resposta_enviada(
        &self,
        assinante_id: Uuid,
        _lote_id: Uuid,
        resposta: &Resposta,
        _agora: DateTime<Utc>,
    ) -> Result<(), ErroRepositorio> {
        self.estado
            .lock()
            .unwrap()
            .ultima_resposta
            .insert(assinante_id, resposta.bolhas.join("\n"));
        Ok(())
    }
}

#[async_trait]
impl RepositorioExecucao for RepositorioMemoria {
    async fn criar_ordem(&self, ordem: &Ordem) -> Result<(), ErroRepositorio> {
        self.estado
            .lock()
            .unwrap()
            .ordens
            .insert(ordem.id, ordem.clone());
        Ok(())
    }

    async fn atualizar_ordem(&self, ordem: &Ordem) -> Result<(), ErroRepositorio> {
        let mut st = self.estado.lock().unwrap();
        if !st.ordens.contains_key(&ordem.id) {
            return Err(ErroRepositorio::NaoEncontrado(ordem.id.to_string()));
        }
        st.ordens.insert(ordem.id, ordem.clone());
        Ok(())
    }

    async fn listar_ordens_ativas(&self, assinante_id: Uuid) -> Result<Vec<Ordem>, ErroRepositorio> {
        let st = self.estado.lock().unwrap();
        Ok(st
            .ordens
            .values()
            .filter(|o| {
                o.assinante_id == assinante_id
                    && matches!(
                        o.status,
                        StatusExecucao::Pendente
                            | StatusExecucao::Rodando
                            | StatusExecucao::AguardandoUsuario
                    )
            })
            .cloned()
            .collect())
    }

    async fn salvar_plano(&self, plano: &Plano) -> Result<(), ErroRepositorio> {
        self.estado
            .lock()
            .unwrap()
            .planos
            .insert(plano.id, plano.clone());
        Ok(())
    }

    async fn atualizar_status_plano(
        &self,
        plano_id: Uuid,
        status: StatusExecucao,
    ) -> Result<(), ErroRepositorio> {
        let mut st = self.estado.lock().unwrap();
        let plano = st
            .planos
            .get_mut(&plano_id)
            .ok_or_else(|| ErroRepositorio::NaoEncontrado(plano_id.to_string()))?;
        plano.status = status;
        Ok(())
    }

    async fn gravar_resultado(&self, resultado: &Resultado) -> Result<(), ErroRepositorio> {
        self.estado
            .lock()
            .unwrap()
            .resultados
            .insert(resultado.id, resultado.clone());
        Ok(())
    }

    async fn listar_resultados_elegiveis(
        &self,
        assinante_id: Uuid,
        agora: DateTime<Utc>,
    ) -> Result<Vec<Resultado>, ErroRepositorio> {
        let st = self.estado.lock().unwrap();
        let mut itens: Vec<Resultado> = st
            .resultados
            .values()
            .filter(|r| {
                r.assinante_id == assinante_id && r.contado_em.is_none() && r.validade > agora
            })
            .cloned()
            .collect();
        itens.sort_by(|a, b| b.urgencia.cmp(&a.urgencia));
        Ok(itens)
    }

    async fn marcar_resultados_contados(
        &self,
        assinante_id: Uuid,
        ids: &[Uuid],
        agora: DateTime<Utc>,
    ) -> Result<(), ErroRepositorio> {
        let mut st = self.estado.lock().unwrap();
        for id in ids {
            if let Some(r) = st.resultados.get_mut(id) {
                if r.assinante_id == assinante_id && r.contado_em.is_none() {
                    r.contado_em = Some(agora);
                }
            }
        }
        Ok(())
    }

    async fn adquirir_trava(
        &self,
        recurso_chave: &str,
        assinante_id: Uuid,
        dono_worker: &str,
        agora: DateTime<Utc>,
        lease_ate: DateTime<Utc>,
    ) -> Result<bool, ErroRepositorio> {
        let mut st = self.estado.lock().unwrap();
        if let Some((_, dono_atual, expira)) = st.travas.get(recurso_chave) {
            if *expira > agora && dono_atual != dono_worker {
                return Ok(false);
            }
        }
        st.travas.insert(
            recurso_chave.to_string(),
            (assinante_id, dono_worker.to_string(), lease_ate),
        );
        Ok(true)
    }

    async fn liberar_trava(
        &self,
        recurso_chave: &str,
        dono_worker: &str,
    ) -> Result<(), ErroRepositorio> {
        let mut st = self.estado.lock().unwrap();
        if let Some((_, dono_atual, _)) = st.travas.get(recurso_chave) {
            if dono_atual == dono_worker {
                st.travas.remove(recurso_chave);
            }
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::dominio::tipos::{PapelRemetente, Valvula};
    use chrono::Duration;

    #[tokio::test]
    async fn idempotencia_lote_e_trava_concorrente_em_memoria() {
        let repo = RepositorioMemoria::default();
        let assinante = Uuid::new_v4();
        let inst = Uuid::new_v4();
        repo.registrar_instancia(
            "noto-med-1",
            RegistroInstancia {
                instancia_id: inst,
                assinante_id: assinante,
                valvula: Valvula::Aberta,
                numero_assinante: "5511999999999".into(),
                numeros_secretaria: vec![],
            },
        );
        let agora = Utc::now();
        let msg = MensagemEntradaRegistro {
            assinante_id: assinante,
            instancia_id: inst,
            msg_externa_id: "wamid-1".into(),
            tipo: "texto".into(),
            papel_remetente: PapelRemetente::Assinante,
            remote_jid: "5511999999999@s.whatsapp.net".into(),
            conteudo_texto: Some("oi".into()),
            retida_por_valvula: false,
            segredo_removido: false,
            recebida_em: agora,
        };
        assert!(repo.gravar_mensagem_idempotente(&msg, None).await.unwrap());
        assert!(!repo.gravar_mensagem_idempotente(&msg, None).await.unwrap());

        assert!(repo
            .adquirir_trava("nota:1", assinante, "w1", agora, agora + Duration::seconds(30))
            .await
            .unwrap());
        assert!(!repo
            .adquirir_trava("nota:1", assinante, "w2", agora, agora + Duration::seconds(30))
            .await
            .unwrap());
        repo.liberar_trava("nota:1", "w1").await.unwrap();
        assert!(repo
            .adquirir_trava("nota:1", assinante, "w2", agora, agora + Duration::seconds(30))
            .await
            .unwrap());
    }
}
