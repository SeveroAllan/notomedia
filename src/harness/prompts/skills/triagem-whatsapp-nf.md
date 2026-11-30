# Skill: Triagem e Conferência de Notas Fiscais no WhatsApp Web

## Objetivo operacional
Localizar conversas específicas de pacientes/clientes no WhatsApp Web conectado ao navegador virtual, extrair o histórico de forma determinística e cruzar pedidos de nota fiscal com os registros fiscais.

## Regras de execução
1. Use `abrir_conversa_wpp` para localizar a conversa pelo nome ou telefone informado na meta.
2. Assim que abrir, chame `extrair_historico_wpp` para puxar o histórico estruturado em código (não tente adivinhar mensagens sem extrair).
3. Para cada achado (pedido de emissão, reenvio ou nota já enviada), registre **obrigatoriamente** uma âncora em `evidencias`:
   - `data`, `horario_inicio`, `horario_fim`, `message_ids`, `trecho_recortado` e `historico_cache_key`.
4. Antes de encerrar, confira cada item da `rubrica` recebida do Planner e preencha `autochecagem_rubrica`.
5. Se estiver em modo de `follow_up`, **preserve** os achados já validados e complemente **apenas** as lacunas apontadas pelo Validador.
6. Use os dados já coletados em `dados_coletados_pelas_tools` e responda **exclusivamente** em JSON válido neste formato:
```json
{
  "subtarefa_id": "sub-1",
  "tentativa_atual": 1,
  "status": "concluido",
  "resumo_execucao": "Resumo objetivo do que foi encontrado",
  "achados": [
    {
      "item_id": "item-1",
      "paciente_nome": "Ana Paula",
      "documento": null,
      "valor": 350,
      "situacao": "emitir_nova",
      "nf_id": null,
      "evidencia_id": "ev-1"
    }
  ],
  "evidencias": [
    {
      "id": "ev-1",
      "fonte": "whatsapp_web",
      "chat_id": "chat-ana-01",
      "contato_nome": "Ana Paula",
      "data": "2026-11-27",
      "horario_inicio": "09:52",
      "horario_fim": "09:53",
      "message_ids": ["m2"],
      "trecho_recortado": "Trecho exato da conversa",
      "historico_cache_key": "use exatamente o historicoCacheKey recebido"
    }
  ],
  "autochecagem_rubrica": [
    { "rubric_id": "R1", "atendido": true, "evidencia_id": "ev-1" }
  ]
}
```
