-- Tarefas agendadas de proatividade (Instinct: Proactivity)
-- Armazena regras, estado de progresso/entrega e próxima checagem por assinante.
CREATE TABLE IF NOT EXISTS tarefas_agendadas (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    assinante_id uuid NOT NULL REFERENCES assinantes(id) ON DELETE CASCADE,
    tipo text NOT NULL,
    regras jsonb NOT NULL DEFAULT '{}'::jsonb,
    estado_entrega jsonb NOT NULL DEFAULT '{}'::jsonb,
    proxima_checagem_em timestamptz NOT NULL DEFAULT now(),
    ultimo_aviso_em timestamptz,
    ativo boolean NOT NULL DEFAULT true,
    criado_em timestamptz NOT NULL DEFAULT now(),
    atualizado_em timestamptz NOT NULL DEFAULT now(),
    UNIQUE (assinante_id, tipo)
);

CREATE INDEX IF NOT EXISTS idx_tarefas_agendadas_vencidas
    ON tarefas_agendadas(proxima_checagem_em)
    WHERE ativo = true;
