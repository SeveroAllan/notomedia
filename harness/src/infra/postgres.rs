//! Repositório Postgres (Supabase) usando `sqlx` com RLS por assinante,
//! fechamento atômico de lotes (`FOR UPDATE SKIP LOCKED`), idempotência e travas com lease.

use async_trait::async_trait;
use chrono::{DateTime, Utc};
use sqlx::{PgPool, Postgres, Row, Transaction};
use uuid::Uuid;

use crate::dominio::tipos::{
    Compreensao, Lote, Ordem, PapelRemetente, PerguntaPendente, Plano, Resposta, Resultado,
    StatusExecucao, StatusLote, TipoResultado, Urgencia, Valvula,
};
use crate::portas::{
    ErroRepositorio, MensagemEntradaRegistro, RegistroInstancia, RepositorioConversa,
    RepositorioExecucao,
};

#[derive(Clone)]
pub struct RepositorioPostgres {
    pool: PgPool,
}

impl RepositorioPostgres {
    pub fn novo(pool: PgPool) -> Self {
        Self { pool }
    }

    pub async fn executar_migracoes(&self) -> Result<(), ErroRepositorio> {
        let dir = std::path::Path::new(concat!(env!("CARGO_MANIFEST_DIR"), "/migrations"));
        let migrator = sqlx::migrate::Migrator::new(dir)
            .await
            .map_err(|e| ErroRepositorio::Interno(format!("ler migrações falhou: {e}")))?;
        migrator
            .run(&self.pool)
            .await
            .map_err(|e| ErroRepositorio::Interno(format!("migração falhou: {e}")))
    }

    async fn abrir_tx_assinante(
        &self,
        assinante_id: Uuid,
    ) -> Result<Transaction<'_, Postgres>, ErroRepositorio> {
        let mut tx = self.pool.begin().await.map_err(map_err)?;
        sqlx::query("SELECT set_config('app.assinante_id', $1, true)")
            .bind(assinante_id.to_string())
            .execute(&mut *tx)
            .await
            .map_err(map_err)?;
        Ok(tx)
    }
}

fn map_err(e: sqlx::Error) -> ErroRepositorio {
    ErroRepositorio::Interno(e.to_string())
}

fn parse_valvula(s: &str) -> Valvula {
    match s {
        "aberta" => Valvula::Aberta,
        "fechada" => Valvula::Fechada,
        _ => Valvula::Retida,
    }
}

fn papel_str(p: PapelRemetente) -> &'static str {
    match p {
        PapelRemetente::Assinante => "assinante",
        PapelRemetente::Secretaria => "secretaria",
        PapelRemetente::Paciente => "paciente",
        PapelRemetente::Desconhecido => "desconhecido",
    }
}

fn status_exec_str(s: StatusExecucao) -> &'static str {
    match s {
        StatusExecucao::Pendente => "pendente",
        StatusExecucao::Rodando => "rodando",
        StatusExecucao::AguardandoUsuario => "aguardando_usuario",
        StatusExecucao::Validado => "validado",
        StatusExecucao::Falhou => "falhou",
        StatusExecucao::Cancelado => "cancelado",
    }
}

fn parse_status_exec(s: &str) -> StatusExecucao {
    match s {
        "pendente" => StatusExecucao::Pendente,
        "rodando" => StatusExecucao::Rodando,
        "aguardando_usuario" => StatusExecucao::AguardandoUsuario,
        "validado" => StatusExecucao::Validado,
        "falhou" => StatusExecucao::Falhou,
        _ => StatusExecucao::Cancelado,
    }
}

fn tipo_resultado_str(t: TipoResultado) -> &'static str {
    match t {
        TipoResultado::Achado => "achado",
        TipoResultado::Pergunta => "pergunta",
        TipoResultado::Concluido => "concluido",
        TipoResultado::Falhou => "falhou",
        TipoResultado::PrecisaAval => "precisa_aval",
    }
}

fn parse_tipo_resultado(s: &str) -> TipoResultado {
    match s {
        "achado" => TipoResultado::Achado,
        "pergunta" => TipoResultado::Pergunta,
        "concluido" => TipoResultado::Concluido,
        "falhou" => TipoResultado::Falhou,
        _ => TipoResultado::PrecisaAval,
    }
}

fn urgencia_str(u: Urgencia) -> &'static str {
    match u {
        Urgencia::Baixa => "baixa",
        Urgencia::Normal => "normal",
        Urgencia::Alta => "alta",
    }
}

fn parse_urgencia(s: &str) -> Urgencia {
    match s {
        "baixa" => Urgencia::Baixa,
        "alta" => Urgencia::Alta,
        _ => Urgencia::Normal,
    }
}

#[async_trait]
impl RepositorioConversa for RepositorioPostgres {
    async fn buscar_instancia_por_nome(
        &self,
        instancia_nome: &str,
    ) -> Result<Option<RegistroInstancia>, ErroRepositorio> {
        let row = sqlx::query(
            "SELECT i.id, i.assinante_id, a.valvula, i.numero_assinante, i.numeros_secretaria
             FROM instancias_whatsapp i
             JOIN assinantes a ON a.id = i.assinante_id
             WHERE i.instancia_nome = $1",
        )
        .bind(instancia_nome)
        .fetch_optional(&self.pool)
        .await
        .map_err(map_err)?;

        Ok(row.map(|r| RegistroInstancia {
            instancia_id: r.get("id"),
            assinante_id: r.get("assinante_id"),
            valvula: parse_valvula(r.get::<String, _>("valvula").as_str()),
            numero_assinante: r.get("numero_assinante"),
            numeros_secretaria: r.get("numeros_secretaria"),
        }))
    }

    async fn gravar_mensagem_idempotente(
        &self,
        msg: &MensagemEntradaRegistro,
        lote_id: Option<Uuid>,
    ) -> Result<bool, ErroRepositorio> {
        let mut tx = self.abrir_tx_assinante(msg.assinante_id).await?;
        let res = sqlx::query(
            "INSERT INTO mensagens (
                assinante_id, instancia_id, lote_id, msg_externa_id, tipo,
                papel_remetente, remote_jid, conteudo_texto, retida_por_valvula,
                segredo_removido, recebida_em
             ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
             ON CONFLICT (instancia_id, msg_externa_id, tipo) DO NOTHING",
        )
        .bind(msg.assinante_id)
        .bind(msg.instancia_id)
        .bind(lote_id)
        .bind(&msg.msg_externa_id)
        .bind(&msg.tipo)
        .bind(papel_str(msg.papel_remetente))
        .bind(&msg.remote_jid)
        .bind(&msg.conteudo_texto)
        .bind(msg.retida_por_valvula)
        .bind(msg.segredo_removido)
        .bind(msg.recebida_em)
        .execute(&mut *tx)
        .await
        .map_err(map_err)?;
        tx.commit().await.map_err(map_err)?;
        Ok(res.rows_affected() > 0)
    }

    async fn anexar_ou_abrir_lote(
        &self,
        assinante_id: Uuid,
        msg_externa_id: &str,
        agora: DateTime<Utc>,
        fecha_em: DateTime<Utc>,
    ) -> Result<Lote, ErroRepositorio> {
        let mut tx = self.abrir_tx_assinante(assinante_id).await?;
        let row = sqlx::query(
            "INSERT INTO lotes (assinante_id, status, aberto_em, fecha_em, versao)
             VALUES ($1, 'aberto', $2, $3, 1)
             ON CONFLICT (assinante_id) WHERE status = 'aberto'
             DO UPDATE SET fecha_em = EXCLUDED.fecha_em, versao = lotes.versao + 1
             RETURNING id, assinante_id, aberto_em, fecha_em, versao",
        )
        .bind(assinante_id)
        .bind(agora)
        .bind(fecha_em)
        .fetch_one(&mut *tx)
        .await
        .map_err(map_err)?;
        tx.commit().await.map_err(map_err)?;

        Ok(Lote {
            id: row.get("id"),
            assinante_id: row.get("assinante_id"),
            status: StatusLote::Aberto,
            aberto_em: row.get("aberto_em"),
            fecha_em: row.get("fecha_em"),
            versao: row.get::<i64, _>("versao") as u64,
            msg_ids: vec![msg_externa_id.to_string()],
        })
    }

    async fn renovar_lote_por_digitando(
        &self,
        assinante_id: Uuid,
        fecha_em: DateTime<Utc>,
    ) -> Result<Option<Lote>, ErroRepositorio> {
        let mut tx = self.abrir_tx_assinante(assinante_id).await?;
        let row = sqlx::query(
            "UPDATE lotes SET fecha_em = $2
             WHERE assinante_id = $1 AND status = 'aberto'
             RETURNING id, assinante_id, aberto_em, fecha_em, versao",
        )
        .bind(assinante_id)
        .bind(fecha_em)
        .fetch_optional(&mut *tx)
        .await
        .map_err(map_err)?;
        tx.commit().await.map_err(map_err)?;

        Ok(row.map(|r| Lote {
            id: r.get("id"),
            assinante_id: r.get("assinante_id"),
            status: StatusLote::Aberto,
            aberto_em: r.get("aberto_em"),
            fecha_em: r.get("fecha_em"),
            versao: r.get::<i64, _>("versao") as u64,
            msg_ids: vec![],
        }))
    }

    async fn fechar_lotes_vencidos(
        &self,
        agora: DateTime<Utc>,
    ) -> Result<Vec<Lote>, ErroRepositorio> {
        // Fechamento atômico e idempotente (seção 5.3).
        let rows = sqlx::query(
            "UPDATE lotes SET status = 'fechado'
             WHERE id IN (
                 SELECT id FROM lotes
                 WHERE status = 'aberto' AND fecha_em <= $1
                 FOR UPDATE SKIP LOCKED
             )
             RETURNING id, assinante_id, aberto_em, fecha_em, versao",
        )
        .bind(agora)
        .fetch_all(&self.pool)
        .await
        .map_err(map_err)?;

        Ok(rows
            .into_iter()
            .map(|r| Lote {
                id: r.get("id"),
                assinante_id: r.get("assinante_id"),
                status: StatusLote::Fechado,
                aberto_em: r.get("aberto_em"),
                fecha_em: r.get("fecha_em"),
                versao: r.get::<i64, _>("versao") as u64,
                msg_ids: vec![],
            })
            .collect())
    }

    async fn buscar_versao_lote_e_novo_aberto(
        &self,
        assinante_id: Uuid,
        lote_id: Uuid,
    ) -> Result<(u64, bool), ErroRepositorio> {
        let mut tx = self.abrir_tx_assinante(assinante_id).await?;
        let versao: i64 = sqlx::query_scalar("SELECT versao FROM lotes WHERE id = $1")
            .bind(lote_id)
            .fetch_optional(&mut *tx)
            .await
            .map_err(map_err)?
            .unwrap_or(0);
        let novo_aberto: bool = sqlx::query_scalar(
            "SELECT EXISTS(SELECT 1 FROM lotes WHERE assinante_id = $1 AND id <> $2 AND status = 'aberto')",
        )
        .bind(assinante_id)
        .bind(lote_id)
        .fetch_one(&mut *tx)
        .await
        .map_err(map_err)?;
        tx.commit().await.map_err(map_err)?;
        Ok((versao as u64, novo_aberto))
    }

    async fn listar_textos_do_lote(
        &self,
        lote_id: Uuid,
    ) -> Result<Vec<(String, String)>, ErroRepositorio> {
        let rows = sqlx::query(
            "SELECT msg_externa_id, conteudo_texto FROM mensagens
             WHERE lote_id = $1 AND conteudo_texto IS NOT NULL
             ORDER BY recebida_em ASC",
        )
        .bind(lote_id)
        .fetch_all(&self.pool)
        .await
        .map_err(map_err)?;
        Ok(rows
            .into_iter()
            .map(|r| (r.get("msg_externa_id"), r.get("conteudo_texto")))
            .collect())
    }

    async fn listar_perguntas_pendentes(
        &self,
        assinante_id: Uuid,
        agora: DateTime<Utc>,
    ) -> Result<Vec<PerguntaPendente>, ErroRepositorio> {
        let mut tx = self.abrir_tx_assinante(assinante_id).await?;
        let rows = sqlx::query(
            "SELECT id, assinante_id, ordem_id, tipo_sim_nao, resumo, expira_em
             FROM perguntas_pendentes
             WHERE assinante_id = $1 AND status = 'aberta' AND expira_em > $2
             ORDER BY criado_em DESC",
        )
        .bind(assinante_id)
        .bind(agora)
        .fetch_all(&mut *tx)
        .await
        .map_err(map_err)?;
        tx.commit().await.map_err(map_err)?;

        Ok(rows
            .into_iter()
            .map(|r| PerguntaPendente {
                id: r.get("id"),
                assinante_id: r.get("assinante_id"),
                ordem_id: r.get("ordem_id"),
                tipo_sim_nao: r.get("tipo_sim_nao"),
                resumo: r.get("resumo"),
                expira_em: r.get("expira_em"),
            })
            .collect())
    }

    async fn salvar_compreensao(
        &self,
        assinante_id: Uuid,
        compreensao: &Compreensao,
    ) -> Result<(), ErroRepositorio> {
        let mut tx = self.abrir_tx_assinante(assinante_id).await?;
        sqlx::query(
            "INSERT INTO compreensoes (assinante_id, lote_id, atos, pedidos, duvidas, risco)
             VALUES ($1, $2, $3, $4, $5, $6)",
        )
        .bind(assinante_id)
        .bind(compreensao.lote_id)
        .bind(serde_json::to_value(&compreensao.atos).unwrap_or_default())
        .bind(serde_json::to_value(&compreensao.pedidos).unwrap_or_default())
        .bind(serde_json::to_value(&compreensao.duvidas).unwrap_or_default())
        .bind(
            serde_json::to_string(&compreensao.risco)
                .unwrap_or_else(|_| "\"nenhum\"".into())
                .trim_matches('"')
                .to_string(),
        )
        .execute(&mut *tx)
        .await
        .map_err(map_err)?;
        tx.commit().await.map_err(map_err)?;
        Ok(())
    }

    async fn ultima_resposta_enviada(
        &self,
        assinante_id: Uuid,
    ) -> Result<Option<String>, ErroRepositorio> {
        let mut tx = self.abrir_tx_assinante(assinante_id).await?;
        let texto: Option<String> = sqlx::query_scalar(
            "SELECT ultima_resposta_texto FROM estado_conversa WHERE assinante_id = $1",
        )
        .bind(assinante_id)
        .fetch_optional(&mut *tx)
        .await
        .map_err(map_err)?
        .flatten();
        tx.commit().await.map_err(map_err)?;
        Ok(texto)
    }

    async fn registrar_resposta_enviada(
        &self,
        assinante_id: Uuid,
        lote_id: Uuid,
        resposta: &Resposta,
        agora: DateTime<Utc>,
    ) -> Result<(), ErroRepositorio> {
        let mut tx = self.abrir_tx_assinante(assinante_id).await?;
        sqlx::query(
            "INSERT INTO estado_conversa (assinante_id, ultima_resposta_texto, ultimo_lote_respondido_id, atualizado_em)
             VALUES ($1, $2, $3, $4)
             ON CONFLICT (assinante_id) DO UPDATE SET
                ultima_resposta_texto = EXCLUDED.ultima_resposta_texto,
                ultimo_lote_respondido_id = EXCLUDED.ultimo_lote_respondido_id,
                atualizado_em = EXCLUDED.atualizado_em",
        )
        .bind(assinante_id)
        .bind(resposta.bolhas.join("\n"))
        .bind(lote_id)
        .bind(agora)
        .execute(&mut *tx)
        .await
        .map_err(map_err)?;
        tx.commit().await.map_err(map_err)?;
        Ok(())
    }
}

#[async_trait]
impl RepositorioExecucao for RepositorioPostgres {
    async fn criar_ordem(&self, ordem: &Ordem) -> Result<(), ErroRepositorio> {
        let mut tx = self.abrir_tx_assinante(ordem.assinante_id).await?;
        sqlx::query(
            "INSERT INTO ordens (id, assinante_id, lote_id, acao, status, payload, versao)
             VALUES ($1, $2, $3, $4, $5, $6, $7)",
        )
        .bind(ordem.id)
        .bind(ordem.assinante_id)
        .bind(ordem.lote_id)
        .bind(serde_json::to_string(&ordem.acao).unwrap().trim_matches('"').to_string())
        .bind(status_exec_str(ordem.status))
        .bind(&ordem.payload)
        .bind(ordem.versao as i64)
        .execute(&mut *tx)
        .await
        .map_err(map_err)?;
        tx.commit().await.map_err(map_err)?;
        Ok(())
    }

    async fn atualizar_ordem(&self, ordem: &Ordem) -> Result<(), ErroRepositorio> {
        let mut tx = self.abrir_tx_assinante(ordem.assinante_id).await?;
        sqlx::query(
            "UPDATE ordens SET status = $2, payload = $3, versao = $4, atualizado_em = now()
             WHERE id = $1",
        )
        .bind(ordem.id)
        .bind(status_exec_str(ordem.status))
        .bind(&ordem.payload)
        .bind(ordem.versao as i64)
        .execute(&mut *tx)
        .await
        .map_err(map_err)?;
        tx.commit().await.map_err(map_err)?;
        Ok(())
    }

    async fn listar_ordens_ativas(&self, assinante_id: Uuid) -> Result<Vec<Ordem>, ErroRepositorio> {
        let mut tx = self.abrir_tx_assinante(assinante_id).await?;
        let rows = sqlx::query(
            "SELECT id, assinante_id, lote_id, acao, status, payload, versao
             FROM ordens
             WHERE assinante_id = $1 AND status IN ('pendente', 'rodando', 'aguardando_usuario')
             ORDER BY criado_em ASC",
        )
        .bind(assinante_id)
        .fetch_all(&mut *tx)
        .await
        .map_err(map_err)?;
        tx.commit().await.map_err(map_err)?;

        Ok(rows
            .into_iter()
            .filter_map(|r| {
                let acao_str: String = r.get("acao");
                let acao = serde_json::from_str(&format!("\"{acao_str}\"")).ok()?;
                Some(Ordem {
                    id: r.get("id"),
                    assinante_id: r.get("assinante_id"),
                    lote_id: r.get("lote_id"),
                    acao,
                    status: parse_status_exec(r.get::<String, _>("status").as_str()),
                    payload: r.get("payload"),
                    versao: r.get::<i64, _>("versao") as u64,
                })
            })
            .collect())
    }

    async fn salvar_plano(&self, plano: &Plano) -> Result<(), ErroRepositorio> {
        let mut tx = self.abrir_tx_assinante(plano.assinante_id).await?;
        sqlx::query(
            "INSERT INTO planos (id, assinante_id, roteiro, status, passos)
             VALUES ($1, $2, $3, $4, $5)
             ON CONFLICT (id) DO UPDATE SET status = EXCLUDED.status, passos = EXCLUDED.passos, atualizado_em = now()",
        )
        .bind(plano.id)
        .bind(plano.assinante_id)
        .bind(serde_json::to_string(&plano.roteiro).unwrap().trim_matches('"').to_string())
        .bind(status_exec_str(plano.status))
        .bind(serde_json::to_value(&plano.passos).unwrap_or_default())
        .execute(&mut *tx)
        .await
        .map_err(map_err)?;
        tx.commit().await.map_err(map_err)?;
        Ok(())
    }

    async fn atualizar_status_plano(
        &self,
        plano_id: Uuid,
        status: StatusExecucao,
    ) -> Result<(), ErroRepositorio> {
        sqlx::query("UPDATE planos SET status = $2, atualizado_em = now() WHERE id = $1")
            .bind(plano_id)
            .bind(status_exec_str(status))
            .execute(&self.pool)
            .await
            .map_err(map_err)?;
        Ok(())
    }

    async fn gravar_resultado(&self, resultado: &Resultado) -> Result<(), ErroRepositorio> {
        let mut tx = self.abrir_tx_assinante(resultado.assinante_id).await?;
        sqlx::query(
            "INSERT INTO resultados (id, assinante_id, tipo, urgencia, validade, validado, fatos, contado_em)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8)",
        )
        .bind(resultado.id)
        .bind(resultado.assinante_id)
        .bind(tipo_resultado_str(resultado.tipo))
        .bind(urgencia_str(resultado.urgencia))
        .bind(resultado.validade)
        .bind(resultado.validado)
        .bind(&resultado.fatos)
        .bind(resultado.contado_em)
        .execute(&mut *tx)
        .await
        .map_err(map_err)?;
        tx.commit().await.map_err(map_err)?;
        Ok(())
    }

    async fn listar_resultados_elegiveis(
        &self,
        assinante_id: Uuid,
        agora: DateTime<Utc>,
    ) -> Result<Vec<Resultado>, ErroRepositorio> {
        let mut tx = self.abrir_tx_assinante(assinante_id).await?;
        let rows = sqlx::query(
            "SELECT id, assinante_id, tipo, urgencia, validade, validado, fatos, contado_em
             FROM resultados
             WHERE assinante_id = $1 AND contado_em IS NULL AND validade > $2
             ORDER BY CASE urgencia WHEN 'alta' THEN 0 WHEN 'normal' THEN 1 ELSE 2 END, criado_em ASC",
        )
        .bind(assinante_id)
        .bind(agora)
        .fetch_all(&mut *tx)
        .await
        .map_err(map_err)?;
        tx.commit().await.map_err(map_err)?;

        Ok(rows
            .into_iter()
            .map(|r| Resultado {
                id: r.get("id"),
                assinante_id: r.get("assinante_id"),
                tipo: parse_tipo_resultado(r.get::<String, _>("tipo").as_str()),
                urgencia: parse_urgencia(r.get::<String, _>("urgencia").as_str()),
                validade: r.get("validade"),
                validado: r.get("validado"),
                fatos: r.get("fatos"),
                contado_em: r.get("contado_em"),
            })
            .collect())
    }

    async fn marcar_resultados_contados(
        &self,
        assinante_id: Uuid,
        ids: &[Uuid],
        agora: DateTime<Utc>,
    ) -> Result<(), ErroRepositorio> {
        let mut tx = self.abrir_tx_assinante(assinante_id).await?;
        sqlx::query(
            "UPDATE resultados SET contado_em = $3
             WHERE assinante_id = $1 AND id = ANY($2) AND contado_em IS NULL",
        )
        .bind(assinante_id)
        .bind(ids)
        .bind(agora)
        .execute(&mut *tx)
        .await
        .map_err(map_err)?;
        tx.commit().await.map_err(map_err)?;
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
        let res = sqlx::query(
            "INSERT INTO travas_recursos (recurso_chave, assinante_id, dono_worker, lease_ate, atualizado_em)
             VALUES ($1, $2, $3, $4, $5)
             ON CONFLICT (recurso_chave) DO UPDATE
             SET dono_worker = EXCLUDED.dono_worker,
                 lease_ate = EXCLUDED.lease_ate,
                 atualizado_em = EXCLUDED.atualizado_em
             WHERE travas_recursos.lease_ate <= $5 OR travas_recursos.dono_worker = $3",
        )
        .bind(recurso_chave)
        .bind(assinante_id)
        .bind(dono_worker)
        .bind(lease_ate)
        .bind(agora)
        .execute(&self.pool)
        .await
        .map_err(map_err)?;
        Ok(res.rows_affected() > 0)
    }

    async fn liberar_trava(
        &self,
        recurso_chave: &str,
        dono_worker: &str,
    ) -> Result<(), ErroRepositorio> {
        sqlx::query("DELETE FROM travas_recursos WHERE recurso_chave = $1 AND dono_worker = $2")
            .bind(recurso_chave)
            .bind(dono_worker)
            .execute(&self.pool)
            .await
            .map_err(map_err)?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Roda automaticamente quando `DATABASE_URL_TEST` está definido no ambiente.
    #[tokio::test]
    async fn integracao_postgres_migracao_e_fechamento_atomico() {
        let Ok(url) = std::env::var("DATABASE_URL_TEST") else {
            return;
        };
        let pool = PgPool::connect(&url).await.expect("conectar DATABASE_URL_TEST");
        let repo = RepositorioPostgres::novo(pool);
        repo.executar_migracoes().await.expect("aplicar migração");
        let _ = repo.fechar_lotes_vencidos(Utc::now()).await.expect("fechar lotes");
    }
}
