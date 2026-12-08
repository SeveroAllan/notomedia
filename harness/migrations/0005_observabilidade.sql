-- Centro de Observabilidade Multi-Harness (Cloudflare-inspired Control Center)
CREATE TABLE IF NOT EXISTS harnesses_registrados (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    slug text NOT NULL UNIQUE,
    nome text NOT NULL,
    descricao text NOT NULL DEFAULT '',
    url_base text NOT NULL DEFAULT '',
    status text NOT NULL DEFAULT 'ativo' CHECK (status IN ('ativo', 'pausado', 'offline')),
    criado_em timestamptz NOT NULL DEFAULT now(),
    ultimo_ping_em timestamptz NOT NULL DEFAULT now()
);

INSERT INTO harnesses_registrados (slug, nome, descricao, status)
VALUES (
    'noto-fiscal',
    'Noto Fiscal Harness',
    'Agente proativo ponta a ponta para notas fiscais de profissionais da saúde',
    'ativo'
)
ON CONFLICT (slug) DO NOTHING;

CREATE TABLE IF NOT EXISTS obs_eventos (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    harness_slug text NOT NULL DEFAULT 'noto-fiscal',
    assinante_id uuid,
    tipo text NOT NULL CHECK (tipo IN ('llm_call', 'mcp_call', 'eval', 'erro', 'proatividade', 'emissao')),
    nome text NOT NULL,
    status text NOT NULL DEFAULT 'ok' CHECK (status IN ('ok', 'erro', 'follow_up', 'silencio')),
    duracao_ms integer NOT NULL DEFAULT 0,
    tokens_in integer NOT NULL DEFAULT 0,
    tokens_out integer NOT NULL DEFAULT 0,
    custo_usd double precision NOT NULL DEFAULT 0,
    detalhe jsonb NOT NULL DEFAULT '{}'::jsonb,
    criado_em timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_obs_eventos_harness_data
    ON obs_eventos(harness_slug, criado_em DESC);

CREATE INDEX IF NOT EXISTS idx_obs_eventos_tipo_data
    ON obs_eventos(tipo, criado_em DESC);
