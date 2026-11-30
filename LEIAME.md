# Mapa Visual do Harness — Noto Assistente

Guia rápido para manter `harness-map.json`, `harness-map.cheio.json` e `mapa-do-harness.html` sincronizados com `src/agente/`.

## Como atualizar o mapa

1. Edite `harness-map.json` sempre que criar, remover, renomear ou mover uma peça em `src/agente/` (e mantenha `instrumentar('<peca-id>', ...)` no código correspondente).
2. Rode o comando único para validar cobertura, `pecaId`s, âncoras e regerar o JSON cheio e o HTML:

```bash
node scripts/atualizar-mapa.mjs
```

3. Para apenas conferir se o código atual bate com o mapa sem regenerar os arquivos:

```bash
node scripts/montar-mapa.mjs --verificar
```

## Como abrir no modo Ao Vivo

- **Dentro do Antigravity (painel lateral ao lado do chat):** clique no plugin/painel **Noto Harness Studio** (`sidecar://noto-harness-studio/harness-studio/`).
- **Diretamente pelo coletor local (`127.0.0.1:4321`):**

```bash
node scripts/servidor-ao-vivo.mjs
```

- **Sem servidor (somente leitura do mapa estático):** abra `mapa-do-harness.html` diretamente no navegador.

Para desligar a gravação de `entrada` e `saida` nos eventos NDJSON em `.harness-eventos/`, defina `HARNESS_MAP_PAYLOADS=off`.
