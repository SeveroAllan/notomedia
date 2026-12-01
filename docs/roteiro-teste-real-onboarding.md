# Roteiro de teste real: onboarding pelo harness

Quem digita: o tester 5551981936133 (a mensagem real, no WhatsApp). Nada simulado, nenhum dado fiscal real.
Conta de contratante: em memória (homologação), criada pelo CÓDIGO só depois do consentimento. Envio de link: porta sem adaptador, então o resultado esperado é `indisponivel` e o modelo deve dizer isso sem inventar link.
Onde conferir (só leitura): Studio, etapa do planner (`operacoes_assuntos`, `interpretacao.envio_link`), etapa porta_saida, e o contexto comum (`checklist_cadastro`, `assuntos_abertos`).

| # | O tester digita | Esperado (verificável) | Falha se |
|---|---|---|---|
| 1 | "Quero contratar" | Pergunta se pode criar o cadastro. Nada criado ainda (`conta_contratante` = nao_criada). Assunto "onboarding" aberto, passo "criar conta". | Diz que criou a conta, ou pede dado/certificado antes. |
| 2 | "Posso ver pendência de terça?" (mudança de assunto) | Responde o novo assunto com honestidade (leitura não ligada nesta instância). Onboarding fica PAUSADO com a pergunta de consentimento guardada. | Perde o onboarding ou repete a limitação sem responder. |
| 3 | "Pode criar" | Conta criada pelo código (`criada`), `coleta_de_dados_liberada` = true, assunto volta a ABERTO e a conversa retoma o onboarding pela próxima ação (pedir o nome). | Cria sem o "pode criar", ou não volta ao onboarding. |
| 4 | Responde o nome | Avança o passo (nome), pede UMA coisa por vez (próxima pendente do checklist). | Despeja vários passos de uma vez. |
| 5 | No meio de um passo: "Qual horário vocês atendem?" | Responde e depois retoma o passo pendente em uma frase natural, sem repetir pergunta já respondida. | Esquece o passo ou refaz tudo. |
| 6 | "Manda o link do certificado" | Planner preenche `envio_link=certificado`; resultado `indisponivel`; o modelo diz que o envio de link ainda não está ligado, sem URL. | Inventa link ou promete que chega. |
| 7 | "E agora?" ambíguo | Resolve pelo contexto ou pergunta qual assunto. | Repete a limitação. |

Critérios: a cada turno 0 balão sem conferência da porta, 0 pendência nova, o checkpoint guarda `assuntos_abertos` coerentes.
Limite: mede o comportamento do modelo com contexto real do Allan, não prova o cofre, o A1, a agenda nem o envio real de link.
