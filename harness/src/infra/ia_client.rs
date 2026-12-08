//! Cliente único de IA (OpenAI / NVIDIA compatível com `/chat/completions`):
//! implementa `ModeloCompreensao`, `ModeloChat` e `ValidadorModeloLeve` com prefixo
//! estático de prompt para cache e saída JSON validada.

use std::time::{Duration, Instant};

use async_trait::async_trait;
use reqwest::{redirect::Policy, Client};
use serde::Deserialize;
use serde_json::json;
use sqlx::PgPool;

use crate::dominio::tipos::{Compreensao, Resposta};
use crate::dominio::validador_resposta::ViolacaoResposta;
use crate::observabilidade::metricas::estimar_custo_usd;
use crate::plano_conversa::modelos::{
    EntradaChat, EntradaCompreensao, ErroModelo, ModeloChat, ModeloCompreensao,
    ValidadorModeloLeve,
};
use crate::plano_execucao::agente_tarefas::{
    AvaliacaoRubrica, ChamadaTool, EntregaSubagente, ExecutorMcp, PlanejadorAgente, PlanoAgente,
    SubagenteExecutor, SubtarefaAgente, ValidadorRubrica,
};
use crate::plano_execucao::proatividade::{AvaliadorProativoIa, DecisaoProativaIa, TarefaAgendada};
use crate::dominio::tipos::Ordem;

const PROMPT_COMPREENSAO: &str = "Você é o módulo de compreensão do Noto. Classifique atos de fala do lote em JSON estrito no formato Compreensao (lote_id, atos, pedidos, duvidas, risco). Nunca execute ações nem responda ao usuário.";
const PROMPT_CHAT: &str = "Você é a voz do Noto: um profissional de confiança que cuida de ponta a ponta das notas fiscais de profissionais da saúde (atencioso, simpático, humor seco, direto e prestativo). Nunca aja como robô ou painel de software. Responda em 1 a 3 bolhas naturais cobrindo todas as dúvidas e atos obrigatórios, sem jargão técnico, sem repetir saudação e sem prometer resultado não validado. No onboarding, faça uma pergunta por vez na ordem natural: (1) responder dúvidas se houver, (2) saber para quem é o serviço, (3) qual agenda usa e enviar link seguro do cofre / listar profissionais, (4) enviar link seguro do certificado A1 e confirmar dados fiscais/profissionais, (5) conectar WhatsApp (ou alternativa sem WhatsApp) e coletar uma preferência por vez (comprovante vs consulta finalizada; envio para paciente vs médico; pedir CPF faltante ao paciente; particularidades). Retorne JSON estrito no formato Resposta (bolhas, cobre, resultados_contados).";
const PROMPT_VALIDADOR: &str = "Você é o revisor leve do Noto. Verifique se a resposta soa humana, proporcional e sem repetição. Retorne JSON: {\"aprovado\": boolean, \"motivo\": string}.";

#[derive(Clone)]
pub struct IaClient {
    http: Client,
    base_url: String,
    api_key: String,
    modelo_compreensao: String,
    modelo_chat: String,
    modelo_validador: String,
    obs_pool: Option<PgPool>,
}

impl IaClient {
    pub fn novo(
        base_url: impl Into<String>,
        api_key: impl Into<String>,
        modelo_compreensao: impl Into<String>,
        modelo_chat: impl Into<String>,
        modelo_validador: impl Into<String>,
    ) -> Self {
        let http = Client::builder()
            .redirect(Policy::none())
            .timeout(Duration::from_secs(60))
            .build()
            .expect("falha ao construir cliente HTTP IA");
        Self {
            http,
            base_url: base_url.into().trim_end_matches('/').to_string(),
            api_key: api_key.into(),
            modelo_compreensao: modelo_compreensao.into(),
            modelo_chat: modelo_chat.into(),
            modelo_validador: modelo_validador.into(),
            obs_pool: None,
        }
    }

    pub fn com_observabilidade(mut self, pool: PgPool) -> Self {
        self.obs_pool = Some(pool);
        self
    }

    fn registrar_evento_llm(&self, modelo: &str, status: &str, duracao_ms: i32, tokens_in: i32, tokens_out: i32) {
        let Some(pool) = self.obs_pool.clone() else { return };
        let modelo_s = modelo.to_string();
        let status_s = status.to_string();
        let custo = estimar_custo_usd(modelo, tokens_in, tokens_out);
        tokio::spawn(async move {
            let _ = sqlx::query(
                "INSERT INTO obs_eventos (harness_slug, tipo, nome, status, duracao_ms, tokens_in, tokens_out, custo_usd)
                 VALUES ('noto-fiscal', 'llm_call', $1, $2, $3, $4, $5, $6)",
            )
            .bind(modelo_s)
            .bind(status_s)
            .bind(duracao_ms)
            .bind(tokens_in)
            .bind(tokens_out)
            .bind(custo)
            .execute(&pool)
            .await;
        });
    }

    async fn completar_json(
        &self,
        modelo: &str,
        system_prompt: &str,
        user_payload: serde_json::Value,
        temperature: f32,
    ) -> Result<String, ErroModelo> {
        let inicio = Instant::now();
        let url = format!("{}/chat/completions", self.base_url);
        let resp = match self
            .http
            .post(url)
            .bearer_auth(&self.api_key)
            .json(&json!({
                "model": modelo,
                "temperature": temperature,
                "response_format": { "type": "json_object" },
                "messages": [
                    { "role": "system", "content": system_prompt },
                    { "role": "user", "content": user_payload.to_string() }
                ]
            }))
            .send()
            .await
        {
            Ok(r) => r,
            Err(e) => {
                self.registrar_evento_llm(modelo, "erro", inicio.elapsed().as_millis() as i32, 0, 0);
                return Err(ErroModelo::Provedor(e.to_string()));
            }
        };

        let duracao_ms = inicio.elapsed().as_millis() as i32;
        if !resp.status().is_success() {
            self.registrar_evento_llm(modelo, "erro", duracao_ms, 0, 0);
            return Err(ErroModelo::Provedor(format!("HTTP {}", resp.status())));
        }
        let body: ChatCompletionResponse = match resp.json().await {
            Ok(b) => b,
            Err(e) => {
                self.registrar_evento_llm(modelo, "erro", duracao_ms, 0, 0);
                return Err(ErroModelo::SaidaInvalida(e.to_string()));
            }
        };
        let (tokens_in, tokens_out) = body
            .usage
            .map(|u| (u.prompt_tokens.unwrap_or(0), u.completion_tokens.unwrap_or(0)))
            .unwrap_or((0, 0));

        let escolha = body
            .choices
            .into_iter()
            .next()
            .ok_or_else(|| ErroModelo::SaidaInvalida("sem choices".into()))?;
        if escolha.finish_reason.as_deref() != Some("stop") {
            self.registrar_evento_llm(modelo, "erro", duracao_ms, tokens_in, tokens_out);
            return Err(ErroModelo::SaidaInvalida("resposta truncada".into()));
        }
        let conteudo = escolha
            .message
            .content
            .filter(|s| !s.trim().is_empty() && s.len() <= 32_768)
            .ok_or_else(|| ErroModelo::SaidaInvalida("conteúdo vazio ou excedido".into()))?;
        self.registrar_evento_llm(modelo, "ok", duracao_ms, tokens_in, tokens_out);
        Ok(conteudo)
    }
}

#[derive(Deserialize)]
struct ChatUsage {
    prompt_tokens: Option<i32>,
    completion_tokens: Option<i32>,
}

#[derive(Deserialize)]
struct ChatCompletionResponse {
    choices: Vec<ChatChoice>,
    usage: Option<ChatUsage>,
}

#[derive(Deserialize)]
struct ChatChoice {
    finish_reason: Option<String>,
    message: ChatMessage,
}

#[derive(Deserialize)]
struct ChatMessage {
    content: Option<String>,
}

#[derive(Deserialize)]
struct SaidaValidadorLeve {
    aprovado: bool,
    motivo: Option<String>,
}

#[async_trait]
impl ModeloCompreensao for IaClient {
    async fn compreender(&self, entrada: &EntradaCompreensao) -> Result<Compreensao, ErroModelo> {
        let json_str = self
            .completar_json(
                &self.modelo_compreensao,
                PROMPT_COMPREENSAO,
                json!({
                    "lote_id": entrada.lote_id,
                    "mensagens": entrada.mensagens,
                    "perguntas_pendentes": entrada.perguntas_pendentes,
                }),
                0.1,
            )
            .await?;
        serde_json::from_str::<Compreensao>(&json_str)
            .map_err(|e| ErroModelo::SaidaInvalida(format!("Compreensao inválida: {e}")))
    }
}

#[async_trait]
impl ModeloChat for IaClient {
    async fn compor(&self, entrada: &EntradaChat) -> Result<Resposta, ErroModelo> {
        let json_str = self
            .completar_json(
                &self.modelo_chat,
                PROMPT_CHAT,
                json!({
                    "tom": entrada.tom,
                    "lote_id": entrada.lote_id,
                    "compreensao": entrada.compreensao,
                    "resultados_elegiveis": entrada.resultados_elegiveis,
                    "ordens_ativas": entrada.ordens_ativas,
                    "ultima_resposta": entrada.ultima_resposta,
                    "violacoes_anteriores": format!("{:?}", entrada.violacoes_anteriores),
                }),
                0.4,
            )
            .await?;
        serde_json::from_str::<Resposta>(&json_str)
            .map_err(|e| ErroModelo::SaidaInvalida(format!("Resposta inválida: {e}")))
    }
}

#[async_trait]
impl ValidadorModeloLeve for IaClient {
    async fn avaliar(
        &self,
        entrada: &EntradaChat,
        candidata: &Resposta,
    ) -> Result<Vec<ViolacaoResposta>, ErroModelo> {
        let json_str = self
            .completar_json(
                &self.modelo_validador,
                PROMPT_VALIDADOR,
                json!({
                    "tom": entrada.tom,
                    "atos": entrada.compreensao.atos,
                    "candidata": candidata,
                    "ultima_resposta": entrada.ultima_resposta,
                }),
                0.0,
            )
            .await?;
        let parsed: SaidaValidadorLeve = serde_json::from_str(&json_str)
            .map_err(|e| ErroModelo::SaidaInvalida(format!("Validador inválido: {e}")))?;
        if parsed.aprovado {
            Ok(vec![])
        } else {
            Ok(vec![ViolacaoResposta::ReprovadoModeloLeve(
                parsed.motivo.unwrap_or_else(|| "reprovado pelo modelo leve".into()),
            )])
        }
    }
}

const PROMPT_PLANEJADOR_AGENTE: &str = "Você é o Planejador de Bastidores do Noto. Dado um pedido (Ordem) e a lista de tools MCP disponíveis, retorne JSON estrito no formato PlanoAgente: {\"meta\": string, \"objetivo\": string, \"rubrica\": [string], \"subtarefas\": [{\"id\": string, \"titulo\": string, \"instrucao\": string, \"tools_permitidas\": [string], \"rubrica_parcial\": [string]}]}. Use apenas tools da lista fornecida.";
const PROMPT_SUBAGENTE_PASSO: &str = "Você é um Subagente Executor do Noto. Você recebe uma subtarefa, tools permitidas, histórico de chamadas já feitas e opcionalmente um follow_up do validador. Se uma tool falhar (exceto erro de dado do usuário), tente uma alternativa diferente entre as tools permitidas antes de concluir — nunca repita exatamente a mesma chamada que falhou e nunca retente nfse_emitir sem antes chamar nfse_consultar. Decida a próxima ação em JSON: {\"acao\": \"chamar_tool\", \"tool\": string, \"arguments\": object} OU {\"acao\": \"concluir\", \"resumo\": string, \"fatos\": object}. Nunca invente dados ou resultados que não vieram das tools.";
const PROMPT_VALIDADOR_RUBRICA: &str = "Você é o Agente Validador (modelo menor) do Noto. Compare as entregas dos subagentes contra a rubrica do PlanoAgente. Se todos os critérios da rubrica foram provados nas entregas, retorne {\"aprovado\": true, \"criterios_atendidos\": [string], \"follow_up\": null}. Se faltar algo, retorne {\"aprovado\": false, \"criterios_atendidos\": [string], \"follow_up\": \"instrução objetiva do que faltou para a tarefa terminar\"}.";

#[derive(Deserialize)]
#[serde(tag = "acao", rename_all = "snake_case")]
enum AcaoSubagente {
    ChamarTool { tool: String, arguments: serde_json::Value },
    Concluir { resumo: String, fatos: serde_json::Value },
}

#[async_trait]
impl PlanejadorAgente for IaClient {
    async fn planejar(&self, ordem: &Ordem, tools_disponiveis: &[&str]) -> Result<PlanoAgente, String> {
        let json_str = self
            .completar_json(
                &self.modelo_chat,
                PROMPT_PLANEJADOR_AGENTE,
                json!({
                    "ordem": ordem,
                    "tools_disponiveis": tools_disponiveis
                }),
                0.1,
            )
            .await
            .map_err(|e| e.to_string())?;
        serde_json::from_str(&json_str).map_err(|e| format!("PlanoAgente inválido: {e}"))
    }
}

#[async_trait]
impl SubagenteExecutor for IaClient {
    async fn executar_subtarefa(
        &self,
        subtarefa: &SubtarefaAgente,
        ordem: &Ordem,
        follow_up: Option<&str>,
        mcp: &dyn ExecutorMcp,
    ) -> Result<EntregaSubagente, String> {
        let mut chamadas: Vec<ChamadaTool> = Vec::new();
        for _ in 0..5 {
            let json_str = self
                .completar_json(
                    &self.modelo_chat,
                    PROMPT_SUBAGENTE_PASSO,
                    json!({
                        "subtarefa": subtarefa,
                        "ordem_id": ordem.id,
                        "payload": ordem.payload,
                        "follow_up": follow_up,
                        "chamadas_realizadas": chamadas
                    }),
                    0.1,
                )
                .await
                .map_err(|e| e.to_string())?;
            let acao: AcaoSubagente = serde_json::from_str(&json_str)
                .map_err(|e| format!("AcaoSubagente inválida: {e}"))?;
            match acao {
                AcaoSubagente::ChamarTool { tool, arguments } => {
                    if !subtarefa.tools_permitidas.iter().any(|t| t == &tool) {
                        return Err(format!("tool '{tool}' não permitida na subtarefa {}", subtarefa.id));
                    }
                    let resultado = match mcp.chamar_tool(ordem.assinante_id, &tool, &arguments).await {
                        Ok(ok) => ok,
                        Err(err) => json!({ "ok": false, "erro": err }),
                    };
                    chamadas.push(ChamadaTool { tool, arguments, resultado });
                }
                AcaoSubagente::Concluir { resumo, fatos } => {
                    return Ok(EntregaSubagente {
                        subtarefa_id: subtarefa.id.clone(),
                        resumo,
                        fatos,
                        chamadas_tools: chamadas,
                    });
                }
            }
        }
        Ok(EntregaSubagente {
            subtarefa_id: subtarefa.id.clone(),
            resumo: "Limite de chamadas atingido".into(),
            fatos: json!({ "chamadas": chamadas.len() }),
            chamadas_tools: chamadas,
        })
    }
}

#[async_trait]
impl ValidadorRubrica for IaClient {
    async fn validar_contra_rubrica(
        &self,
        plano: &PlanoAgente,
        entregas: &[EntregaSubagente],
    ) -> Result<AvaliacaoRubrica, String> {
        let json_str = self
            .completar_json(
                &self.modelo_validador,
                PROMPT_VALIDADOR_RUBRICA,
                json!({
                    "meta": plano.meta,
                    "objetivo": plano.objetivo,
                    "rubrica": plano.rubrica,
                    "entregas": entregas
                }),
                0.0,
            )
            .await
            .map_err(|e| e.to_string())?;
        serde_json::from_str(&json_str).map_err(|e| format!("AvaliacaoRubrica inválida: {e}"))
    }
}

const PROMPT_PROATIVIDADE_IA: &str = "Você é o módulo de proatividade do Noto (modelo Instinct). Dado o estado atual do médico, decida 3 coisas em JSON estrito: (1) objetivo_proximo: o que investigar/observar de útil; (2) proxima_checagem_em: data/hora ISO-8601 UTC inteligente para despertar de novo (ex: fim do expediente ou manhã seguinte); (3) acao: 'ficar_quieto' (padrão quando sem novidade), 'executar_nos_bastidores' (para investigar/preparar/emitir silenciosamente) ou 'avisar_ou_perguntar' (só quando precisar de aval ou tiver sinal relevante). Retorne JSON: {\"objetivo_proximo\": string, \"proxima_checagem_em\": string, \"acao\": string, \"motivo\": string, \"urgencia\": \"baixa\"|\"normal\"|\"alta\", \"mensagem_sugerida\": string|null, \"payload_ordem\": object|null}.";

#[async_trait]
impl AvaliadorProativoIa for IaClient {
    async fn avaliar_proatividade(
        &self,
        tarefa: &TarefaAgendada,
        fatos_atuais: &serde_json::Value,
        agora: chrono::DateTime<chrono::Utc>,
    ) -> Result<DecisaoProativaIa, String> {
        let json_str = self
            .completar_json(
                &self.modelo_validador,
                PROMPT_PROATIVIDADE_IA,
                json!({
                    "agora_utc": agora.to_rfc3339(),
                    "tarefa": tarefa,
                    "fatos_atuais": fatos_atuais
                }),
                0.1,
            )
            .await
            .map_err(|e| e.to_string())?;
        serde_json::from_str(&json_str).map_err(|e| format!("DecisaoProativaIa inválida: {e}"))
    }
}
