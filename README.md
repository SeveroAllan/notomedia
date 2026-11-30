# Noto Harness Studio — Standalone

Esta pasta reúne exclusivamente os componentes do **Noto Harness Studio** e o código de runtime do **Harness**:

## Estrutura da Pasta

- `src/harness/studio/studio-harness.html`: Interface visual (React Flow, Timeline `#09090b` com accordions recursivos, visualizador de arquivos `.ts`/`.md`, popup de hover).
- `src/harness/io/`:
  - `servidor-harness-studio.ts`: Servidor HTTP/SSE na porta `38950`.
  - `rotas-harness-studio.ts`: Endpoints da API do studio, threads, grafos e webhooks.
  - `checkpointer-harness.ts`: Checkpointer e persistência de estados do harness.
  - `adaptador-evolution-docker.ts`: Conector com a Evolution API (`127.0.0.1:8080`).
  - `cliente-nvidia-ultra.ts`: Cliente de inferência NVIDIA NIM.
- `src/harness/fluxos/`:
  - `executar-harness-fluxo.ts`: Grafo de execução e loop de refinamento com rubricas.
- `src/harness/regras/`:
  - `harness-config.ts`: Catálogo de tools e parâmetros operacionais.
  - `harness-schemas.ts`: Contratos Zod do Planner, Rubricas, Subtarefas e Decisões.
  - `avaliar-rubrica-loop.ts`: Avaliador determinístico de rubricas.
  - `montar-harness.ts`: Montagem de contexto e guardrails de entrada.
- `src/harness/prompts/`: Prompts em markdown do Planner, Validador, Sintetizador e Skills.
- `antigravity-sidecar/`: Configurações e launcher para embutir o painel no sidecar do Antigravity.

## Como rodar (Codespace ou local)

1. `npm install`
2. `docker compose up -d` — sobe a Evolution API (8080), Postgres e Redis. Sem Docker, o Studio abre mas marca a Evolution como offline.
3. `npm start` — Studio em `http://127.0.0.1:38950/studio`
4. Testes: `npm test`

Configuração opcional: copie `.env.example` para `.env`. A chave padrão da Evolution (`notowhats_secret_key`) já bate nos dois lados; o botão **Executar** só roda com `NVIDIA_API_KEY_ULTRA`/`NVIDIA_API_KEY` preenchidas.

### Abrir no celular (Codespace)

1. Na aba **PORTAS** do VS Code, clique com o botão direito na porta **38950** → **Port Visibility** → **Public**.
2. Abra no celular a URL encaminhada dessa porta com `/studio` no final: `https://<codespace>-38950.app.github.dev/studio`.
3. O Studio já está responsivo: grafo em cima, execução e timeline embaixo.

### Conectar o WhatsApp na Evolution

1. Deixe também a porta **8080** pública e abra `https://<codespace>-8080.app.github.dev/manager`.
2. Entre com a chave da API (padrão `notowhats_secret_key`).
3. Crie a instância `olheiro_noto` e leia o QR Code com o WhatsApp de teste (WhatsApp → Aparelhos conectados).
4. De volta ao Studio, o status muda para online e o botão **Apontar Webhook** liga o retorno das mensagens no harness.
