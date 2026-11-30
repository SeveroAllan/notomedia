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
